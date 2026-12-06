// Per-device choices, kept in this browser: how Novaa listens and speaks here.

export type Engine = 'auto' | 'server' | 'browser';

export interface Preferences {
  /** Speech-to-text: OpenAI Whisper on the server, or the browser's recognizer. */
  listenWith: Engine;
  /** Text-to-speech: OpenAI voices on the server, or the browser's voices. */
  speakWith: Engine;
  /** Browser voice name ('' = the browser's default for your language). */
  browserVoice: string;
  /** Talking while Novaa speaks interrupts it. */
  interrupt: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  listenWith: 'auto',
  speakWith: 'auto',
  browserVoice: '',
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
 * (an OpenAI key is set) and the browser otherwise.
 */
export function resolveEngine(choice: Engine, serverAudio: boolean): 'server' | 'browser' {
  if (choice === 'browser') return 'browser';
  return serverAudio ? 'server' : 'browser';
}
