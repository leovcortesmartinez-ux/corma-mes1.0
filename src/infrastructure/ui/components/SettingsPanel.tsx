import { useState, type CSSProperties, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import {
  ALargeSmall,
  Check,
  Contrast,
  Eye,
  EyeOff,
  Focus,
  KeyRound,
  Keyboard,
  LogOut,
  PanelLeftClose,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UserRound
} from 'lucide-react';
import type { User } from '../../../domain/entities/User';
import { ModalCloseButton } from './ModalCloseButton';
import { SegmentedControl } from './SegmentedControl';
import { Toggle } from './Toggle';
import { FONT_SCALES, systemReducesMotion, type ThemeChoice, type UiPreferences } from '../preferences';
import { ACTION_SHORTCUTS, VIEW_SHORTCUTS, actionShortcutLabel, isMacPlatform, viewShortcutLabel, type ShortcutView } from '../shortcuts';
import {
  changeOwnPassword,
  getRememberPreference,
  passwordChangeErrorMessage,
  saveRememberPreference,
  setSessionPersistence
} from '../../auth/session';
import { useSubmitLock } from '../hooks/useSubmitLock';

export type SettingsSection = 'apariencia' | 'accesibilidad' | 'cuenta' | 'atajos';

interface SettingsPanelProps {
  user: User;
  initials: string;
  prefs: UiPreferences;
  onUpdate: (patch: Partial<UiPreferences>, origin?: { x: number; y: number } | null) => void;
  onReset: (origin?: { x: number; y: number } | null) => void;
  onClose: () => void;
  onLogout: () => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  /** Secciones que esta persona puede abrir (para la lista de atajos) */
  views: { id: ShortcutView; label: string }[];
}

type Origin = { x: number; y: number };
const centerOf = (e: MouseEvent<HTMLElement>): Origin => {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/** Colores de la miniatura de cada tema (no dependen del tema activo) */
const THEME_PREVIEW: Record<Exclude<ThemeChoice, 'system'>, { bg: string; side: string; card: string; line: string; text: string }> = {
  light: { bg: '#faf6f3', side: '#ffffff', card: '#ffffff', line: '#eee6e0', text: '#3f3732' },
  dark: { bg: '#151210', side: '#1f1a17', card: '#24201c', line: '#3a322c', text: '#e8e0da' },
  night: { bg: '#0c1524', side: '#132037', card: '#16253d', line: '#2a3c5a', text: '#dce7f5' }
};

const ThemeThumb = ({ theme }: { theme: Exclude<ThemeChoice, 'system'> }) => {
  const c = THEME_PREVIEW[theme];
  return (
    <svg viewBox="0 0 120 72" className="h-full w-full" aria-hidden="true">
      <rect width="120" height="72" fill={c.bg} />
      <rect width="30" height="72" fill={c.side} />
      <line x1="30" y1="0" x2="30" y2="72" stroke={c.line} />
      <rect x="6" y="9" width="18" height="5" rx="2.5" fill="#ee6a1f" />
      <rect x="6" y="20" width="14" height="4" rx="2" fill={c.text} opacity="0.35" />
      <rect x="6" y="29" width="16" height="4" rx="2" fill={c.text} opacity="0.35" />
      <rect x="38" y="9" width="44" height="6" rx="3" fill={c.text} opacity="0.8" />
      <rect x="38" y="22" width="34" height="40" rx="6" fill={c.card} stroke={c.line} />
      <rect x="78" y="22" width="34" height="40" rx="6" fill={c.card} stroke={c.line} />
      <rect x="44" y="30" width="16" height="8" rx="2" fill="#ee6a1f" />
      <rect x="44" y="44" width="22" height="3.5" rx="1.75" fill={c.text} opacity="0.4" />
      <rect x="84" y="30" width="20" height="8" rx="2" fill={c.text} opacity="0.75" />
      <rect x="84" y="44" width="18" height="3.5" rx="1.75" fill={c.text} opacity="0.4" />
    </svg>
  );
};

const THEMES: { value: ThemeChoice; label: string; hint: string }[] = [
  { value: 'light', label: 'Claro', hint: 'Cálido, para oficina y luz de día' },
  { value: 'dark', label: 'Oscuro', hint: 'Cansa menos la vista con poca luz' },
  { value: 'night', label: 'Alternativo', hint: 'Azul noche, para turnos nocturnos' },
  { value: 'system', label: 'Como el dispositivo', hint: 'Cambia solo con tu equipo' }
];

const SectionTitle = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <h3 className="mb-3 flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.08em] text-muted">
    <span aria-hidden="true">{icon}</span>
    {children}
  </h3>
);

const Group = ({ children }: { children: ReactNode }) => (
  <div className="ui-stagger flex flex-col divide-y divide-line rounded-2xl border border-line bg-white p-1">{children}</div>
);

const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-flex min-w-7 items-center justify-center rounded-md border border-line bg-soft px-1.5 py-0.5 font-sans text-xs font-extrabold text-ink">
    {children}
  </kbd>
);

/** Campo de contraseña con botón de mostrar/ocultar */
const PasswordField = ({
  id,
  label,
  value,
  onChange,
  autoComplete
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
}) => {
  const [visible, setVisible] = useState(false);
  return (
    <label htmlFor={id} className="flex flex-col gap-1.5">
      <span className="text-xs font-bold text-muted">{label}</span>
      <span className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={e => onChange(e.target.value)}
          autoComplete={autoComplete}
          className="ui-input w-full pr-12"
        />
        <button
          type="button"
          onClick={() => setVisible(v => !v)}
          aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          title={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-soft hover:text-ink"
        >
          {visible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
        </button>
      </span>
    </label>
  );
};

const ChangePasswordForm = () => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const { isSubmitting, runLocked } = useSubmitLock();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    if (!current) return setMessage({ type: 'error', text: 'Escribe tu contraseña actual.' });
    if (next.length < 6) return setMessage({ type: 'error', text: 'La contraseña nueva debe tener al menos 6 caracteres.' });
    if (next !== confirm) return setMessage({ type: 'error', text: 'La confirmación no coincide con la contraseña nueva.' });
    if (next === current) return setMessage({ type: 'error', text: 'La contraseña nueva debe ser distinta a la actual.' });
    void runLocked(async () => {
      try {
        await changeOwnPassword(current, next);
        setCurrent('');
        setNext('');
        setConfirm('');
        setMessage({ type: 'ok', text: 'Contraseña actualizada. Úsala la próxima vez que entres.' });
      } catch (error) {
        setMessage({ type: 'error', text: passwordChangeErrorMessage(error) });
      }
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 p-3" noValidate>
      <PasswordField id="settings-current-password" label="Contraseña actual" value={current} onChange={setCurrent} autoComplete="current-password" />
      <div className="grid gap-3 sm:grid-cols-2">
        <PasswordField id="settings-new-password" label="Contraseña nueva" value={next} onChange={setNext} autoComplete="new-password" />
        <PasswordField id="settings-confirm-password" label="Confirmar contraseña nueva" value={confirm} onChange={setConfirm} autoComplete="new-password" />
      </div>
      {message && (
        <p
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`rounded-lg px-3 py-2 text-sm font-bold ${message.type === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}
        >
          {message.text}
        </p>
      )}
      <div className="flex justify-end">
        <button type="submit" disabled={isSubmitting} className="ui-btn-brand">
          <KeyRound className="size-4" aria-hidden="true" />
          {isSubmitting ? 'Guardando…' : 'Cambiar contraseña'}
        </button>
      </div>
    </form>
  );
};

/**
 * Ventana de Ajustes: se abre tocando el nombre de la persona en el menú.
 * Apariencia (tema, menú), accesibilidad (letra, contraste, movimiento,
 * foco), cuenta (contraseña, recordarme) y lista de atajos de teclado.
 */
export const SettingsPanel = ({
  user,
  initials,
  prefs,
  onUpdate,
  onReset,
  onClose,
  onLogout,
  sidebarCollapsed,
  onToggleSidebar,
  views
}: SettingsPanelProps) => {
  const [section, setSection] = useState<SettingsSection>('apariencia');
  const [remember, setRemember] = useState(() => getRememberPreference());
  const deviceReducesMotion = systemReducesMotion();
  const isMac = isMacPlatform();

  const changeRemember = (value: boolean) => {
    setRemember(value);
    saveRememberPreference(value);
    void setSessionPersistence(value).catch(() => {
      /* si falla, la elección se aplica en el próximo inicio de sesión */
    });
  };

  const viewIds = views.map(v => v.id);
  const actions = ACTION_SHORTCUTS.filter(a => viewIds.includes(a.view) && (!a.adminOnly || user.role === 'Administrador'));

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1C1714]/45 p-3 animate-fadeIn sm:p-4" onClick={onClose}>
      <div
        className="relative flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-y-auto rounded-2xl bg-canvas p-4 shadow-2xl animate-scaleUp sm:p-6"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <ModalCloseButton label="Cerrar ajustes" />
        <div style={{ backgroundColor: 'var(--color-canvas)' }} className="ui-modal-head -mx-4 -mt-4 px-4 pb-3 pt-4 [--modal-head-top:-1rem] sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6 sm:[--modal-head-top:-1.5rem]">
          <div className="flex items-center gap-3">
            <span className="ui-avatar size-12 bg-orange-500/15 text-base text-orange-700">{initials}</span>
            <div className="min-w-0 leading-tight">
              <h2 id="settings-title" className="text-xl font-extrabold tracking-tight">Ajustes</h2>
              <p className="truncate text-sm text-muted">
                {user.name} · <span className="font-bold text-orange-700">{user.role}</span>
              </p>
            </div>
          </div>
          <div className="-mx-1 mt-4 overflow-x-auto px-1 pb-1">
            <SegmentedControl
              ariaLabel="Secciones de ajustes"
              value={section}
              onChange={setSection}
              options={[
                { value: 'apariencia', label: <><Palette className="size-4" aria-hidden="true" />Apariencia</> },
                { value: 'accesibilidad', label: <><ALargeSmall className="size-4" aria-hidden="true" />Accesibilidad</> },
                { value: 'cuenta', label: <><UserRound className="size-4" aria-hidden="true" />Cuenta</> },
                { value: 'atajos', label: <><Keyboard className="size-4" aria-hidden="true" />Atajos</> }
              ]}
            />
          </div>
        </div>

        <div key={section} className="ui-swap mt-2 flex flex-col gap-6">
          {section === 'apariencia' && (
            <>
              <section>
                <SectionTitle icon={<Palette className="size-4" />}>Tema</SectionTitle>
                <div role="radiogroup" aria-label="Tema de colores" className="ui-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {THEMES.map(theme => {
                    const selected = prefs.theme === theme.value;
                    return (
                      <button
                        key={theme.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={e => onUpdate({ theme: theme.value }, centerOf(e))}
                        className={`ui-theme-card group flex flex-col gap-2 rounded-2xl border-2 bg-white p-2 text-left ${
                          selected ? 'border-orange-500 shadow-md' : 'border-line hover:border-orange-300'
                        }`}
                      >
                        <span className="relative block aspect-[5/3] overflow-hidden rounded-xl border border-line">
                          {theme.value === 'system' ? (
                            <>
                              <ThemeThumb theme="light" />
                              <span className="absolute inset-0" style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' } as CSSProperties}>
                                <ThemeThumb theme="dark" />
                              </span>
                            </>
                          ) : (
                            <ThemeThumb theme={theme.value} />
                          )}
                          {selected && (
                            <span className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-orange-500 text-white shadow-sm animate-scaleUp">
                              <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
                            </span>
                          )}
                        </span>
                        <span className="px-1 pb-1">
                          <span className="block text-sm font-extrabold text-ink">{theme.label}</span>
                          <span className="block text-xs leading-snug text-muted">{theme.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="hidden lg:block">
                <SectionTitle icon={<PanelLeftClose className="size-4" />}>Menú lateral</SectionTitle>
                <Group>
                  <Toggle
                    checked={sidebarCollapsed}
                    onChange={onToggleSidebar}
                    icon={<PanelLeftClose className="size-5" />}
                    label="Menú compacto (solo íconos)"
                    description="Deja más espacio para el tablero. También se cambia tocando el logo."
                  />
                </Group>
              </section>
            </>
          )}

          {section === 'accesibilidad' && (
            <>
              <section>
                <SectionTitle icon={<ALargeSmall className="size-4" />}>Tamaño de letra</SectionTitle>
                <div className="rounded-2xl border border-line bg-white p-4">
                  <div className="overflow-x-auto pb-1">
                    <SegmentedControl
                      ariaLabel="Tamaño de letra"
                      role="radio"
                      size="md"
                      value={String(prefs.fontScale)}
                      onChange={v => onUpdate({ fontScale: Number(v) })}
                      options={FONT_SCALES.map(s => ({
                        value: String(s.value),
                        label: (
                          <span className="flex items-baseline gap-1.5">
                            <span aria-hidden="true" style={{ fontSize: `${Math.round(13 * s.value)}px` }} className="font-extrabold">A</span>
                            {s.label}
                          </span>
                        )
                      }))}
                    />
                  </div>
                  <div className="mt-4 rounded-xl border border-dashed border-line bg-canvas p-3">
                    <div className="text-xs font-bold text-muted">Vista previa</div>
                    <div className="mt-1 text-base font-extrabold text-ink">OT-0142 · Flecha de transmisión</div>
                    <div className="text-sm text-muted">25 piezas · Torno CNC 2 · Entrega viernes</div>
                  </div>
                </div>
              </section>

              <section>
                <SectionTitle icon={<Sparkles className="size-4" />}>Vista y movimiento</SectionTitle>
                <Group>
                  <Toggle
                    checked={prefs.highContrast}
                    onChange={v => onUpdate({ highContrast: v })}
                    icon={<Contrast className="size-5" />}
                    label="Alto contraste"
                    description="Textos y bordes más marcados. Útil con reflejos o pantallas lejanas."
                  />
                  <Toggle
                    checked={prefs.reduceMotion || deviceReducesMotion}
                    disabled={deviceReducesMotion}
                    onChange={v => onUpdate({ reduceMotion: v })}
                    icon={<Sparkles className="size-5" />}
                    label="Reducir animaciones"
                    description={
                      deviceReducesMotion
                        ? 'Tu dispositivo ya pide menos movimiento; se respeta siempre.'
                        : 'Quita deslizamientos, rebotes y brillos. La app responde igual de rápido.'
                    }
                  />
                  <Toggle
                    checked={prefs.strongFocus}
                    onChange={v => onUpdate({ strongFocus: v })}
                    icon={<Focus className="size-5" />}
                    label="Resaltar selección del teclado"
                    description="Marco grueso y visible al moverte con Tab por botones y campos."
                  />
                </Group>
              </section>

              <div className="flex justify-end">
                <button type="button" onClick={e => onReset(centerOf(e))} className="ui-btn-ghost">
                  <RotateCcw className="size-4" aria-hidden="true" />
                  Restablecer apariencia y accesibilidad
                </button>
              </div>
            </>
          )}

          {section === 'cuenta' && (
            <>
              <section>
                <SectionTitle icon={<UserRound className="size-4" />}>Mi cuenta</SectionTitle>
                <dl className="ui-stagger grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-3">
                  {[
                    ['Nombre', user.name],
                    ['Usuario', user.username || '—'],
                    ['Rol', user.role]
                  ].map(([term, value]) => (
                    <div key={term} className="bg-white px-4 py-3">
                      <dt className="text-xs font-bold text-muted">{term}</dt>
                      <dd className="truncate text-sm font-extrabold text-ink">{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2 text-xs text-muted">Para cambiar tu nombre o rol, habla con un Administrador (sección Control).</p>
              </section>

              <section>
                <SectionTitle icon={<KeyRound className="size-4" />}>Cambiar contraseña</SectionTitle>
                <div className="rounded-2xl border border-line bg-white">
                  <ChangePasswordForm />
                </div>
              </section>

              <section>
                <SectionTitle icon={<ShieldCheck className="size-4" />}>Este equipo</SectionTitle>
                <Group>
                  <Toggle
                    checked={remember}
                    onChange={changeRemember}
                    icon={<ShieldCheck className="size-5" />}
                    label="Recordarme en este equipo"
                    description="Apágalo en tabletas o computadoras compartidas: la sesión se cierra al cerrar el navegador."
                  />
                </Group>
                <button type="button" onClick={onLogout} className="ui-btn-danger mt-3 w-full sm:w-auto">
                  <LogOut className="size-4" aria-hidden="true" />
                  Cerrar sesión
                </button>
              </section>
            </>
          )}

          {section === 'atajos' && (
            <>
              <p className="rounded-xl bg-orange-50 px-3 py-2 text-sm font-semibold text-orange-800">
                Los atajos funcionan en computadora con teclado. Las letras solas sirven cuando no estás escribiendo en un campo.
              </p>
              <section>
                <SectionTitle icon={<Keyboard className="size-4" />}>General</SectionTitle>
                <ul className="ui-stagger flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
                  <li className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold">
                    Búsqueda rápida <Kbd>{isMac ? '⌘ K' : 'Ctrl K'}</Kbd>
                  </li>
                  <li className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold">
                    Abrir ajustes <Kbd>{isMac ? '⌘ ,' : 'Ctrl ,'}</Kbd>
                  </li>
                  <li className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold">
                    Cerrar ventana <Kbd>Esc</Kbd>
                  </li>
                </ul>
              </section>
              <section>
                <SectionTitle icon={<Keyboard className="size-4" />}>Secciones</SectionTitle>
                <ul className="ui-stagger flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
                  {views.map(view => (
                    <li key={view.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold">
                      {view.label} <Kbd>{viewShortcutLabel(VIEW_SHORTCUTS[view.id])}</Kbd>
                    </li>
                  ))}
                </ul>
              </section>
              {actions.length > 0 && (
                <section>
                  <SectionTitle icon={<Keyboard className="size-4" />}>Acciones</SectionTitle>
                  <ul className="ui-stagger flex flex-col divide-y divide-line rounded-2xl border border-line bg-white">
                    {actions.map(action => (
                      <li key={action.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold">
                        {action.label} <Kbd>{actionShortcutLabel(action.letter)}</Kbd>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
