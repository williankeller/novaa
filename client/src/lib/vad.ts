// Notices when someone starts and stops talking. Uses Silero VAD, a small neural network
// (2 MB, runs on the CPU) that tells speech apart from noise, so a fan, a clatter or music
// doesn't count as talking the way it would with a plain loudness check. If the model can't
// load, it falls back to the loudness check so listening still works.

import { rms } from './audio';
import { assetUrl } from './assets';
import { debugLog } from './debug';
import { DEFAULTS, FRAME_SAMPLES, frameOptions, MS_PER_FRAME, SAMPLE_RATE, type SpeechTuning } from './speechFrames';

export { FRAME_SAMPLES, SAMPLE_RATE, joinFrames, type SpeechTuning } from './speechFrames';

export interface SpeechEvents {
  /** Someone has been talking long enough that it isn't a cough or a click. */
  onSpeechStart?: () => void;
  /** They stopped: quiet for a while after talking. */
  onSpeechEnd?: () => void;
  /** Every 32 ms of microphone audio, at 16 kHz (what speech-to-text models expect). */
  onFrame?: (frame: Float32Array) => void;
}

export interface SpeechWatcher {
  /** Which detector ended up running: the speech model, or the loudness fallback. */
  readonly kind: 'silero' | 'volume';
  /** Stops watching. Leaves the microphone and audio context to their owner. */
  stop: () => void;
}

type VadLib = typeof import('@ricky0123/vad-web');
type Ort = typeof import('onnxruntime-web/wasm');
type SileroCtor = typeof import('@ricky0123/vad-web/dist/models').Silero;

interface Runtime {
  vad: VadLib;
  ort: Ort;
  Silero: SileroCtor;
  model: ArrayBuffer;
}

let runtime: Promise<Runtime> | null = null;

/** Loads the model and its runtime once per page; later listens reuse them. */
function loadRuntime(): Promise<Runtime> {
  runtime ??= (async () => {
    const [vad, models, ort, res] = await Promise.all([
      import('@ricky0123/vad-web'),
      import('@ricky0123/vad-web/dist/models'),
      import('onnxruntime-web/wasm'),
      fetch(assetUrl('vad/silero_vad_v5.onnx')),
    ]);
    if (!res.ok) throw new Error(`Speech detector model: HTTP ${res.status}`);
    // The build ships the runtime's WebAssembly itself; the dev server can't, so the app serves a copy
    if (import.meta.env.DEV) ort.env.wasm.wasmPaths = assetUrl('vad/');
    ort.env.logLevel = 'error';
    return { vad, ort, Silero: models.Silero, model: await res.arrayBuffer() };
  })();
  // A failed load (offline, blocked) gets another try next time
  runtime.catch(() => (runtime = null));
  return runtime;
}

/** Starts loading the speech detector ahead of time, so the first listen doesn't wait. */
export function preloadSpeechDetector(): void {
  loadRuntime().catch(() => {});
}

/** The audio worklet hands over 16 kHz frames. One registration per audio context. */
const worklets = new WeakMap<AudioContext, Promise<void>>();
function addWorklet(ctx: AudioContext): Promise<void> {
  let ready = worklets.get(ctx);
  if (!ready) {
    ready = ctx.audioWorklet.addModule(assetUrl('vad/vad.worklet.bundle.min.js'));
    worklets.set(ctx, ready);
  }
  return ready;
}

/**
 * Watches `source` for speech. Frames (onFrame) need the audio worklet; telling speech
 * from silence uses the Silero model, or loudness if the model can't load.
 */
export async function watchSpeech(
  ctx: AudioContext,
  source: AudioNode,
  events: SpeechEvents,
  tuning: SpeechTuning = {},
): Promise<SpeechWatcher> {
  try {
    return await watchWithSilero(ctx, source, events, tuning);
  } catch (err) {
    debugLog(`[VAD] speech model unavailable, using loudness instead: ${String(err)}`);
    return watchWithVolume(ctx, source, events, tuning);
  }
}

async function watchWithSilero(
  ctx: AudioContext,
  source: AudioNode,
  events: SpeechEvents,
  tuning: SpeechTuning,
): Promise<SpeechWatcher> {
  const [{ vad, ort, Silero, model: bytes }] = await Promise.all([loadRuntime(), addWorklet(ctx)]);
  // Each watcher gets its own model session and state, so two never mix up their audio.
  // (Built by hand rather than with Silero.new, which logs to the console every time.)
  const session = await ort.InferenceSession.create(new Uint8Array(bytes));
  const model = new Silero(
    session,
    new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]),
    new ort.Tensor('int64', [BigInt(SAMPLE_RATE)]),
    ort,
  );
  const processor = new vad.FrameProcessor(model.process, model.reset_state, frameOptions(tuning), MS_PER_FRAME);
  processor.resume();

  const node = new AudioWorkletNode(ctx, 'vad-helper-worklet', { processorOptions: { frameSamples: FRAME_SAMPLES } });
  let stopped = false;
  // Frames are scored one at a time, in order
  let queue = Promise.resolve();
  node.port.onmessage = (e: MessageEvent<{ message: string; data?: ArrayBuffer }>) => {
    if (stopped || e.data.message !== vad.Message.AudioFrame || !e.data.data) return;
    const frame = new Float32Array(e.data.data);
    events.onFrame?.(frame);
    queue = queue
      .then(() =>
        processor.process(frame, (ev) => {
          if (stopped) return;
          if (ev.msg === vad.Message.SpeechRealStart) {
            debugLog('[VAD] speech');
            events.onSpeechStart?.();
          } else if (ev.msg === vad.Message.SpeechEnd) {
            debugLog('[VAD] speech ended');
            events.onSpeechEnd?.();
          }
        }),
      )
      .catch((err) => debugLog(`[VAD] frame failed: ${String(err)}`));
  };
  source.connect(node);

  return {
    kind: 'silero',
    stop: () => {
      if (stopped) return;
      stopped = true;
      node.port.postMessage(vad.Message.SpeechStop);
      node.port.onmessage = null;
      try {
        source.disconnect(node);
      } catch {
        // the source was already disconnected
      }
      void queue.then(() => model.release()).catch(() => {});
    },
  };
}

/**
 * The fallback: speech is anything loud enough for long enough. Frames still come from
 * the worklet when it's available, so on-device speech-to-text keeps working.
 */
async function watchWithVolume(
  ctx: AudioContext,
  source: AudioNode,
  events: SpeechEvents,
  tuning: SpeechTuning,
): Promise<SpeechWatcher> {
  const { minSpeechMs, endSilenceMs } = { ...DEFAULTS, ...tuning };
  const speechLevel = 0.3;
  const quietLevel = 0.15;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);
  const data = new Uint8Array(analyser.frequencyBinCount);

  let frames: AudioWorkletNode | null = null;
  if (events.onFrame) {
    try {
      await addWorklet(ctx);
      frames = new AudioWorkletNode(ctx, 'vad-helper-worklet', { processorOptions: { frameSamples: FRAME_SAMPLES } });
      frames.port.onmessage = (e: MessageEvent<{ data?: ArrayBuffer }>) => {
        if (e.data.data) events.onFrame?.(new Float32Array(e.data.data));
      };
      source.connect(frames);
    } catch (err) {
      debugLog(`[VAD] no audio frames: ${String(err)}`);
    }
  }

  let stopped = false;
  let raf = 0;
  let loudSince: number | null = null;
  let quietSince: number | null = null;
  let speaking = false;

  const check = (now: number) => {
    if (stopped) return;
    analyser.getByteFrequencyData(data);
    const level = rms(data);
    if (!speaking) {
      if (level >= speechLevel) {
        loudSince ??= now;
        if (now - loudSince >= minSpeechMs) {
          speaking = true;
          quietSince = null;
          events.onSpeechStart?.();
        }
      } else loudSince = null;
    } else if (level >= quietLevel) {
      quietSince = null;
    } else {
      quietSince ??= now;
      if (now - quietSince >= endSilenceMs) {
        speaking = false;
        loudSince = null;
        events.onSpeechEnd?.();
      }
    }
    raf = requestAnimationFrame(check);
  };
  // Give the mic (and echo cancellation) a moment to settle before judging loudness
  const warmup = setTimeout(() => (raf = requestAnimationFrame(check)), 400);

  return {
    kind: 'volume',
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(warmup);
      cancelAnimationFrame(raf);
      try {
        source.disconnect(analyser);
        if (frames) source.disconnect(frames);
      } catch {
        // already disconnected
      }
      frames?.port.postMessage('SPEECH_STOP');
    },
  };
}
