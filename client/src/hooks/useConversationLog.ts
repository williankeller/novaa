import { useCallback, useEffect, useMemo, useReducer } from 'react';
import { loadLog, logReducer, saveLog, type LogEntry } from '../lib/conversationLog';

export interface ConversationLog {
  entries: LogEntry[];
  /** Adds an entry and returns its id. */
  add: (role: LogEntry['role'], text: string, via: LogEntry['via']) => string;
  update: (id: string, text: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export function useConversationLog(): ConversationLog {
  const [entries, dispatch] = useReducer(logReducer, undefined, loadLog);

  useEffect(() => saveLog(entries), [entries]);

  const add = useCallback((role: LogEntry['role'], text: string, via: LogEntry['via']) => {
    const id = crypto.randomUUID();
    dispatch({ type: 'add', entry: { id, role, text, via } });
    return id;
  }, []);
  const update = useCallback((id: string, text: string) => dispatch({ type: 'update', id, text }), []);
  const remove = useCallback((id: string) => dispatch({ type: 'remove', id }), []);
  const clear = useCallback(() => dispatch({ type: 'clear' }), []);

  return useMemo(() => ({ entries, add, update, remove, clear }), [entries, add, update, remove, clear]);
}
