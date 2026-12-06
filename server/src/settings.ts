// Settings people change from the Settings tab: which AI to use, its model,
// Novaa's voice and personality. Starts from server/.env and saves changes
// to server/data/settings.json, so they survive restarts.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Config } from './config.js';

export const PROVIDERS = ['openai', 'ollama', 'custom', 'browser'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const PERSONALITIES = ['warm', 'calm', 'playful', 'concise'] as const;
export type Personality = (typeof PERSONALITIES)[number];

export const OPENAI_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
] as const;

/**
 * Models that run inside the visitor's browser (WebLLM, on WebGPU). The browser
 * downloads one once and keeps it; the server never sees the model.
 */
export const BROWSER_MODELS = ['Llama-3.2-3B-Instruct-q4f16_1-MLC', 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC'] as const;

const DEFAULT_BASE_URL: Record<Provider, string> = {
  openai: 'https://api.openai.com/v1',
  ollama: 'http://localhost:11434/v1',
  custom: '',
  browser: '',
};

const DEFAULT_MODEL: Record<Provider, string> = {
  openai: 'gpt-4o-mini',
  ollama: 'llama3.2',
  custom: '',
  browser: BROWSER_MODELS[0],
};

/** The settings in effect right now. */
export interface Settings {
  provider: Provider;
  apiKey: string;
  baseUrl: string;
  chatModel: string;
  transcribeModel: string;
  ttsModel: string;
  ttsVoice: string;
  language: string;
  personality: Personality;
  customInstructions: string;
}

/** What the browser may see and change. The API key itself is never sent back. */
export interface PublicSettings {
  provider: Provider;
  baseUrl: string;
  chatModel: string;
  ttsVoice: string;
  personality: Personality;
  customInstructions: string;
  hasKey: boolean;
  /** False on a public site (NOVA_PUBLIC), where nobody may change settings. */
  editable: boolean;
}

export interface SettingsPatch {
  provider?: unknown;
  apiKey?: unknown;
  baseUrl?: unknown;
  chatModel?: unknown;
  ttsVoice?: unknown;
  personality?: unknown;
  customInstructions?: unknown;
}

/** What Novaa can do with the current settings. */
export interface Capabilities {
  /** Can talk to a language model. */
  chat: boolean;
  /** The model runs in the browser, not through the server. */
  inBrowser: boolean;
  /** Server-side speech-to-text and text-to-speech (OpenAI audio). Otherwise the browser does it. */
  audio: boolean;
  /** Why chat isn't ready, in words a person can act on. */
  missing: string | null;
}

type Saved = Partial<Omit<Settings, 'transcribeModel' | 'ttsModel' | 'language'>>;

export class SettingsError extends Error {}

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);

/** The in-browser provider only runs models from its own list. */
function pickModel(provider: Provider, model: string): string {
  if (provider === 'browser') return isOneOf(BROWSER_MODELS, model) ? model : DEFAULT_MODEL.browser;
  return model || DEFAULT_MODEL[provider];
}

export function guessProvider(env: Pick<Config, 'provider' | 'openaiBaseUrl'>): Provider {
  if (isOneOf(PROVIDERS, env.provider)) return env.provider;
  if (!env.openaiBaseUrl || env.openaiBaseUrl.includes('api.openai.com')) return 'openai';
  if (env.openaiBaseUrl.includes(':11434')) return 'ollama';
  return 'custom';
}

export type EnvSettings = Pick<
  Config,
  | 'openaiApiKey'
  | 'openaiBaseUrl'
  | 'provider'
  | 'chatModel'
  | 'transcribeModel'
  | 'ttsModel'
  | 'ttsVoice'
  | 'language'
  | 'public'
>;

export class SettingsStore {
  private saved: Saved = {};
  private readonly envProvider: Provider;

  constructor(
    private readonly env: EnvSettings,
    private readonly file?: string,
  ) {
    this.envProvider = guessProvider(env);
    if (file && !env.public) {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8'));
        if (data && typeof data === 'object') this.saved = data;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
    }
  }

  get editable(): boolean {
    return !this.env.public;
  }

  current(): Settings {
    const s = this.saved;
    const provider = isOneOf(PROVIDERS, s.provider) ? s.provider : this.envProvider;
    const fromEnv = provider === this.envProvider;
    return {
      provider,
      apiKey: s.apiKey ?? this.env.openaiApiKey,
      baseUrl: (s.baseUrl || (fromEnv ? this.env.openaiBaseUrl : '') || DEFAULT_BASE_URL[provider]).replace(/\/+$/, ''),
      chatModel: pickModel(provider, s.chatModel || (fromEnv ? this.env.chatModel : '')),
      transcribeModel: this.env.transcribeModel,
      ttsModel: this.env.ttsModel,
      ttsVoice: isOneOf(OPENAI_VOICES, s.ttsVoice) ? s.ttsVoice : this.env.ttsVoice,
      language: this.env.language,
      personality: isOneOf(PERSONALITIES, s.personality) ? s.personality : 'warm',
      customInstructions: s.customInstructions ?? '',
    };
  }

  publicView(): PublicSettings {
    const s = this.current();
    return {
      provider: s.provider,
      baseUrl: s.baseUrl,
      chatModel: s.chatModel,
      ttsVoice: s.ttsVoice,
      personality: s.personality,
      customInstructions: s.customInstructions,
      hasKey: Boolean(s.apiKey),
      editable: this.editable,
    };
  }

  capabilities(): Capabilities {
    const s = this.current();
    let missing: string | null = null;
    if (s.provider === 'openai' && !s.apiKey)
      missing = 'Add your OpenAI API key in Settings, or run Novaa free in your browser or with Ollama.';
    else if (s.provider === 'custom' && !s.baseUrl) missing = 'Set the server address of your AI provider in Settings.';
    else if (!s.chatModel) missing = 'Choose a chat model in Settings.';
    const inBrowser = s.provider === 'browser';
    return {
      chat: !missing,
      inBrowser,
      audio: s.provider !== 'ollama' && !inBrowser && Boolean(s.apiKey),
      missing,
    };
  }

  /** Applies changes from the Settings tab. Throws SettingsError when a value is invalid. */
  update(patch: SettingsPatch): void {
    if (!this.editable) throw new SettingsError('Settings are locked on this server.');
    const next: Saved = { ...this.saved };
    const text = (v: unknown, name: string, max = 500) => {
      if (typeof v !== 'string') throw new SettingsError(`${name} must be text.`);
      if (v.length > max) throw new SettingsError(`${name} is too long.`);
      return v.trim();
    };

    if (patch.provider !== undefined) {
      if (!isOneOf(PROVIDERS, patch.provider))
        throw new SettingsError(`Provider must be one of: ${PROVIDERS.join(', ')}.`);
      if (patch.provider !== this.current().provider) {
        // A new provider starts from its own address and model, unless given in the same change
        delete next.baseUrl;
        delete next.chatModel;
      }
      next.provider = patch.provider;
    }
    if (patch.apiKey !== undefined) {
      const key = text(patch.apiKey, 'API key');
      if (key) next.apiKey = key;
      else delete next.apiKey;
    }
    if (patch.baseUrl !== undefined) {
      const url = text(patch.baseUrl, 'Server address');
      if (url) {
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          throw new SettingsError('Server address must be a full URL, like http://localhost:11434/v1.');
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new SettingsError('Server address must start with http:// or https://.');
        }
        next.baseUrl = url;
      } else delete next.baseUrl;
    }
    if (patch.chatModel !== undefined) {
      const model = text(patch.chatModel, 'Model', 200);
      const provider = next.provider ?? this.current().provider;
      if (model && provider === 'browser' && !isOneOf(BROWSER_MODELS, model)) {
        throw new SettingsError(`In-browser model must be one of: ${BROWSER_MODELS.join(', ')}.`);
      }
      if (model) next.chatModel = model;
      else delete next.chatModel;
    }
    if (patch.ttsVoice !== undefined) {
      if (!isOneOf(OPENAI_VOICES, patch.ttsVoice)) throw new SettingsError('Unknown voice.');
      next.ttsVoice = patch.ttsVoice;
    }
    if (patch.personality !== undefined) {
      if (!isOneOf(PERSONALITIES, patch.personality)) throw new SettingsError('Unknown personality.');
      next.personality = patch.personality;
    }
    if (patch.customInstructions !== undefined) {
      next.customInstructions = text(patch.customInstructions, 'Custom instructions', 2000);
    }

    this.saved = next;
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    // May hold an API key: readable by this user only (where the OS supports it)
    writeFileSync(tmp, JSON.stringify(this.saved, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
