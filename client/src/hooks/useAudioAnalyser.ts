import { useRef, useCallback, useState } from 'react';

export interface AudioAnalyser {
  getAmplitude: () => number;
  getFrequency: () => number;
}

export function useAudioAnalyser() {
  const [isActive, setIsActive] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const dataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  const getAmplitude = useCallback((): number => {
    const analyser = analyserRef.current;
    const data = dataRef.current;
    if (!analyser || !data) return 0;

    analyser.getByteFrequencyData(data);

    // RMS amplitude normalized to 0–1
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = data[i] / 255;
      sum += v * v;
    }
    return Math.sqrt(sum / data.length);
  }, []);

  const getFrequency = useCallback((): number => {
    const analyser = analyserRef.current;
    const data = dataRef.current;
    if (!analyser || !data) return 0;

    // Data already populated by getAmplitude (called same frame)
    // Weight: low (0–0.33), mid (0.33–0.66), high (0.66–1)
    const len = data.length;
    const third = Math.floor(len / 3);

    let low = 0, mid = 0, high = 0;
    for (let i = 0; i < third; i++) low += data[i];
    for (let i = third; i < third * 2; i++) mid += data[i];
    for (let i = third * 2; i < len; i++) high += data[i];

    const total = low + mid + high;
    if (total === 0) return 0;

    // Returns 0 (low-heavy) to 1 (high-heavy)
    return (mid * 0.5 + high * 1.0) / total;
  }, []);

  const start = useCallback(async () => {
    if (ctxRef.current) return;

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);

    ctxRef.current = audioCtx;
    analyserRef.current = analyser;
    streamRef.current = stream;
    dataRef.current = new Uint8Array(analyser.frequencyBinCount);
    setIsActive(true);
  }, []);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    ctxRef.current?.close();
    ctxRef.current = null;
    analyserRef.current = null;
    streamRef.current = null;
    dataRef.current = null;
    setIsActive(false);
  }, []);

  return { isActive, start, stop, getAmplitude, getFrequency };
}
