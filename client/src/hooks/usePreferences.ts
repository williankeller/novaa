import { useCallback, useState } from 'react';
import { loadPreferences, savePreferences, type Preferences } from '../lib/preferences';

export function usePreferences(): [Preferences, (patch: Partial<Preferences>) => void] {
  const [prefs, setPrefs] = useState(loadPreferences);
  const update = useCallback((patch: Partial<Preferences>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      savePreferences(next);
      return next;
    });
  }, []);
  return [prefs, update];
}
