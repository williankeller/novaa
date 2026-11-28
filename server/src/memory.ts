import type { ChatMessage } from './openai.js';

interface Session {
  messages: ChatMessage[];
  lastSeen: number;
}

export interface ConversationStoreOptions {
  /** Rolling window size, in messages (user + assistant each count as one). */
  maxMessages: number;
  /** Conversations idle longer than this are forgotten. */
  ttlMs: number;
  now?: () => number;
}

/** In-memory conversation history per session. Nothing is persisted. */
export class ConversationStore {
  private sessions = new Map<string, Session>();
  private now: () => number;

  constructor(private readonly opts: ConversationStoreOptions) {
    this.now = opts.now ?? Date.now;
  }

  get(sessionId: string): ChatMessage[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    if (this.isExpired(session)) {
      this.sessions.delete(sessionId);
      return [];
    }
    return [...session.messages];
  }

  append(sessionId: string, ...messages: ChatMessage[]): void {
    const session = this.sessions.get(sessionId);
    const kept = session && !this.isExpired(session) ? session.messages : [];
    const next = [...kept, ...messages].slice(-this.opts.maxMessages);
    this.sessions.set(sessionId, { messages: next, lastSeen: this.now() });
  }

  /** Drops expired sessions. Returns how many were removed. */
  sweep(): number {
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (this.isExpired(session)) {
        this.sessions.delete(id);
        removed++;
      }
    }
    return removed;
  }

  get size(): number {
    return this.sessions.size;
  }

  private isExpired(session: Session): boolean {
    return this.now() - session.lastSeen > this.opts.ttlMs;
  }
}
