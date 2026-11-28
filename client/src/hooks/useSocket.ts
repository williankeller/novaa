import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { NovaStateName } from '../engine/states';

/**
 * Listens for orb states pushed by external tools (POST /api/state).
 * This browser's own conversation state never goes through the server.
 */
export function useSocket() {
  const [externalState, setExternalState] = useState<NovaStateName>('idle');
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const socket = io({ transports: ['websocket', 'polling'] });
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('state', (s: NovaStateName) => setExternalState(s));
    return () => {
      socket.disconnect();
    };
  }, []);

  return { externalState, connected };
}
