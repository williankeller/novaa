import type { Config } from './config.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class OpenAIError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(OpenAIError.extractMessage(status, body));
  }

  private static extractMessage(status: number, body: string): string {
    try {
      const message = JSON.parse(body)?.error?.message;
      if (typeof message === 'string' && message) return message;
    } catch {
      // not JSON — fall through
    }
    return `OpenAI request failed (${status})`;
  }
}

export interface OpenAIClient {
  chat(messages: ChatMessage[], maxTokens: number): Promise<string>;
  /** Yields text deltas as the model produces them. */
  chatStream(messages: ChatMessage[], maxTokens: number, signal?: AbortSignal): AsyncGenerator<string>;
  transcribe(audio: Buffer, fileName: string): Promise<string>;
  speech(text: string, signal?: AbortSignal): Promise<ArrayBuffer>;
}

type OpenAIConfig = Pick<
  Config,
  'openaiApiKey' | 'openaiBaseUrl' | 'chatModel' | 'transcribeModel' | 'ttsModel' | 'ttsVoice' | 'language'
>;

export function createOpenAIClient(cfg: OpenAIConfig, fetchImpl: typeof fetch = fetch): OpenAIClient {
  async function call(path: string, init: RequestInit): Promise<Response> {
    const res = await fetchImpl(`${cfg.openaiBaseUrl}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${cfg.openaiApiKey}`, ...init.headers },
    });
    if (!res.ok) throw new OpenAIError(res.status, await res.text());
    return res;
  }

  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  return {
    async chat(messages, maxTokens) {
      const res = await call('/chat/completions', json({ model: cfg.chatModel, messages, max_tokens: maxTokens }));
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    },

    async *chatStream(messages, maxTokens, signal) {
      const res = await call('/chat/completions', {
        ...json({ model: cfg.chatModel, messages, max_tokens: maxTokens, stream: true }),
        signal,
      });
      if (!res.body) return;

      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') return;
          const delta = JSON.parse(payload).choices?.[0]?.delta?.content;
          if (delta) yield delta;
        }
      }
    },

    async transcribe(audio, fileName) {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)]), fileName);
      form.append('model', cfg.transcribeModel);
      if (cfg.language) form.append('language', cfg.language);
      const res = await call('/audio/transcriptions', { method: 'POST', body: form });
      const data = await res.json();
      return data.text ?? '';
    },

    async speech(text, signal) {
      const res = await call('/audio/speech', {
        ...json({ model: cfg.ttsModel, voice: cfg.ttsVoice, input: text, response_format: 'mp3' }),
        signal,
      });
      return res.arrayBuffer();
    },
  };
}
