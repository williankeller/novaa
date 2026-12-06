import { useCallback, useEffect, useState } from 'react';
import { errorFrom } from '../lib/api';

export type Provider = 'openai' | 'ollama' | 'custom' | 'browser';

export interface ServerSettings {
  provider: Provider;
  baseUrl: string;
  chatModel: string;
  ttsVoice: string;
  personality: string;
  customInstructions: string;
  hasKey: boolean;
  editable: boolean;
}

export interface SettingsView {
  settings: ServerSettings;
  capabilities: { chat: boolean; inBrowser: boolean; audio: boolean; missing: string | null };
  options: { providers: Provider[]; personalities: string[]; voices: string[]; browserModels: string[] };
}

export type SettingsPatch = Partial<Omit<ServerSettings, 'hasKey' | 'editable'>> & { apiKey?: string };

/** The server's settings (provider, model, voice, personality), read and saved through the API. */
export function useServerSettings(onSaved: () => void) {
  const [view, setView] = useState<SettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/settings')
      .then(async (r) => {
        if (!r.ok) throw await errorFrom(r);
        setView(await r.json());
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const save = useCallback(
    async (patch: SettingsPatch) => {
      setSaving(true);
      setError(null);
      try {
        const r = await fetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!r.ok) throw await errorFrom(r);
        setView(await r.json());
        onSaved();
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [onSaved],
  );

  return { view, error, saving, save };
}

/** Models the provider offers, for suggestions in the model field. */
export function useModels(key: string) {
  const [models, setModels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/models')
      .then(async (r) => {
        if (!r.ok) throw await errorFrom(r);
        return r.json();
      })
      .then(({ models }) => {
        if (cancelled) return;
        setModels(models);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setModels([]);
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return { models, error };
}
