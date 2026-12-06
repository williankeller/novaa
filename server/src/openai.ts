export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON string, exactly as the model produced it. */
  arguments: string;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

/** A function the model may call, described with JSON Schema. */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type StreamEvent = { type: 'text'; text: string } | { type: 'tool_calls'; calls: ToolCall[] };

export interface ChatOptions {
  maxTokens: number;
  signal?: AbortSignal;
  tools?: ToolDefinition[];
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
    return `The AI request failed (${status})`;
  }
}

export interface OpenAIClient {
  chat(messages: ChatMessage[], maxTokens: number): Promise<string>;
  /** Yields text deltas as the model produces them, then any tool calls it wants made. */
  chatStream(messages: ChatMessage[], opts: ChatOptions): AsyncGenerator<StreamEvent>;
  transcribe(audio: Buffer, fileName: string): Promise<string>;
  speech(text: string, signal?: AbortSignal): Promise<ArrayBuffer>;
  /** Model IDs the provider offers (for the Settings tab). */
  listModels(): Promise<string[]>;
}

/** Where and how to call the API. Read on every request, so Settings changes apply right away. */
export interface ClientConfig {
  apiKey: string;
  baseUrl: string;
  chatModel: string;
  transcribeModel: string;
  ttsModel: string;
  ttsVoice: string;
  language: string;
}

/** Converts our message shape to the Chat Completions wire format. */
export function toWire(message: ChatMessage): Record<string, unknown> {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role === 'assistant' && message.toolCalls?.length) {
    return {
      role: 'assistant',
      content: message.content || null,
      tool_calls: message.toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.arguments },
      })),
    };
  }
  return { role: message.role, content: message.content };
}

/** Collects tool calls whose id, name and arguments arrive spread over many stream chunks. */
export class ToolCallCollector {
  private calls: ToolCall[] = [];

  push(deltas: unknown): void {
    if (!Array.isArray(deltas)) return;
    for (const d of deltas) {
      const index = typeof d?.index === 'number' ? d.index : this.calls.length;
      const call = (this.calls[index] ??= { id: '', name: '', arguments: '' });
      if (d.id) call.id = d.id;
      if (d.function?.name) call.name += d.function.name;
      if (d.function?.arguments) call.arguments += d.function.arguments;
    }
  }

  get result(): ToolCall[] {
    return this.calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  }
}

export function createOpenAIClient(
  getConfig: ClientConfig | (() => ClientConfig),
  fetchImpl: typeof fetch = fetch,
): OpenAIClient {
  const cfgOf = typeof getConfig === 'function' ? getConfig : () => getConfig;

  async function call(path: string, init: RequestInit): Promise<Response> {
    const { apiKey, baseUrl } = cfgOf();
    // Local servers like Ollama need no key
    const auth: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, { ...init, headers: { ...auth, ...init.headers } });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      throw new OpenAIError(
        0,
        JSON.stringify({ error: { message: `Can't reach the AI at ${baseUrl}. Is it running?` } }),
      );
    }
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
      const cfg = cfgOf();
      const res = await call(
        '/chat/completions',
        json({ model: cfg.chatModel, messages: messages.map(toWire), max_tokens: maxTokens }),
      );
      const data = await res.json();
      return data.choices?.[0]?.message?.content ?? '';
    },

    async *chatStream(messages, { maxTokens, signal, tools }) {
      const cfg = cfgOf();
      const body: Record<string, unknown> = {
        model: cfg.chatModel,
        messages: messages.map(toWire),
        max_tokens: maxTokens,
        stream: true,
      };
      if (tools?.length) {
        body.tools = tools.map((t) => ({ type: 'function', function: t }));
      }
      const res = await call('/chat/completions', { ...json(body), signal });
      if (!res.body) return;

      const collector = new ToolCallCollector();
      const decoder = new TextDecoder();
      let buffer = '';
      read: for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') break read;
          const delta = JSON.parse(payload).choices?.[0]?.delta;
          if (delta?.content) yield { type: 'text', text: delta.content };
          collector.push(delta?.tool_calls);
        }
      }
      const calls = collector.result;
      if (calls.length) yield { type: 'tool_calls', calls };
    },

    async transcribe(audio, fileName) {
      const cfg = cfgOf();
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)]), fileName);
      form.append('model', cfg.transcribeModel);
      if (cfg.language) form.append('language', cfg.language);
      const res = await call('/audio/transcriptions', { method: 'POST', body: form });
      const data = await res.json();
      return data.text ?? '';
    },

    async speech(text, signal) {
      const cfg = cfgOf();
      const res = await call('/audio/speech', {
        ...json({ model: cfg.ttsModel, voice: cfg.ttsVoice, input: text, response_format: 'mp3' }),
        signal,
      });
      return res.arrayBuffer();
    },

    async listModels() {
      const res = await call('/models', { method: 'GET' });
      const data = await res.json();
      const ids: unknown[] = Array.isArray(data?.data) ? data.data.map((m: { id?: unknown }) => m?.id) : [];
      return ids.filter((id): id is string => typeof id === 'string').sort();
    },
  };
}
