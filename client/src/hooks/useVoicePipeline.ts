import { useRef, useState, useCallback } from 'react';
import { useSpeechRecognition } from './useSpeechRecognition';
import type { AudioAnalyser } from './useAudioAnalyser';
import type { NovaStateName } from '../engine/states';

export type PipelinePhase = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface VoicePipeline {
  startListening: () => void;
  cancel: () => void;
  isActive: boolean;
  pipelinePhase: PipelinePhase;
  transcript: string;
  reply: string;
  error: string | null;
  ttsAnalyser: AudioAnalyser | null;
}

export function useVoicePipeline(
  emitState: (state: NovaStateName) => void,
): VoicePipeline {
  const [phase, setPhase] = useState<PipelinePhase>('idle');
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ttsAnalyser, setTtsAnalyser] = useState<AudioAnalyser | null>(null);

  const cancelledRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);

  const cleanup = useCallback(() => {
    sourceNodeRef.current?.stop();
    sourceNodeRef.current?.disconnect();
    sourceNodeRef.current = null;
    audioCtxRef.current?.close();
    audioCtxRef.current = null;
    setTtsAnalyser(null);
  }, []);

  const onFinalTranscript = useCallback(async (text: string) => {
    if (cancelledRef.current) return;

    // Thinking phase
    setPhase('thinking');
    emitState('thinking');

    try {
      // Chat completion
      const chatRes = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!chatRes.ok) throw new Error(`Chat failed: ${chatRes.status}`);
      const { reply: llmReply } = await chatRes.json();
      if (cancelledRef.current) return;
      setReply(llmReply);

      // TTS
      const ttsRes = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: llmReply }),
      });
      if (!ttsRes.ok) throw new Error(`TTS failed: ${ttsRes.status}`);
      const audioData = await ttsRes.arrayBuffer();
      if (cancelledRef.current) return;

      // Play via Web Audio API with analyser
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const buffer = await audioCtx.decodeAudioData(audioData);
      const source = audioCtx.createBufferSource();
      source.buffer = buffer;

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      const freqData = new Uint8Array(analyser.frequencyBinCount);

      source.connect(analyser);
      analyser.connect(audioCtx.destination);

      const getAmplitude = (): number => {
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < freqData.length; i++) {
          const v = freqData[i] / 255;
          sum += v * v;
        }
        return Math.sqrt(sum / freqData.length);
      };

      const getFrequency = (): number => {
        const len = freqData.length;
        const third = Math.floor(len / 3);
        let low = 0, mid = 0, high = 0;
        for (let i = 0; i < third; i++) low += freqData[i];
        for (let i = third; i < third * 2; i++) mid += freqData[i];
        for (let i = third * 2; i < len; i++) high += freqData[i];
        const total = low + mid + high;
        if (total === 0) return 0;
        return (mid * 0.5 + high * 1.0) / total;
      };

      setTtsAnalyser({ getAmplitude, getFrequency });
      sourceNodeRef.current = source;

      // Speaking phase
      setPhase('speaking');
      emitState('speaking');

      source.onended = () => {
        cleanup();
        if (!cancelledRef.current) {
          setPhase('idle');
          emitState('idle');
        }
      };

      source.start();
    } catch (err: any) {
      if (!cancelledRef.current) {
        setError(err.message);
        setPhase('idle');
        emitState('idle');
        cleanup();
      }
    }
  }, [emitState, cleanup]);

  const speech = useSpeechRecognition({ onFinalTranscript });

  const startListening = useCallback(() => {
    cancelledRef.current = false;
    setError(null);
    setReply('');
    setPhase('listening');
    emitState('listening');
    speech.start();
  }, [emitState, speech]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    speech.stop();
    cleanup();
    setPhase('idle');
    emitState('idle');
  }, [emitState, speech, cleanup]);

  return {
    startListening,
    cancel,
    isActive: phase !== 'idle',
    pipelinePhase: phase,
    transcript: speech.transcript,
    reply,
    error,
    ttsAnalyser,
  };
}
