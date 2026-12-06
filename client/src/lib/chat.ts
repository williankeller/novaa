import { ApiError, postJson, readNdjson } from './api';
import { getSessionId, timezone } from './session';
import { fitContext, generate, type LocalMessage } from './localModel';
import { SentenceSplitter } from './sentences';

/** Something a tool asked the browser to do (see server/src/tools.ts). */
export type ClientAction =
  { type: 'timer'; seconds: number; label: string } | { type: 'memory'; change: 'saved' | 'forgotten'; text: string };

export interface ChatLine {
  /** Voice mode: a whole sentence, ready to speak. */
  sentence?: string;
  /** Text mode: raw text as the model writes it. */
  delta?: string;
  action?: ClientAction;
  done?: boolean;
  error?: string;
}

export type ChatMode = 'voice' | 'text';

/**
 * Sends a message to Novaa and yields the streamed reply, line by line. With
 * `inBrowser`, the model in this browser writes the reply instead of the server.
 */
export async function* streamChat(
  text: string,
  mode: ChatMode,
  signal: AbortSignal,
  inBrowser = false,
): AsyncGenerator<ChatLine> {
  if (inBrowser) {
    yield* streamInBrowser(text, mode, signal);
    return;
  }
  const res = await postJson('/api/chat', { text, mode, sessionId: getSessionId(), timezone: timezone() }, signal);
  for await (const line of readNdjson<ChatLine>(res.body!)) {
    if (line.error) throw new ApiError(line.error);
    yield line;
  }
}

/** Novaa's opening line when you start talking. */
export async function greet(signal: AbortSignal, inBrowser = false): Promise<string> {
  if (!inBrowser) {
    const res = await postJson('/api/greet', { sessionId: getSessionId(), timezone: timezone() }, signal);
    return (await res.json()).greeting ?? '';
  }
  const { messages, maxTokens } = await browserMessages({ greet: true, mode: 'voice' }, signal);
  let greeting = '';
  for await (const text of generate(messages, maxTokens, signal)) greeting += text;
  return greeting.trim();
}

/** The server builds the prompt (personality, memories, time, history), so both models behave alike. */
async function browserMessages(
  body: { text?: string; greet?: boolean; mode: ChatMode },
  signal: AbortSignal,
): Promise<{ messages: LocalMessage[]; maxTokens: number }> {
  const res = await postJson(
    '/api/browser-chat/messages',
    { ...body, sessionId: getSessionId(), timezone: timezone() },
    signal,
  );
  const { messages, maxTokens } = await res.json();
  return { messages: fitContext(messages, maxTokens), maxTokens };
}

async function* streamInBrowser(text: string, mode: ChatMode, signal: AbortSignal): AsyncGenerator<ChatLine> {
  const { messages, maxTokens } = await browserMessages({ text, mode }, signal);
  const splitter = new SentenceSplitter();
  let reply = '';
  try {
    for await (const delta of generate(messages, maxTokens, signal)) {
      reply += delta;
      if (mode === 'text') yield { delta };
      else for (const sentence of splitter.push(delta)) yield { sentence };
    }
    if (mode === 'voice') for (const sentence of splitter.flush()) yield { sentence };
    yield { done: true };
  } finally {
    // Remember the exchange for the next turn, even if Novaa was cut off mid-reply
    if (reply.trim()) {
      postJson('/api/browser-chat/reply', { text, reply, sessionId: getSessionId() }).catch(() => {});
    }
  }
}
