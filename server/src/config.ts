import 'dotenv/config';
import { fileURLToPath } from 'node:url';

function flag(value: string | undefined, fallback = false): boolean {
  if (value === undefined || value === '') return fallback;
  return value === '1' || value.toLowerCase() === 'true';
}

export const config = {
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  /** Any OpenAI-compatible API (Azure, a local model server, …). */
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  port: Number(process.env.PORT) || 3001,
  chatModel: process.env.NOVA_CHAT_MODEL || 'gpt-4o-mini',
  transcribeModel: process.env.NOVA_TRANSCRIBE_MODEL || 'whisper-1',
  ttsModel: process.env.NOVA_TTS_MODEL || 'tts-1',
  ttsVoice: process.env.NOVA_TTS_VOICE || 'nova',
  /** ISO-639-1 code (e.g. "en"). Empty = let the model auto-detect. */
  language: process.env.NOVA_LANGUAGE || '',
  memoryTtlMinutes: Number(process.env.NOVA_MEMORY_TTL_MINUTES) || 30,
  /** Remember facts about the person across conversations and restarts. */
  longTermMemory: flag(process.env.NOVA_LONG_TERM_MEMORY, true),
  /** Where long-term memories are stored (default: server/data/memories.json). */
  memoryFile: process.env.NOVA_MEMORY_FILE || fileURLToPath(new URL('../data/memories.json', import.meta.url)),
  /** Let the model use tools (weather, timers, memory). Turn off for providers without function calling. */
  tools: flag(process.env.NOVA_TOOLS, true),
  /** Logs transcripts and replies. Off by default so conversations stay out of logs. */
  debug: flag(process.env.NOVA_DEBUG),
};

export type Config = typeof config;
