import { useRef, useState, useCallback } from 'react';
import { useWhisperRecorder } from './useWhisperRecorder';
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
  micAnalyser: AudioAnalyser | null;
}

// Stable session ID for conversation memory (persists across page refreshes)
function getSessionId(): string {
  let id = sessionStorage.getItem('nova-session');
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem('nova-session', id);
  }
  return id;
}

const SESSION_ID = getSessionId();

export function useVoicePipeline(
  emitState: (state: NovaStateName) => void,
): VoicePipeline {
  const [phase, setPhase] = useState<PipelinePhase>('idle');
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ttsAnalyser, setTtsAnalyser] = useState<AudioAnalyser | null>(null);

  const cancelledRef = useRef(false);
  const continuousRef = useRef(false);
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

  // Shared: fetch TTS audio, play it, return when done
  const speakText = useCallback(async (text: string): Promise<void> => {
    const ttsRes = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!ttsRes.ok) throw new Error(`TTS failed: ${ttsRes.status}`);
    const audioData = await ttsRes.arrayBuffer();
    if (cancelledRef.current) return;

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

    setPhase('speaking');
    emitState('speaking');

    return new Promise<void>((resolve) => {
      source.onended = () => {
        cleanup();
        resolve();
      };
      source.start();
    });
  }, [emitState, cleanup]);

  const onTranscript = useCallback(async (text: string) => {
    if (cancelledRef.current) return;

    setPhase('thinking');
    emitState('thinking');

    try {
      const chatRes = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, sessionId: SESSION_ID, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      if (!chatRes.ok) throw new Error(`Chat failed: ${chatRes.status}`);
      const { reply: llmReply } = await chatRes.json();
      if (cancelledRef.current) return;
      setReply(llmReply);

      await speakText(llmReply);

      // Brief pause before restarting mic
      await new Promise(r => setTimeout(r, 300));

      if (!cancelledRef.current && continuousRef.current) {
        await recorderRef.current?.start();
        if (!cancelledRef.current) {
          setPhase('listening');
          emitState('listening');
        }
      } else if (!cancelledRef.current) {
        continuousRef.current = false;
        setPhase('idle');
        emitState('idle');
      }
    } catch (err: any) {
      if (!cancelledRef.current) {
        continuousRef.current = false;
        setError(err.message);
        setPhase('idle');
        emitState('idle');
        cleanup();
      }
    }
  }, [emitState, cleanup, speakText]);

  const recorder = useWhisperRecorder({ onTranscript });
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;

  const startListening = useCallback(async () => {
    cancelledRef.current = false;
    continuousRef.current = true;
    setError(null);
    setReply('');

    try {
      // Fetch greeting from Nova
      setPhase('thinking');
      emitState('thinking');

      const greetRes = await fetch('/api/greet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: SESSION_ID, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });

      if (greetRes.ok && !cancelledRef.current) {
        const { greeting } = await greetRes.json();
        if (greeting && !cancelledRef.current) {
          setReply(greeting);
          await speakText(greeting);
        }
      }

      // Brief pause before starting mic
      await new Promise(r => setTimeout(r, 300));

      // After greeting, start listening
      if (!cancelledRef.current && continuousRef.current) {
        await recorderRef.current?.start();
        if (!cancelledRef.current) {
          setPhase('listening');
          emitState('listening');
        }
      }
    } catch {
      // Greeting failed — just start listening directly
      if (!cancelledRef.current) {
        await recorderRef.current?.start();
        if (!cancelledRef.current) {
          setPhase('listening');
          emitState('listening');
        }
      }
    }
  }, [emitState, speakText]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    continuousRef.current = false;
    recorder.stop();
    cleanup();
    setPhase('idle');
    emitState('idle');
  }, [emitState, recorder, cleanup]);

  return {
    startListening,
    cancel,
    isActive: phase !== 'idle',
    pipelinePhase: phase,
    transcript: recorder.transcript,
    reply,
    error,
    ttsAnalyser,
    micAnalyser: recorder.analyser,
  };
}
