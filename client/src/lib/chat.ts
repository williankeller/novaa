import { ApiError, postJson, readNdjson } from './api';
import { getSessionId, timezone } from './session';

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

/** Sends a message to Novaa and yields the streamed reply, line by line. */
export async function* streamChat(text: string, mode: 'voice' | 'text', signal: AbortSignal): AsyncGenerator<ChatLine> {
  const res = await postJson('/api/chat', { text, mode, sessionId: getSessionId(), timezone: timezone() }, signal);
  for await (const line of readNdjson<ChatLine>(res.body!)) {
    if (line.error) throw new ApiError(line.error);
    yield line;
  }
}
