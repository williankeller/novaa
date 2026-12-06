import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Memory {
  id: string;
  text: string;
  createdAt: string;
}

export interface MemoryBank {
  list(): Memory[];
  /** Saves a fact. Returns the existing one if the same fact is already known. */
  add(text: string): Memory;
  remove(id: string): boolean;
  /** Forgets every memory mentioning `query`. Returns what was forgotten. */
  forget(query: string): Memory[];
  clear(): void;
}

const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Long-term memory: short facts Novaa keeps about the person across conversations
 * and server restarts. With no `file` it lives in memory only (used by tests).
 */
export function createMemoryBank({ file, limit = 200 }: { file?: string; limit?: number } = {}): MemoryBank {
  let memories: Memory[] = [];

  if (file) {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(data?.memories)) {
        memories = data.memories.filter((m: Memory) => typeof m?.id === 'string' && typeof m?.text === 'string');
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  const save = () => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    // Write then rename, so a crash mid-write never leaves a half-written file
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ memories }, null, 2));
    renameSync(tmp, file);
  };

  return {
    list: () => [...memories],

    add(text) {
      const clean = text.trim().slice(0, 500);
      if (!clean) throw new Error('A memory needs some text');
      const existing = memories.find((m) => normalize(m.text) === normalize(clean));
      if (existing) return existing;
      const memory: Memory = { id: randomUUID(), text: clean, createdAt: new Date().toISOString() };
      memories = [...memories, memory].slice(-limit);
      save();
      return memory;
    },

    remove(id) {
      const before = memories.length;
      memories = memories.filter((m) => m.id !== id);
      if (memories.length === before) return false;
      save();
      return true;
    },

    forget(query) {
      const q = normalize(query);
      if (!q) return [];
      const forgotten = memories.filter((m) => normalize(m.text).includes(q));
      if (forgotten.length) {
        memories = memories.filter((m) => !forgotten.includes(m));
        save();
      }
      return forgotten;
    },

    clear() {
      memories = [];
      save();
    },
  };
}
