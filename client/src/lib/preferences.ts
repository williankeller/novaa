// Per-device choices, kept in this browser: how Novaa listens and speaks here.

import { DEFAULT_DEVICE_VOICE, DEFAULT_LISTEN_MODEL, type ListenModel } from './deviceModels';

export type Engine = 'auto' | 'server' | 'browser' | 'device';
/** The engine that actually runs, once "auto" is decided. */
export type ResolvedEngine = Exclude<Engine, 'auto'>;

export interface Preferences {
  /** Speech-to-text: OpenAI Whisper on the server, the browser's recognizer, or a model on this device. */
  listenWith: Engine;
  /** Text-to-speech: OpenAI voices on the server, the browser's voices, or Kokoro on this device. */
  speakWith: Engine;
  /** Browser voice name ('' = the browser's default for your language). */
  browserVoice: string;
  /** Which on-device speech-to-text model to use. */
  deviceListenModel: ListenModel;
  /** Kokoro voice, when this device speaks. */
  deviceVoice: string;
  /** Talking while Novaa speaks interrupts it. */
  interrupt: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  listenWith: 'auto',
  speakWith: 'auto',
  browserVoice: '',
  deviceListenModel: DEFAULT_LISTEN_MODEL,
  deviceVoice: DEFAULT_DEVICE_VOICE,
  interrupt: true,
};

const KEY = 'novaa-prefs';

export function loadPreferences(): Preferences {
  try {
    return { ...DEFAULT_PREFERENCES, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(prefs: Preferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // storage blocked: preferences last until the page closes
  }
}

/**
 * Which engine actually runs. "auto" uses the server when it can do speech
 * (an OpenAI key is set) and the browser otherwise; on-device speech is only
 * used when chosen, since it needs a download first.
 */
export function resolveEngine(choice: Engine, serverAudio: boolean): ResolvedEngine {
  if (choice === 'browser' || choice === 'device') return choice;
  return serverAudio ? 'server' : 'browser';
}
