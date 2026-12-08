import { watchSpeech } from './vad';

export interface VoiceActivityOptions {
  /** How sure the speech detector must be (0 to 1), a bit stricter than when listening. */
  threshold?: number;
  /** How long the person must talk, so a cough or a clatter doesn't count. */
  minSpeechMs?: number;
}

/**
 * Listens to the mic while Novaa speaks and calls `onSpeech` when the person talks over it.
 * Echo cancellation keeps Novaa's own voice out on most setups; headphones make it foolproof.
 * Returns a function that stops listening.
 */
export async function watchForSpeech(
  onSpeech: () => void,
  { threshold = 0.6, minSpeechMs = 300 }: VoiceActivityOptions = {},
): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);

  let stopped = false;
  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
  };
  let watcher: { stop: () => void } | null = null;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    watcher?.stop();
    release();
  };

  try {
    watcher = await watchSpeech(
      ctx,
      source,
      {
        onSpeechStart: () => {
          if (stopped) return;
          stop();
          onSpeech();
        },
      },
      { threshold, minSpeechMs },
    );
  } catch (err) {
    release();
    throw err;
  }
  // Stopped while the detector was loading
  if (stopped) watcher.stop();
  return stop;
}
