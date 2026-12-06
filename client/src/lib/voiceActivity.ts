import { rms } from './audio';

export interface VoiceActivityOptions {
  /** Loudness (0–1) that counts as someone talking. */
  threshold?: number;
  /** How long it must last, so a cough or a clatter doesn't count. */
  holdMs?: number;
}

/**
 * Listens to the mic while Novaa speaks and calls `onSpeech` when the person talks over it.
 * Echo cancellation keeps Novaa's own voice out on most setups; headphones make it foolproof.
 * Returns a function that stops listening.
 */
export async function watchForSpeech(
  onSpeech: () => void,
  { threshold = 0.32, holdMs = 350 }: VoiceActivityOptions = {},
): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const ctx = new AudioContext();
  const node = ctx.createAnalyser();
  node.fftSize = 256;
  ctx.createMediaStreamSource(stream).connect(node);
  const data = new Uint8Array(node.frequencyBinCount);

  let raf = 0;
  let loudSince: number | null = null;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
  };

  const check = (now: number) => {
    if (stopped) return;
    node.getByteFrequencyData(data);
    if (rms(data) >= threshold) {
      loudSince ??= now;
      if (now - loudSince >= holdMs) {
        stop();
        onSpeech();
        return;
      }
    } else {
      loudSince = null;
    }
    raf = requestAnimationFrame(check);
  };
  // Skip the first moment, while echo cancellation settles
  setTimeout(() => {
    if (!stopped) raf = requestAnimationFrame(check);
  }, 400);
  return stop;
}
