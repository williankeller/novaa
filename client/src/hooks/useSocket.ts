import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import type { NovaStateName } from '../engine/states';

export interface AudioData {
  amplitude: number;
  frequency: number;
}

export function useSocket() {
  const socketRef = useRef<Socket | null>(null);
  const [state, setState] = useState<NovaStateName>('idle');
  const [audioData, setAudioData] = useState<AudioData | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const socket = io({ transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('state', (s: NovaStateName) => setState(s));
    socket.on('audio', (data: AudioData) => setAudioData(data));

    return () => {
      socket.disconnect();
    };
  }, []);

  const emitState = useCallback((newState: NovaStateName) => {
    socketRef.current?.emit('setState', newState);
  }, []);

  return { state, audioData, connected, emitState };
}
