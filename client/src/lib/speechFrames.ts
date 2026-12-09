// Plain numbers and audio helpers for speech detection (no browser APIs, so tests can use them).

import type { FrameProcessorOptions } from '@ricky0123/vad-web';

/** Silero v5 reads 512 samples (32 ms) of 16 kHz audio at a time. */
export const FRAME_SAMPLES = 512;
export const SAMPLE_RATE = 16000;
export const MS_PER_FRAME = (FRAME_SAMPLES / SAMPLE_RATE) * 1000;

export interface SpeechTuning {
  /** How sure the model must be (0 to 1) that a moment is speech. */
  threshold?: number;
  /** Talking this long counts as speech. */
  minSpeechMs?: number;
  /** Quiet this long after talking ends the turn. */
  endSilenceMs?: number;
}

export const DEFAULTS: Required<SpeechTuning> = { threshold: 0.5, minSpeechMs: 250, endSilenceMs: 1000 };

/** Silero's own advice: the "speech is over" threshold sits 0.15 below the "speech" one. */
export function frameOptions(tuning: SpeechTuning = {}): FrameProcessorOptions {
  const { threshold, minSpeechMs, endSilenceMs } = { ...DEFAULTS, ...tuning };
  return {
    positiveSpeechThreshold: threshold,
    negativeSpeechThreshold: Math.max(0.05, threshold - 0.15),
    minSpeechMs,
    redemptionMs: endSilenceMs,
    // We keep our own audio (onFrame), so the model's copy needs no padding
    preSpeechPadMs: 0,
    submitUserSpeechOnPause: false,
  };
}

/** Joins 16 kHz frames into one clip for speech-to-text. */
export function joinFrames(frames: Float32Array[]): Float32Array {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let at = 0;
  for (const f of frames) {
    out.set(f, at);
    at += f.length;
  }
  return out;
}
