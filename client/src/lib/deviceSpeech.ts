// Speech models that run on this device: speech-to-text (Whisper or Moonshine) and Novaa's
// voice (Kokoro). Each downloads once when the person asks for it, stays in the browser's
// cache, and runs in its own worker. Nothing said to them leaves the computer.

import { debugLog } from './debug';
import { deviceModelInfo, whisperLanguage, type DeviceKind } from './deviceModels';
import type { WorkerRequest, WorkerResponse } from './deviceSpeech.worker';

export const deviceCanRunSpeech =
  typeof WebAssembly !== 'undefined' && typeof Worker !== 'undefined' && typeof caches !== 'undefined';

export const DEVICE_UNSUPPORTED = "This browser can't run speech models itself. Try a recent Chrome, Edge or Firefox.";

export type DeviceModelStatus = 'unsupported' | 'idle' | 'checking' | 'not-downloaded' | 'loading' | 'ready' | 'error';

export interface DeviceModelState {
  /** Listen: 'moonshine' or 'whisper'. Speak: 'kokoro'. */
  model: string | null;
  status: DeviceModelStatus;
  /** 0 to 1 while loading. */
  progress: number;
  error: string | null;
}

const initial = (): DeviceModelState => ({
  model: null,
  status: deviceCanRunSpeech ? 'idle' : 'unsupported',
  progress: 0,
  error: null,
});

let state: Record<DeviceKind, DeviceModelState> = { listen: initial(), speak: initial() };
const listeners = new Set<() => void>();
const set = (kind: DeviceKind, patch: Partial<DeviceModelState>) => {
  state = { ...state, [kind]: { ...state[kind], ...patch } };
  listeners.forEach((l) => l());
};

/** For useSyncExternalStore. */
export const deviceSpeechStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: () => state,
};

// ---- Workers -------------------------------------------------------------

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

class SpeechWorker {
  private worker = new Worker(new URL('./deviceSpeech.worker.ts', import.meta.url), { type: 'module' });
  private pending = new Map<number, Pending>();
  private nextId = 1;
  onProgress: (p: number) => void = () => {};

  constructor() {
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if ('op' in msg) {
        this.onProgress(msg.progress);
        return;
      }
      const job = this.pending.get(msg.id);
      if (!job) return;
      this.pending.delete(msg.id);
      if (msg.ok) job.resolve(msg.result);
      else job.reject(msg.error === 'cancelled' ? new DOMException('Aborted', 'AbortError') : new Error(msg.error));
    };
    this.worker.onerror = (e) => this.failAll(new Error(e.message || 'The speech worker stopped'));
  }

  run<T>(req: DistributiveOmit<Exclude<WorkerRequest, { op: 'cancel' }>, 'id'>, signal?: AbortSignal): Promise<T> {
    const id = this.nextId++;
    const transfer = 'audio' in req ? [req.audio.buffer] : [];
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      signal?.addEventListener(
        'abort',
        () => {
          // Skipped if it hasn't started; a sentence already being made just finishes unheard
          this.worker.postMessage({ op: 'cancel', id } satisfies WorkerRequest);
          if (this.pending.delete(id)) reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
      this.worker.postMessage({ ...req, id }, transfer as Transferable[]);
    });
  }

  terminate() {
    this.worker.terminate();
    this.failAll(new DOMException('Aborted', 'AbortError'));
  }

  private failAll(err: Error) {
    for (const job of this.pending.values()) job.reject(err);
    this.pending.clear();
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

const workers: Partial<Record<DeviceKind, SpeechWorker>> = {};
/** What each worker has loaded. */
const loaded: Partial<Record<DeviceKind, string>> = {};
const loadQueue: Record<DeviceKind, Promise<void>> = { listen: Promise.resolve(), speak: Promise.resolve() };

// ---- Downloads -----------------------------------------------------------

const CACHES = ['transformers-cache', 'kokoro-voices'];
const MARK = 'novaa-device-speech';

/** Models that finished downloading here (the cache alone can hold a half-finished download). */
function marks(): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(MARK) ?? '{}');
  } catch {
    return {};
  }
}
function mark(repo: string, done: boolean) {
  const all = marks();
  if (done) all[repo] = true;
  else delete all[repo];
  try {
    localStorage.setItem(MARK, JSON.stringify(all));
  } catch {
    // storage blocked: it'll check the download again next time
  }
}

/** The cached files that belong to a model. */
async function cachedFiles(repo: string): Promise<[Cache, Request][]> {
  const found: [Cache, Request][] = [];
  for (const name of CACHES) {
    if (!(await caches.has(name))) continue;
    const cache = await caches.open(name);
    for (const req of await cache.keys()) if (req.url.includes(`/${repo}/`)) found.push([cache, req]);
  }
  return found;
}

async function isDownloaded(repo: string): Promise<boolean> {
  return Boolean(marks()[repo]) && (await cachedFiles(repo)).length > 0;
}

function loadError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/quota|storage/i.test(message)) return 'Not enough free disk space for the speech model.';
  if (/fetch|network|load failed/i.test(message))
    return 'The download was interrupted. Check your connection and retry.';
  if (/out of memory|OOM/i.test(message)) return 'This computer ran out of memory loading the speech model.';
  return `Couldn't load the speech model: ${message}`;
}

/** Switches to a model: loads it right away if it's downloaded, otherwise waits for downloadDeviceModel(). */
export async function selectDeviceModel(kind: DeviceKind, model: string): Promise<void> {
  if (!deviceCanRunSpeech) return;
  const current = state[kind];
  if (current.model === model && current.status !== 'idle' && current.status !== 'error') return;
  const info = deviceModelInfo(kind, model);
  if (!info) return;
  set(kind, { model, status: 'checking', progress: 0, error: null });
  try {
    const cached = await isDownloaded(info.repo);
    if (state[kind].model !== model) return;
    if (cached) await load(kind, model);
    else set(kind, { status: 'not-downloaded' });
  } catch (err) {
    if (state[kind].model === model) set(kind, { status: 'error', error: loadError(err) });
  }
}

/** Downloads (once) and loads the selected model. */
export function downloadDeviceModel(kind: DeviceKind): Promise<void> {
  const model = state[kind].model;
  if (!model) return Promise.resolve();
  void navigator.storage?.persist?.().catch(() => {});
  return load(kind, model);
}

function load(kind: DeviceKind, model: string): Promise<void> {
  set(kind, { status: 'loading', progress: 0, error: null });
  const run = async () => {
    if (state[kind].model !== model) return; // switched away while queued
    if (workers[kind] && loaded[kind] === model) {
      set(kind, { status: 'ready', progress: 1 });
      return;
    }
    const info = deviceModelInfo(kind, model)!;
    // A fresh worker per model, so the old one's memory goes with it
    workers[kind]?.terminate();
    const worker = new SpeechWorker();
    workers[kind] = worker;
    delete loaded[kind];
    worker.onProgress = (progress) => {
      if (state[kind].model === model && state[kind].status === 'loading') set(kind, { progress });
    };
    try {
      if (kind === 'listen') {
        await worker.run({ op: 'load-listen', repo: info.repo, dtype: info.dtype });
      } else {
        await worker.run({ op: 'load-speak', repo: info.repo, dtype: info.dtype });
      }
      loaded[kind] = model;
      mark(info.repo, true);
      if (state[kind].model === model) set(kind, { status: 'ready', progress: 1 });
    } catch (err) {
      debugLog(`[Device speech] ${kind} model failed to load:`, err);
      worker.terminate();
      if (workers[kind] === worker) delete workers[kind];
      if (state[kind].model === model) set(kind, { status: 'error', error: loadError(err) });
    }
  };
  loadQueue[kind] = loadQueue[kind].then(run);
  return loadQueue[kind];
}

/** Frees the model's memory when Novaa stops using it. The download stays. */
export async function releaseDeviceModel(kind: DeviceKind): Promise<void> {
  if (!deviceCanRunSpeech) return;
  set(kind, { model: null, status: 'idle', progress: 0, error: null });
  loadQueue[kind] = loadQueue[kind].then(() => {
    if (state[kind].model) return;
    workers[kind]?.terminate();
    delete workers[kind];
    delete loaded[kind];
  });
  await loadQueue[kind];
}

/** Deletes the downloaded model to free disk space. */
export async function removeDeviceModel(kind: DeviceKind): Promise<void> {
  const model = state[kind].model;
  const info = model && deviceModelInfo(kind, model);
  if (!info) return;
  await loadQueue[kind];
  workers[kind]?.terminate();
  delete workers[kind];
  delete loaded[kind];
  mark(info.repo, false);
  for (const [cache, req] of await cachedFiles(info.repo)) await cache.delete(req);
  if (state[kind].model === model) set(kind, { status: 'not-downloaded', progress: 0 });
}

function notReady(kind: DeviceKind): Error {
  const s = state[kind];
  const what = kind === 'listen' ? 'speech recognition' : 'voice';
  switch (s.status) {
    case 'unsupported':
      return new Error(DEVICE_UNSUPPORTED);
    case 'not-downloaded': {
      const info = s.model ? deviceModelInfo(kind, s.model) : undefined;
      return new Error(`Download the on-device ${what} in Settings first (${info?.size ?? 'once'}).`);
    }
    case 'error':
      return new Error(s.error ?? `The on-device ${what} couldn't load.`);
    default:
      return new Error(`The on-device ${what} isn't ready yet. Try again in a moment.`);
  }
}

/** Resolves once the model is ready, waiting out a load from the cache; throws if it can't be used. */
export async function deviceModelReady(kind: DeviceKind): Promise<void> {
  const busy = () => state[kind].status === 'checking' || state[kind].status === 'loading';
  if (busy()) {
    await new Promise<void>((resolve) => {
      const stop = deviceSpeechStore.subscribe(() => {
        if (!busy()) {
          stop();
          resolve();
        }
      });
    });
  }
  if (state[kind].status !== 'ready' || !workers[kind] || loaded[kind] !== state[kind].model) throw notReady(kind);
}

/** Turns 16 kHz speech into text. */
export async function transcribe(audio: Float32Array, signal?: AbortSignal): Promise<string> {
  await deviceModelReady('listen');
  const info = deviceModelInfo('listen', state.listen.model!)!;
  const language = info.englishOnly ? null : whisperLanguage(navigator.language);
  return workers.listen!.run<string>({ op: 'transcribe', audio, language }, signal);
}

/** Makes one sentence of Novaa's voice. */
export async function synthesize(
  text: string,
  voice: string,
  signal?: AbortSignal,
): Promise<{ samples: Float32Array; sampleRate: number }> {
  await deviceModelReady('speak');
  return workers.speak!.run({ op: 'speak', text, voice }, signal);
}
