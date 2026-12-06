import { useCallback, useEffect, useState } from 'react';

export interface ServerStatus {
  /** False until the first answer from the server. */
  reachable: boolean | null;
  /** Connected to an AI model. */
  chat: boolean;
  /** Server-side speech (OpenAI) is available. */
  audio: boolean;
  /** Why chat isn't ready. */
  missing: string | null;
  memory: boolean;
  /** The model this browser should run, when the AI runs in the browser. */
  browserModel: string | null;
  /** Settings can be changed (false on a public site). */
  editable: boolean;
}

const UNKNOWN: ServerStatus = {
  reachable: null,
  chat: false,
  audio: false,
  missing: null,
  memory: false,
  browserModel: null,
  editable: false,
};

export function useServerStatus(): [ServerStatus, () => void] {
  const [status, setStatus] = useState<ServerStatus>(UNKNOWN);

  const refresh = useCallback(() => {
    fetch('/api/health')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((h) =>
        setStatus({
          reachable: true,
          chat: Boolean(h.chat),
          audio: Boolean(h.audio),
          missing: h.missing ?? null,
          memory: Boolean(h.memory),
          browserModel: typeof h.browserModel === 'string' ? h.browserModel : null,
          editable: Boolean(h.editable),
        }),
      )
      .catch(() => setStatus({ ...UNKNOWN, reachable: false }));
  }, []);

  useEffect(refresh, [refresh]);
  return [status, refresh];
}
