/**
 * Ajustes de apariencia y accesibilidad.
 *
 * Se guardan en ESTE equipo (localStorage) y por persona: en una tableta de
 * planta cada operador conserva su tamaño de letra y su tema. La pantalla de
 * inicio de sesión usa los últimos ajustes aplicados en el equipo.
 *
 * Se aplican como atributos en <html> (data-theme, data-contrast,
 * data-motion, data-focus) y con el tamaño de letra base de la página; los
 * estilos de cada tema viven en index.css.
 */

export type ThemeChoice = 'light' | 'dark' | 'night' | 'system';
export type ResolvedTheme = 'light' | 'dark' | 'night';

export interface UiPreferences {
  theme: ThemeChoice;
  /** Multiplicador del tamaño de letra base (1 = normal) */
  fontScale: number;
  highContrast: boolean;
  reduceMotion: boolean;
  strongFocus: boolean;
}

export const DEFAULT_PREFERENCES: UiPreferences = {
  theme: 'light',
  fontScale: 1,
  highContrast: false,
  reduceMotion: false,
  strongFocus: false
};

export const FONT_SCALES = [
  { value: 0.9, label: 'Chica' },
  { value: 1, label: 'Normal' },
  { value: 1.125, label: 'Grande' },
  { value: 1.25, label: 'Muy grande' },
  { value: 1.4, label: 'Enorme' }
] as const;

const KEY_PREFIX = 'corma.prefs.';
const LAST_KEY = `${KEY_PREFIX}last`;

/** Color de la barra del navegador en el teléfono para cada tema */
const THEME_COLOR: Record<ResolvedTheme, string> = {
  light: '#faf6f3',
  dark: '#151210',
  night: '#0c1524'
};

const sanitize = (raw: unknown): UiPreferences => {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<UiPreferences>;
  const theme: ThemeChoice = p.theme === 'dark' || p.theme === 'night' || p.theme === 'system' ? p.theme : 'light';
  const scale = FONT_SCALES.some(s => s.value === p.fontScale) ? (p.fontScale as number) : 1;
  return {
    theme,
    fontScale: scale,
    highContrast: p.highContrast === true,
    reduceMotion: p.reduceMotion === true,
    strongFocus: p.strongFocus === true
  };
};

const read = (key: string): UiPreferences | null => {
  try {
    const value = localStorage.getItem(key);
    return value ? sanitize(JSON.parse(value)) : null;
  } catch {
    return null;
  }
};

/** Ajustes de una persona en este equipo (o los últimos usados si no hay) */
export const loadPreferences = (userId?: string | null): UiPreferences =>
  (userId ? read(KEY_PREFIX + userId) : null) ?? read(LAST_KEY) ?? { ...DEFAULT_PREFERENCES };

export const savePreferences = (userId: string | null, prefs: UiPreferences) => {
  try {
    const json = JSON.stringify(prefs);
    if (userId) localStorage.setItem(KEY_PREFIX + userId, json);
    localStorage.setItem(LAST_KEY, json);
  } catch {
    /* almacenamiento bloqueado: los ajustes duran solo esta visita */
  }
};

const systemDark = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;

export const systemReducesMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const resolveTheme = (choice: ThemeChoice): ResolvedTheme =>
  choice === 'system' ? (systemDark() ? 'dark' : 'light') : choice;

/** Escribe los ajustes en <html>; no anima nada */
export const applyPreferences = (prefs: UiPreferences) => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const theme = resolveTheme(prefs.theme);
  root.dataset.theme = theme;
  root.dataset.contrast = prefs.highContrast ? 'more' : 'normal';
  root.dataset.motion = prefs.reduceMotion ? 'reduce' : 'normal';
  root.dataset.focus = prefs.strongFocus ? 'strong' : 'normal';
  root.style.fontSize = prefs.fontScale === 1 ? '' : `${prefs.fontScale * 100}%`;
  root.style.colorScheme = theme === 'light' ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
};

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { ready: Promise<void> };
};

/**
 * Aplica los ajustes. Si cambia el tema, la página nueva se descubre en un
 * círculo que crece desde el botón tocado (origin awareness).
 */
export const applyPreferencesAnimated = (prefs: UiPreferences, origin?: { x: number; y: number } | null) => {
  const doc = document as ViewTransitionDocument;
  const themeChanges = resolveTheme(prefs.theme) !== document.documentElement.dataset.theme;
  const reduce = prefs.reduceMotion || systemReducesMotion();
  if (!themeChanges || reduce || !doc.startViewTransition) {
    applyPreferences(prefs);
    return;
  }
  const x = origin?.x ?? window.innerWidth / 2;
  const y = origin?.y ?? window.innerHeight / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  document.documentElement.dataset.themeSwitching = '';
  const transition = doc.startViewTransition(() => applyPreferences(prefs));
  transition.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    })
    .catch(() => {})
    .finally(() => {
      window.setTimeout(() => delete document.documentElement.dataset.themeSwitching, 600);
    });
};

/** Si el tema sigue al dispositivo, avisa cuando el dispositivo cambia */
export const watchSystemTheme = (onChange: () => void) => {
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (!media) return () => {};
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};
