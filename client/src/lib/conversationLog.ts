// Everything said in this tab, by voice or by text, as shown in the chat panel.

export interface LogEntry {
  id: string;
  /** "event" is a small note in the flow, like "Remembered: …" or "Timer set". */
  role: 'user' | 'assistant' | 'event';
  text: string;
  via: 'voice' | 'text';
}

export type LogAction =
  | { type: 'add'; entry: LogEntry }
  | { type: 'update'; id: string; text: string }
  | { type: 'remove'; id: string }
  | { type: 'clear' };

export const MAX_ENTRIES = 200;

export function logReducer(log: LogEntry[], action: LogAction): LogEntry[] {
  switch (action.type) {
    case 'add':
      return [...log, action.entry].slice(-MAX_ENTRIES);
    case 'update':
      return log.map((e) => (e.id === action.id ? { ...e, text: action.text } : e));
    case 'remove':
      return log.filter((e) => e.id !== action.id);
    case 'clear':
      return [];
  }
}

const STORAGE_KEY = 'novaa-log';

export function loadLog(): LogEntry[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function saveLog(log: LogEntry[]): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(log));
  } catch {
    // storage full or blocked: the log just won't survive a refresh
  }
}

/** "5 minutes", "1 hour 30 minutes", "45 seconds" */
export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const part = (n: number, unit: string) => (n ? `${n} ${unit}${n === 1 ? '' : 's'}` : '');
  return [part(h, 'hour'), part(m, 'minute'), h ? '' : part(s, 'second')].filter(Boolean).join(' ') || '0 seconds';
}

/** "4:05", "1:02:09" */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}
