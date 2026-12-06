import 'dotenv/config';
import { fileURLToPath } from 'node:url';

function flag(value: string | undefined, fallback = false): boolean {
  if (value === undefined || value === '') return fallback;
  return value === '1' || value.toLowerCase() === 'true';
}

const dataFile = (name: string) => fileURLToPath(new URL(`../data/${name}`, import.meta.url));

/**
 * Startup configuration from server/.env. Provider, model, voice and personality
 * are only defaults here: the Settings tab can change them while Novaa runs (see settings.ts).
 */
export const config = {
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  /** Any OpenAI-compatible API (Azure, a local model server, …). */
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || '').replace(/\/+$/, ''),
  /** "openai", "ollama" or "custom". Guessed from the key and base URL when not set. */
  provider: process.env.NOVA_PROVIDER || '',
  port: Number(process.env.PORT) || 3001,
  /**
   * Network interface to listen on. Only this computer can reach Novaa by default.
   * Set to 0.0.0.0 to open it to your network: anyone who can reach it can then use your key.
   */
  host: process.env.NOVA_HOST || '127.0.0.1',
  /** Extra web origins allowed to call the API from a browser (comma-separated). */
  corsOrigins: (process.env.NOVA_CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  chatModel: process.env.NOVA_CHAT_MODEL || '',
  transcribeModel: process.env.NOVA_TRANSCRIBE_MODEL || 'whisper-1',
  ttsModel: process.env.NOVA_TTS_MODEL || 'tts-1',
  ttsVoice: process.env.NOVA_TTS_VOICE || 'nova',
  /** ISO-639-1 code (e.g. "en"). Empty = let the model auto-detect. */
  language: process.env.NOVA_LANGUAGE || '',
  memoryTtlMinutes: Number(process.env.NOVA_MEMORY_TTL_MINUTES) || 30,
  /**
   * For a site open to the public: no long-term memory (it would be shared by every
   * visitor) and no Settings tab (strangers could change your model or key).
   */
  public: flag(process.env.NOVA_PUBLIC),
  /** Remember facts about the person across conversations and restarts. */
  longTermMemory: flag(process.env.NOVA_LONG_TERM_MEMORY, true),
  /** Where long-term memories are stored (default: server/data/memories.json). */
  memoryFile: process.env.NOVA_MEMORY_FILE || dataFile('memories.json'),
  /** Where changes made in the Settings tab are saved. */
  settingsFile: process.env.NOVA_SETTINGS_FILE || dataFile('settings.json'),
  /** Let the model use tools (weather, timers, memory). Turn off for providers without function calling. */
  tools: flag(process.env.NOVA_TOOLS, true),
  /** Logs transcripts and replies. Off by default so conversations stay out of logs. */
  debug: flag(process.env.NOVA_DEBUG),
};

export type Config = typeof config;
