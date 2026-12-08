import type { AudioAnalyser } from './audio';
import { speakable } from './speakable';

/** Speaks a reply sentence by sentence. Implemented by SpeechPlayer (OpenAI or Kokoro voices) and BrowserSpeaker. */
export interface Speaker {
  readonly analyser: AudioAnalyser;
  /** Queues a sentence. */
  say(text: string): void;
  /** No more sentences are coming; play() resolves once the queue drains. */
  end(): void;
  play(): Promise<void>;
  stop(): void;
}

export const browserCanSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

/** The browser's own voices, best ones for the person's language first. */
export function browserVoices(): SpeechSynthesisVoice[] {
  if (!browserCanSpeak) return [];
  const lang = navigator.language.slice(0, 2);
  return [...speechSynthesis.getVoices()].sort(
    (a, b) =>
      Number(b.lang.startsWith(lang)) - Number(a.lang.startsWith(lang)) ||
      Number(/natural|neural|online|google/i.test(b.name)) - Number(/natural|neural|online|google/i.test(a.name)) ||
      a.name.localeCompare(b.name),
  );
}

/**
 * Speaks with the browser's built-in voices: free, no API key. The browser doesn't
 * expose the audio itself, so the orb follows a simulated voice level instead.
 */
export class BrowserSpeaker implements Speaker {
  readonly analyser: AudioAnalyser;
  private queue: string[] = [];
  private ended = false;
  private stopped = false;
  private wake: (() => void) | null = null;
  private finishCurrent: (() => void) | null = null;
  private speaking = false;
  private bump = 0;

  constructor(
    private readonly onFirstAudio: () => void,
    private readonly voiceName = '',
  ) {
    let level = 0;
    this.analyser = {
      getAmplitude: () => {
        const t = performance.now() / 1000;
        // Syllable-like wobble while speaking, plus a kick on every word
        const target = this.speaking
          ? 0.22 + 0.18 * Math.abs(Math.sin(t * 11)) * Math.abs(Math.sin(t * 2.7)) + this.bump
          : 0;
        this.bump *= 0.9;
        level += (target - level) * 0.25;
        return level;
      },
      getFrequency: () => 0.4 + 0.15 * Math.sin(performance.now() / 400),
    };
  }

  say(text: string): void {
    const words = speakable(text);
    if (!words) return;
    this.queue.push(words);
    this.wake?.();
  }

  end(): void {
    this.ended = true;
    this.wake?.();
  }

  async play(): Promise<void> {
    let first = true;
    for (;;) {
      if (this.stopped) return;
      const text = this.queue.shift();
      if (text === undefined) {
        if (this.ended) return;
        await new Promise<void>((resolve) => (this.wake = resolve));
        this.wake = null;
        continue;
      }
      await this.speak(text, () => {
        if (first) {
          first = false;
          this.onFirstAudio();
        }
      });
    }
  }

  stop(): void {
    this.stopped = true;
    this.ended = true;
    this.speaking = false;
    this.wake?.();
    this.finishCurrent?.();
    if (browserCanSpeak) speechSynthesis.cancel();
  }

  private speak(text: string, onStart: () => void): Promise<void> {
    return new Promise<void>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      const voice = this.voiceName ? speechSynthesis.getVoices().find((v) => v.name === this.voiceName) : undefined;
      if (voice) utterance.voice = voice;
      else utterance.lang = navigator.language;
      const done = () => {
        this.speaking = false;
        this.finishCurrent = null;
        resolve();
      };
      this.finishCurrent = done;
      utterance.onstart = () => {
        this.speaking = true;
        onStart();
      };
      utterance.onboundary = () => (this.bump = 0.2);
      utterance.onend = done;
      utterance.onerror = done;
      speechSynthesis.speak(utterance);
    });
  }
}
