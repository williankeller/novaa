import { useCallback, useEffect, useState } from 'react';
import { errorFrom } from '../lib/api';

export interface Memory {
  id: string;
  text: string;
  createdAt: string;
}

export interface Memories {
  enabled: boolean;
  list: Memory[];
  loading: boolean;
  error: string | null;
  remove: (id: string) => Promise<void>;
  clear: () => Promise<void>;
}

/** What Novaa remembers long-term. Reloads when `version` changes (e.g. after it saves something). */
export function useMemories(version: number): Memories {
  const [state, setState] = useState({
    enabled: true,
    list: [] as Memory[],
    loading: false,
    error: null as string | null,
  });

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await fetch('/api/memories');
      if (!res.ok) throw await errorFrom(res);
      const { enabled, memories } = await res.json();
      setState({ enabled, list: memories, loading: false, error: null });
    } catch (err) {
      setState((s) => ({ ...s, loading: false, error: err instanceof Error ? err.message : String(err) }));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [version, load]);

  const remove = useCallback(
    async (id: string) => {
      setState((s) => ({ ...s, list: s.list.filter((m) => m.id !== id) }));
      await fetch(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await load();
    },
    [load],
  );

  const clear = useCallback(async () => {
    setState((s) => ({ ...s, list: [] }));
    await fetch('/api/memories', { method: 'DELETE' });
    await load();
  }, [load]);

  return { ...state, remove, clear };
}
