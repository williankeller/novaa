import { createAnalyser, type AudioAnalyser } from './audio';
import { errorFrom } from './api';
import type { Speaker } from './speaker';
import { speakable } from './speakable';
import { synthesize } from './deviceSpeech';

/** Makes one sentence of audio. */
export type VoiceSource = (text: string, ctx: AudioContext, signal: AbortSignal) => Promise<AudioBuffer>;

/** OpenAI's voices, through the server. */
export const serverVoice: VoiceSource = async (text, ctx, signal) => {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal,
  });
  if (!res.ok) throw await errorFrom(res);
  return ctx.decodeAudioData(await res.arrayBuffer());
};

/** Kokoro, running on this device. */
export const deviceVoice =
  (voice: string): VoiceSource =>
  async (text, ctx, signal) => {
    const { samples, sampleRate } = await synthesize(text, voice, signal);
    const buffer = ctx.createBuffer(1, Math.max(1, samples.length), sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);
    return buffer;
  };

/**
 * Speaks a reply sentence by sentence (OpenAI voices, or Kokoro on this device). Each sentence's audio is requested as
 * soon as it arrives (so later sentences load while earlier ones play), and
 * playback stays strictly in order through one shared analyser for the orb.
 */
export class SpeechPlayer implements Speaker {
  readonly analyser: AudioAnalyser;
  private ctx = new AudioContext();
  private node: AnalyserNode;
  private queue: Promise<AudioBuffer>[] = [];
  private ended = false;
  private wake: (() => void) | null = null;
  private source: AudioBufferSourceNode | null = null;
  private abort = new AbortController();

  constructor(
    private readonly onFirstAudio: () => void,
    private readonly voice: VoiceSource = serverVoice,
  ) {
    this.node = this.ctx.createAnalyser();
    this.node.fftSize = 256;
    this.node.connect(this.ctx.destination);
    this.analyser = createAnalyser(this.node);
  }

  /** Queues a sentence. Its audio starts loading right away. */
  say(text: string): void {
    const words = speakable(text);
    if (!words) return;
    const audio = this.load(words);
    audio.catch(() => {}); // surfaced by play(); avoid "unhandled rejection" noise if stopped first
    this.queue.push(audio);
    this.wake?.();
  }

  /** No more sentences are coming; play() resolves once the queue drains. */
  end(): void {
    this.ended = true;
    this.wake?.();
  }

  async play(): Promise<void> {
    let first = true;
    for (;;) {
      const next = this.queue.shift();
      if (!next) {
        if (this.ended || this.stopped) return;
        await new Promise<void>((resolve) => (this.wake = resolve));
        this.wake = null;
        continue;
      }
      let buffer: AudioBuffer;
      try {
        buffer = await next;
      } catch (err) {
        if (this.stopped) return;
        throw err;
      }
      if (this.stopped) return;
      if (first) {
        first = false;
        this.onFirstAudio();
      }
      await this.playBuffer(buffer);
    }
  }

  stop(): void {
    this.abort.abort();
    this.ended = true;
    this.wake?.();
    try {
      this.source?.stop();
    } catch {
      // already stopped
    }
    this.source = null;
    void this.ctx.close().catch(() => {});
  }

  private get stopped(): boolean {
    return this.abort.signal.aborted;
  }

  private load(text: string): Promise<AudioBuffer> {
    return this.voice(text, this.ctx, this.abort.signal);
  }

  private async playBuffer(buffer: AudioBuffer): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.node);
    this.source = source;
    await new Promise<void>((resolve) => {
      source.onended = () => resolve();
      this.abort.signal.addEventListener('abort', () => resolve(), { once: true });
      source.start();
    });
    source.disconnect();
  }
}
