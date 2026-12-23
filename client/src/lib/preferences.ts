// Per-device choices, kept in this browser: how Novaa listens and speaks here.

import { DEFAULT_DEVICE_VOICE, DEFAULT_LISTEN_MODEL, type ListenModel } from './deviceModels';

export type Engine = 'auto' | 'server' | 'browser' | 'device';
/** The engine that actually runs, once "auto" is decided. */
export type ResolvedEngine = Exclude<Engine, 'auto'>;
/** Novaa's voice is always made in the browser: Kokoro on this device, or the browser's own voices. */
export type VoiceEngine = 'auto' | 'browser' | 'device';
export type ResolvedVoice = Exclude<VoiceEngine, 'auto'>;

export interface Preferences {
  /** Speech-to-text: OpenAI Whisper on the server, the browser's recognizer, or a model on this device. */
  listenWith: Engine;
  /** Text-to-speech: Kokoro on this device, or the browser's voices. */
  speakWith: VoiceEngine;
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
    const prefs: Preferences = { ...DEFAULT_PREFERENCES, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    // OpenAI's voices are gone (OpenAI retires its text-to-speech models on Jan 6, 2027)
    if (!isVoiceEngine(prefs.speakWith)) prefs.speakWith = 'auto';
    return prefs;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

const isVoiceEngine = (v: unknown): v is VoiceEngine => v === 'auto' || v === 'browser' || v === 'device';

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

/**
 * Which voice Novaa means to use. "auto" picks Kokoro on this device where it can run and the
 * person's language is English (Kokoro speaks only English), and the browser's voices otherwise.
 */
export function resolveVoice(choice: VoiceEngine, deviceCanRun: boolean, english: boolean): ResolvedVoice {
  if (choice !== 'auto') return choice;
  return deviceCanRun && english ? 'device' : 'browser';
}

/**
 * The voice that speaks right now. On "auto", the browser's voice fills in until Kokoro is
 * downloaded and loaded, so Novaa is never silent; a voice the person chose is used as chosen.
 */
export function voiceInUse(choice: VoiceEngine, wanted: ResolvedVoice, deviceReady: boolean): ResolvedVoice {
  return choice === 'auto' && wanted === 'device' && !deviceReady ? 'browser' : wanted;
}

/** Kokoro speaks English only. */
export const speaksEnglish = (locale: string): boolean => locale.toLowerCase().startsWith('en');
