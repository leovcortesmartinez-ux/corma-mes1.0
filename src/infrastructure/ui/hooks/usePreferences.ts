import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_PREFERENCES,
  applyPreferences,
  applyPreferencesAnimated,
  loadPreferences,
  savePreferences,
  watchSystemTheme,
  type UiPreferences
} from '../preferences';

/** Ajustes de la persona que inició sesión en este equipo */
export const usePreferences = (userId: string) => {
  const [prefs, setPrefs] = useState<UiPreferences>(() => loadPreferences(userId));

  // Al entrar (o cambiar de persona) se aplican sus ajustes guardados
  useEffect(() => {
    const own = loadPreferences(userId);
    setPrefs(own);
    applyPreferences(own);
    savePreferences(userId, own);
  }, [userId]);

  // "Como el dispositivo": seguir al teléfono/computadora si cambia de claro a oscuro
  useEffect(() => {
    if (prefs.theme !== 'system') return;
    return watchSystemTheme(() => applyPreferences(prefs));
  }, [prefs]);

  const update = useCallback(
    (patch: Partial<UiPreferences>, origin?: { x: number; y: number } | null) => {
      const next = { ...prefs, ...patch };
      setPrefs(next);
      savePreferences(userId, next);
      applyPreferencesAnimated(next, origin);
    },
    [prefs, userId]
  );

  const reset = useCallback(
    (origin?: { x: number; y: number } | null) => {
      const next = { ...DEFAULT_PREFERENCES };
      setPrefs(next);
      savePreferences(userId, next);
      applyPreferencesAnimated(next, origin);
    },
    [userId]
  );

  return { prefs, update, reset };
};
