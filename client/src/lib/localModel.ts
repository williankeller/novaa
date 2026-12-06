// Novaa's AI running inside this browser (WebLLM on WebGPU). The model downloads
// once, stays in the browser's storage, and loads in a few seconds after that.
// Nothing said to it leaves the computer.

import type { ChatCompletionMessageParam, InitProgressReport, WebWorkerMLCEngine } from '@mlc-ai/web-llm';

export interface BrowserModelInfo {
  name: string;
  /** Download size, shown before downloading. */
  size: string;
  blurb: string;
}

/** The models the server allows (server/src/settings.ts BROWSER_MODELS). */
export const BROWSER_MODEL_INFO: Record<string, BrowserModelInfo> = {
  'Llama-3.2-3B-Instruct-q4f16_1-MLC': {
    name: 'Llama 3.2 3B',
    size: '2.3 GB',
    blurb: 'Better replies with more personality.',
  },
  'Qwen2.5-1.5B-Instruct-q4f16_1-MLC': {
    name: 'Qwen 2.5 1.5B',
    size: '1 GB',
    blurb: 'Smaller and quicker on older computers, but plainer replies.',
  },
};

export const modelName = (id: string) => BROWSER_MODEL_INFO[id]?.name ?? id;
export const modelSize = (id: string) => BROWSER_MODEL_INFO[id]?.size ?? 'a large file';

/** WebGPU: Chrome and Edge on computers, and some newer browsers. */
export const browserCanRunModels = typeof navigator !== 'undefined' && 'gpu' in navigator;

export const UNSUPPORTED =
  "This browser can't run Novaa's AI itself. It needs WebGPU: try Chrome or Edge on a computer.";

export type LocalModelStatus =
  | 'unsupported'
  | 'idle'
  /** Looking in the browser's storage for the model. */
  | 'checking'
  | 'not-downloaded'
  /** Downloading, or loading from storage onto the graphics card. */
  | 'loading'
  | 'ready'
  | 'error';

export interface LocalModelState {
  model: string | null;
  status: LocalModelStatus;
  /** 0 to 1 while loading. */
  progress: number;
  error: string | null;
}

let state: LocalModelState = {
  model: null,
  status: browserCanRunModels ? 'idle' : 'unsupported',
  progress: 0,
  error: null,
};
const listeners = new Set<() => void>();
const set = (patch: Partial<LocalModelState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

/** For useSyncExternalStore. */
export const localModelStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  get: () => state,
};

let webllm: Promise<typeof import('@mlc-ai/web-llm')> | null = null;
const lib = () => (webllm ??= import('@mlc-ai/web-llm'));

let engine: WebWorkerMLCEngine | null = null;
/** The model on the graphics card right now. */
let loaded: string | null = null;
/** Loads run one after another, so switching models mid-load can't tangle them. */
let loadQueue: Promise<void> = Promise.resolve();

function loadError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/out of memory|device.*lost|OOM/i.test(message)) {
    return 'Your graphics card ran out of memory for this model. Try the smaller one in Settings.';
  }
  if (/quota|storage/i.test(message)) {
    return 'Not enough free disk space for the model. Free some space, or pick the smaller one in Settings.';
  }
  if (/fetch|network/i.test(message)) return 'The model download was interrupted. Check your connection and retry.';
  return `Couldn't load the in-browser model: ${message}`;
}

/** Switches to a model: loads it right away if it's already downloaded, otherwise waits for download(). */
export async function selectModel(model: string): Promise<void> {
  if (!browserCanRunModels) return;
  if (state.model === model && state.status !== 'idle' && state.status !== 'error') return;
  set({ model, status: 'checking', progress: 0, error: null });
  try {
    const cached = await (await lib()).hasModelInCache(model);
    if (state.model !== model) return;
    if (cached) await load(model);
    else set({ status: 'not-downloaded' });
  } catch (err) {
    if (state.model === model) set({ status: 'error', error: loadError(err) });
  }
}

/** Downloads (once) and loads the selected model. */
export function download(): Promise<void> {
  if (!state.model) return Promise.resolve();
  // Ask the browser not to clear a multi-gigabyte download when space runs low
  void navigator.storage?.persist?.().catch(() => {});
  return load(state.model);
}

function load(model: string): Promise<void> {
  set({ status: 'loading', progress: 0, error: null });
  const run = async () => {
    if (state.model !== model) return; // switched away while queued
    if (engine && loaded === model) {
      set({ status: 'ready', progress: 1 });
      return;
    }
    try {
      const { CreateWebWorkerMLCEngine } = await lib();
      const onProgress = (r: InitProgressReport) => {
        if (state.model === model) set({ progress: r.progress });
      };
      loaded = null;
      if (engine) {
        engine.setInitProgressCallback(onProgress);
        await engine.reload(model);
      } else {
        const worker = new Worker(new URL('./localModel.worker.ts', import.meta.url), { type: 'module' });
        engine = await CreateWebWorkerMLCEngine(worker, model, { initProgressCallback: onProgress });
      }
      loaded = model;
      if (state.model === model) set({ status: 'ready', progress: 1 });
    } catch (err) {
      if (state.model === model) set({ status: 'error', error: loadError(err) });
    }
  };
  loadQueue = loadQueue.then(run);
  return loadQueue;
}

/** Frees the graphics card when Novaa stops using the in-browser model. */
export async function releaseModel(): Promise<void> {
  if (!browserCanRunModels) return;
  set({ model: null, status: 'idle', progress: 0, error: null });
  loadQueue = loadQueue.then(async () => {
    if (state.model || !engine || !loaded) return;
    loaded = null;
    await engine.unload().catch(() => {});
  });
  await loadQueue;
}

/** Deletes the downloaded model to free disk space. */
export async function removeDownload(): Promise<void> {
  const model = state.model;
  if (!model) return;
  await loadQueue;
  if (loaded === model && engine) {
    loaded = null;
    await engine.unload().catch(() => {});
  }
  await (await lib()).deleteModelAllInfoInCache(model);
  if (state.model === model) set({ status: 'not-downloaded', progress: 0 });
}

function notReady(): Error {
  switch (state.status) {
    case 'unsupported':
      return new Error(UNSUPPORTED);
    case 'not-downloaded':
      return new Error(`Download Novaa's in-browser AI first (${modelSize(state.model ?? '')}, once).`);
    case 'error':
      return new Error(state.error ?? "The in-browser AI couldn't load.");
    default:
      return new Error("The in-browser AI isn't ready yet. Try again in a moment.");
  }
}

/** One reply at a time: a new one waits for the last to wind down. */
let generating: Promise<void> = Promise.resolve();

export type LocalMessage = ChatCompletionMessageParam;

/** Streams the model's reply as text pieces. Aborting the signal stops it mid-reply. */
export async function* generate(
  messages: LocalMessage[],
  maxTokens: number,
  signal: AbortSignal,
): AsyncGenerator<string> {
  // Still loading from storage (a few seconds): wait for it rather than failing
  if (state.status === 'checking' || state.status === 'loading') {
    await new Promise<void>((resolve) => {
      const stop = localModelStore.subscribe(() => {
        if (state.status !== 'checking' && state.status !== 'loading') {
          stop();
          resolve();
        }
      });
    });
  }
  const current = engine;
  if (!current || state.status !== 'ready' || loaded !== state.model) throw notReady();

  const previous = generating;
  let release!: () => void;
  generating = new Promise((r) => (release = r));
  const onAbort = () => void current.interruptGenerate();
  try {
    await previous;
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    signal.addEventListener('abort', onAbort);
    const stream = await current.chat.completions.create({ messages, max_tokens: maxTokens, stream: true });
    for await (const chunk of stream) {
      if (signal.aborted) break;
      const text = chunk.choices[0]?.delta?.content;
      if (text) yield text;
    }
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  } finally {
    signal.removeEventListener('abort', onAbort);
    release();
  }
}

/** The models hold about 4,000 tokens: drop the oldest turns so the prompt and the reply fit. */
export function fitContext<T extends { content: unknown }>(messages: T[], maxTokens: number, window = 4096): T[] {
  // About 3.5 characters per token in English, with room to spare
  const budget = (window - maxTokens - 256) * 3.2;
  const size = (m: T) => (typeof m.content === 'string' ? m.content.length : 0) + 8;
  const out = [...messages];
  let total = out.reduce((n, m) => n + size(m), 0);
  // Keep the system prompt (first) and the new message (last)
  while (total > budget && out.length > 2) total -= size(out.splice(1, 1)[0]);
  return out;
}
