import { useCallback, useEffect, useRef, useState } from 'react';
import { friendlyError } from '../lib/api';
import { streamChat, type ClientAction } from '../lib/chat';
import type { ConversationLog } from './useConversationLog';

export type TextChatPhase = 'idle' | 'thinking' | 'speaking';

export interface TextChat {
  send: (text: string) => void;
  cancel: () => void;
  phase: TextChatPhase;
  busy: boolean;
  error: string | null;
}

/** Typed conversation: the reply streams into the log as it's written. */
export function useTextChat(
  log: ConversationLog,
  onAction: (action: ClientAction) => void,
  /** The model runs in this browser. */
  inBrowser: boolean,
): TextChat {
  const [phase, setPhase] = useState<TextChatPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Latest log/onAction without re-creating send() on every render
  const deps = useRef({ log, onAction, inBrowser });
  useEffect(() => {
    deps.current = { log, onAction, inBrowser };
  });

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase('idle');
  }, []);

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message) return;
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    setError(null);
    setPhase('thinking');

    const { log } = deps.current;
    log.add('user', message, 'text');
    let replyId: string | null = null;
    let reply = '';
    try {
      for await (const line of streamChat(message, 'text', abort.signal, deps.current.inBrowser)) {
        if (line.action) deps.current.onAction(line.action);
        if (line.delta) {
          reply += line.delta;
          if (!replyId) {
            replyId = log.add('assistant', reply, 'text');
            setPhase('speaking');
          } else {
            log.update(replyId, reply);
          }
        }
      }
      if (replyId) log.update(replyId, reply.trim());
    } catch (err) {
      if (!abort.signal.aborted) setError(friendlyError(err));
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
        setPhase('idle');
      }
    }
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  return { send, cancel, phase, busy: phase !== 'idle', error };
}
