// The speech models that can run on this device, inside the browser (transformers.js).

export type DeviceKind = 'listen' | 'speak';

export type ListenModel = 'moonshine' | 'whisper';

export interface DeviceModelInfo {
  /** Hugging Face repository the files download from. */
  repo: string;
  name: string;
  /** Download size, shown before downloading (measured: model files plus tokenizer and config). */
  size: string;
  blurb: string;
  /** File precision: 'q8' (8-bit) downloads about a quarter of full precision and runs well on any CPU. */
  dtype: 'q8';
  /** Speaks only English (Whisper is told the browser's language instead). */
  englishOnly: boolean;
}

export const LISTEN_MODELS: Record<ListenModel, DeviceModelInfo> = {
  moonshine: {
    repo: 'onnx-community/moonshine-base-ONNX',
    name: 'Moonshine',
    size: '~65 MB',
    blurb: 'Fast, even on older computers. English only.',
    dtype: 'q8',
    englishOnly: true,
  },
  whisper: {
    repo: 'onnx-community/whisper-base',
    name: 'Whisper',
    size: '~80 MB',
    blurb: 'Many languages: it listens for the language your browser is set to.',
    dtype: 'q8',
    englishOnly: false,
  },
};

export const SPEAK_MODEL: DeviceModelInfo = {
  repo: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  name: 'Kokoro',
  size: '~95 MB',
  blurb: 'Natural voices, made on this computer. English only, and best on a fast computer.',
  dtype: 'q8',
  englishOnly: true,
};

export const DEFAULT_LISTEN_MODEL: ListenModel = 'moonshine';
export const DEFAULT_DEVICE_VOICE = 'af_heart';

/**
 * Kokoro's better-rated voices (kokoro-js grades each one), best first.
 * American voices start with "a", British with "b"; then f(emale) or m(ale).
 */
export const DEVICE_VOICES: [id: string, label: string][] = [
  ['af_heart', 'Heart (American)'],
  ['af_bella', 'Bella (American)'],
  ['af_nicole', 'Nicole (American, soft)'],
  ['bf_emma', 'Emma (British)'],
  ['am_fenrir', 'Fenrir (American)'],
  ['am_michael', 'Michael (American)'],
  ['am_puck', 'Puck (American)'],
  ['bm_george', 'George (British)'],
  ['bm_fable', 'Fable (British)'],
];

export const isListenModel = (m: unknown): m is ListenModel => m === 'moonshine' || m === 'whisper';

export function deviceModelInfo(kind: DeviceKind, model: string): DeviceModelInfo | undefined {
  return kind === 'speak' ? SPEAK_MODEL : LISTEN_MODELS[model as ListenModel];
}

/** Whisper names languages by two-letter code: "pt-BR" → "pt". */
export const whisperLanguage = (locale: string): string => locale.slice(0, 2).toLowerCase() || 'en';

/**
 * Overall download progress from transformers.js's per-file reports. Files are found one by one,
 * so the total grows as the download goes; the bar never moves backwards.
 */
export class DownloadProgress {
  private files = new Map<string, { loaded: number; total: number }>();
  private shown = 0;

  update(report: { status: string; file?: string; loaded?: number; total?: number }): number {
    if (!report.file) return this.shown;
    if (report.status === 'progress' && report.total) {
      this.files.set(report.file, { loaded: report.loaded ?? 0, total: report.total });
    } else if (report.status === 'done') {
      const f = this.files.get(report.file);
      if (f) f.loaded = f.total;
    }
    let loaded = 0;
    let total = 0;
    for (const f of this.files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    if (total > 0) this.shown = Math.max(this.shown, Math.min(1, loaded / total));
    return this.shown;
  }
}
