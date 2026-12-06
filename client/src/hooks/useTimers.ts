import { useCallback, useEffect, useRef, useState } from 'react';
import { playChime } from '../lib/chime';

export interface Timer {
  id: string;
  label: string;
  seconds: number;
  endsAt: number;
}

export interface Timers {
  active: Timer[];
  /** Timers that have gone off and haven't been dismissed. */
  rung: Timer[];
  /** The current time, refreshed every second while a timer runs. */
  now: number;
  add: (seconds: number, label: string) => void;
  cancel: (id: string) => void;
  dismiss: (id: string) => void;
}

/** Countdown timers set by voice or chat ("set a 5 minute timer for the pasta"). */
export function useTimers(): Timers {
  const [active, setActive] = useState<Timer[]>([]);
  const [rung, setRung] = useState<Timer[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const handles = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const add = useCallback((seconds: number, label: string) => {
    const timer: Timer = { id: crypto.randomUUID(), label, seconds, endsAt: Date.now() + seconds * 1000 };
    setActive((t) => [...t, timer]);
    handles.current.set(
      timer.id,
      setTimeout(() => {
        handles.current.delete(timer.id);
        setActive((t) => t.filter((x) => x.id !== timer.id));
        setRung((r) => [...r, timer]);
        playChime();
      }, seconds * 1000),
    );
  }, []);

  const cancel = useCallback((id: string) => {
    clearTimeout(handles.current.get(id));
    handles.current.delete(id);
    setActive((t) => t.filter((x) => x.id !== id));
  }, []);

  const dismiss = useCallback((id: string) => setRung((r) => r.filter((x) => x.id !== id)), []);

  // Tick once a second, only while something is counting down
  useEffect(() => {
    if (!active.length) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [active.length]);

  useEffect(() => {
    const all = handles.current;
    return () => all.forEach(clearTimeout);
  }, []);

  return { active, rung, now, add, cancel, dismiss };
}
