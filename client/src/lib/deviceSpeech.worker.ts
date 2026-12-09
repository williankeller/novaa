// Runs on-device speech models off the main thread, so the orb keeps animating.
// One worker hosts one model: speech-to-text (Whisper or Moonshine) or text-to-speech (Kokoro).

import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
import type { KokoroTTS } from 'kokoro-js';
import { assetUrl } from './assets';
import { DownloadProgress } from './deviceModels';

export type WorkerRequest =
  | { id: number; op: 'load-listen'; repo: string; dtype: string }
  | { id: number; op: 'load-speak'; repo: string; dtype: string }
  | { id: number; op: 'transcribe'; audio: Float32Array; language: string | null }
  | { id: number; op: 'speak'; text: string; voice: string }
  | { op: 'cancel'; id: number };

export type WorkerResponse =
  | { id: number; ok: true; result?: unknown }
  | { id: number; ok: false; error: string }
  | { op: 'progress'; progress: number };

// Model files come from Hugging Face once, then from the browser's cache. The runtime comes with the app.
env.allowLocalModels = false;
env.useBrowserCache = true;
// The build ships the runtime's WebAssembly itself; the dev server can't, so the app serves a copy there
if (import.meta.env.DEV && env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = assetUrl('speech/');

let recognizer: AutomaticSpeechRecognitionPipeline | null = null;
let multilingual = false;
let tts: KokoroTTS | null = null;

const cancelled = new Set<number>();
/** One job at a time, in order: the model can't run two at once. */
let queue: Promise<void> = Promise.resolve();

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg, transfer);

function progressReporter() {
  const progress = new DownloadProgress();
  return (report: unknown) =>
    post({ op: 'progress', progress: progress.update(report as Parameters<DownloadProgress['update']>[0]) });
}

async function handle(
  req: Exclude<WorkerRequest, { op: 'cancel' }>,
): Promise<{ result?: unknown; transfer?: Transferable[] }> {
  switch (req.op) {
    case 'load-listen': {
      const options = {
        dtype: req.dtype,
        // Plain WebAssembly: works in every browser, and 8-bit models run well on it
        device: 'wasm',
        progress_callback: progressReporter(),
      };
      // pipeline()'s overloads are too much for TypeScript to resolve here
      const load = pipeline as unknown as (task: string, model: string, opts: object) => Promise<unknown>;
      recognizer = (await load(
        'automatic-speech-recognition',
        req.repo,
        options,
      )) as AutomaticSpeechRecognitionPipeline;
      multilingual = /whisper/.test(req.repo) && !/\.en$/.test(req.repo);
      return {};
    }
    case 'load-speak': {
      const { KokoroTTS } = await import('kokoro-js');
      tts = await KokoroTTS.from_pretrained(req.repo, {
        dtype: req.dtype as 'q8',
        device: 'wasm',
        progress_callback: progressReporter(),
      });
      return {};
    }
    case 'transcribe': {
      if (!recognizer) throw new Error('Speech-to-text model not loaded');
      const options: Record<string, unknown> = { chunk_length_s: 30, stride_length_s: 5 };
      if (multilingual) Object.assign(options, { language: req.language ?? 'en', task: 'transcribe' });
      let out;
      try {
        out = await recognizer(req.audio, options);
      } catch (err) {
        // A language Whisper doesn't know: let it fall back to English rather than fail
        if (!multilingual || !/not supported/i.test(String(err))) throw err;
        out = await recognizer(req.audio, { ...options, language: 'en' });
      }
      const text = (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text).trim();
      return { result: text };
    }
    case 'speak': {
      if (!tts) throw new Error('Voice model not loaded');
      const audio = await tts.generate(req.text, { voice: req.voice as 'af_heart' });
      const samples = audio.audio as Float32Array;
      return { result: { samples, sampleRate: audio.sampling_rate }, transfer: [samples.buffer] };
    }
  }
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.op === 'cancel') {
    cancelled.add(req.id);
    return;
  }
  queue = queue.then(async () => {
    if (cancelled.delete(req.id)) {
      post({ id: req.id, ok: false, error: 'cancelled' });
      return;
    }
    try {
      const { result, transfer } = await handle(req);
      post({ id: req.id, ok: true, result }, transfer);
    } catch (err) {
      post({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
};
