import { useRef, useState, useCallback } from 'react';
import type { AudioAnalyser } from './useAudioAnalyser';

interface UseWhisperRecorderOpts {
  onTranscript: (text: string) => void;
  silenceThreshold?: number;  // amplitude below this = silence (0-1)
  silenceTimeout?: number;    // ms of silence before auto-stop
}

export function useWhisperRecorder({
  onTranscript,
  silenceThreshold = 0.15,
  silenceTimeout = 1800,
}: UseWhisperRecorderOpts) {
  const [transcript, setTranscript] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [analyser, setAnalyser] = useState<AudioAnalyser | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef(0);
  const callbackRef = useRef(onTranscript);
  callbackRef.current = onTranscript;

  const cleanup = useCallback(() => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach(t => t.stop());
    audioCtxRef.current?.close();
    recorderRef.current = null;
    streamRef.current = null;
    audioCtxRef.current = null;
    analyserRef.current = null;
    silenceTimerRef.current = null;
    setAnalyser(null);
  }, []);

  const start = useCallback(async () => {
    console.log('[Whisper] start() called');
    if (recorderRef.current) {
      console.log('[Whisper] already recording, cleaning up first');
      cleanup();
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;

    // Set up analyser for silence detection
    const audioCtx = new AudioContext();
    audioCtxRef.current = audioCtx;
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    analyserRef.current = analyser;
    const freqData = new Uint8Array(analyser.frequencyBinCount);

    // Expose analyser for orb visualization
    setAnalyser({
      getAmplitude: () => {
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < freqData.length; i++) {
          const v = freqData[i] / 255;
          sum += v * v;
        }
        return Math.sqrt(sum / freqData.length);
      },
      getFrequency: () => {
        const len = freqData.length;
        const third = Math.floor(len / 3);
        let low = 0, mid = 0, high = 0;
        for (let i = 0; i < third; i++) low += freqData[i];
        for (let i = third; i < third * 2; i++) mid += freqData[i];
        for (let i = third * 2; i < len; i++) high += freqData[i];
        const total = low + mid + high;
        if (total === 0) return 0;
        return (mid * 0.5 + high * 1.0) / total;
      },
    });

    // MediaRecorder — use webm on Chrome, mp4 on Safari
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/mp4';
    const recorder = new MediaRecorder(stream, { mimeType });
    recorderRef.current = recorder;

    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = async () => {
      console.log('[Whisper] recorder stopped, chunks:', chunks.length);
      cleanup();
      setIsRecording(false);

      if (chunks.length === 0) return;

      const blob = new Blob(chunks, { type: mimeType });
      console.log(`[Whisper] audio blob: ${blob.size} bytes, type: ${mimeType}`);

      // Send to server for Whisper transcription
      const formData = new FormData();
      const ext = mimeType.includes('webm') ? 'webm' : 'm4a';
      formData.append('audio', blob, `recording.${ext}`);

      try {
        setTranscript('...');
        const res = await fetch('/api/transcribe', {
          method: 'POST',
          body: formData,
        });
        if (!res.ok) throw new Error(`Transcribe failed: ${res.status}`);
        const { text } = await res.json();
        console.log(`[Whisper] transcript: "${text}"`);
        if (text && text.trim()) {
          setTranscript(text.trim());
          callbackRef.current(text.trim());
        } else {
          setTranscript('');
        }
      } catch (err: any) {
        console.error('[Whisper] transcription error:', err.message);
        setTranscript('');
      }
    };

    // Wait for recorder to actually start before signaling ready
    await new Promise<void>((resolve) => {
      recorder.onstart = () => resolve();
      recorder.start(250);
    });
    setIsRecording(true);
    setTranscript('');

    // Silence detection loop
    // Speech threshold is higher — must clearly be talking, not just background noise
    // Silence threshold is lower — once speech is confirmed, detect when they stop
    const speechThreshold = silenceThreshold * 2; // ~0.30 to confirm speech
    let hasHeardSpeech = false;
    let silentSince: number | null = null;

    const checkSilence = () => {
      if (!recorderRef.current || recorderRef.current.state !== 'recording') return;

      analyser.getByteFrequencyData(freqData);
      let sum = 0;
      for (let i = 0; i < freqData.length; i++) {
        const v = freqData[i] / 255;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / freqData.length);

      if (!hasHeardSpeech) {
        // Waiting for clear speech
        if (rms >= speechThreshold) {
          console.log(`[Whisper] speech detected (rms: ${rms.toFixed(3)})`);
          hasHeardSpeech = true;
          silentSince = null;
        }
      } else {
        // Speech confirmed — now detect silence
        if (rms >= silenceThreshold) {
          silentSince = null;
        } else {
          if (silentSince === null) silentSince = Date.now();
          else if (Date.now() - silentSince > silenceTimeout) {
            console.log('[Whisper] silence after speech detected, stopping');
            recorderRef.current?.stop();
            return;
          }
        }
      }

      rafRef.current = requestAnimationFrame(checkSilence);
    };

    // Give mic 1s to warm up before starting silence detection
    setTimeout(() => {
      rafRef.current = requestAnimationFrame(checkSilence);
    }, 1000);

    console.log('[Whisper] recording started');
  }, [cleanup, silenceThreshold, silenceTimeout]);

  const stop = useCallback(() => {
    console.log('[Whisper] stop() called');
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    } else {
      cleanup();
      setIsRecording(false);
    }
  }, [cleanup]);

  return { transcript, isRecording, analyser, start, stop };
}
