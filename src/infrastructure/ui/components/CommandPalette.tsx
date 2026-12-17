import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  CalendarClock,
  CalendarPlus,
  ClipboardList,
  ClipboardPlus,
  CornerDownLeft,
  FileDown,
  IdCard,
  Package,
  PackageMinus,
  PackagePlus,
  Search,
  Undo2,
  UserPen,
  UserPlus,
  UserRound,
  UserX,
  Wrench,
  X,
  type LucideProps
} from 'lucide-react';
import type { WorkOrder } from '../../../domain/entities/WorkOrder';
import type { InventoryItem } from '../../../domain/entities/InventoryItem';
import type { User } from '../../../domain/entities/User';
import type { ActiveLoan } from '../../../domain/entities/ActiveLoan';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import { FirestoreUserRepository } from '../../../adapters/repositories/FirestoreUserRepository';
import { FirestoreLoanRepository } from '../../../adapters/repositories/FirestoreLoanRepository';
import type { CommandIntent } from '../commandIntents';
import { ACTION_SHORTCUTS, VIEW_SHORTCUTS, actionShortcutLabel, viewShortcutLabel, type ShortcutView } from '../shortcuts';
import { describeFirestoreError } from '../../services/firestoreErrors';
import { prefersReducedMotion, revealDelay } from './Motion';

const workOrderRepository = new FirestoreWorkOrderRepository();
const inventoryRepository = new FirestoreInventoryRepository();
const userRepository = new FirestoreUserRepository();
const loanRepository = new FirestoreLoanRepository();

export interface PaletteView {
  id: string;
  label: string;
  icon: ComponentType<LucideProps>;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  /** Centro del botón que la abrió: la ventana sale desde ahí. Sin él se usa el botón de buscar visible */
  origin?: { x: number; y: number } | null;
  views: PaletteView[];
  canSeeInventory: boolean;
  canSeePeople: boolean;
  /** Pestañas que el rol puede abrir: define qué acciones se ofrecen */
  allowedViews: string[];
  isAdmin: boolean;
  onRunIntent: (intent: CommandIntent) => void;
  /** Texto con el que se abre (atajos de acciones que piden elegir un registro) */
  initialQuery?: { text: string; n: number };
  onNavigate: (viewId: string) => void;
  onOpenOrder: (order: WorkOrder) => void;
  onOpenInventory: (searchTerm: string) => void;
  onOpenPerson: (name: string) => void;
}

interface PaletteEntry {
  key: string;
  group: string;
  label: string;
  hint?: string;
  icon: ComponentType<LucideProps>;
  haystack: string;
  run: () => void;
  /** Si existe, elegir la opción no cierra: cambia la búsqueda para escoger el registro */
  refine?: string;
  /** Combinación de teclas que hace lo mismo (se muestra solo en escritorio) */
  shortcut?: string;
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const MAX_PER_GROUP = 6;
/** Tiempo en que la lista inicial sale en cascada; después, lo nuevo entra sin esperar */
const INTRO_MS = 1000;

/** Centro del botón de buscar que se ve en pantalla (para abrir con Ctrl + K) */
const visibleSearchButton = (): { x: number; y: number } | null => {
  const buttons = document.querySelectorAll<HTMLElement>('[data-palette-origin]');
  for (const button of buttons) {
    const r = button.getBoundingClientRect();
    const onScreen = r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth && r.bottom > 0 && r.top < window.innerHeight;
    if (onScreen) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
};

/**
 * La ventana "sale" del botón: un círculo del tamaño del botón crece desde
 * su centro hasta cubrirla, mientras la ventana pasa de escala 0.95 a 1
 * (nunca desde 0) con el punto de crecimiento en el botón.
 */
const originKeyframes = (dialog: HTMLElement, origin: { x: number; y: number } | null, reverse = false) => {
  const r = dialog.getBoundingClientRect();
  const x = origin ? origin.x - r.left : r.width / 2;
  const y = origin ? origin.y - r.top : 0;
  const radius = Math.max(
    Math.hypot(x, y),
    Math.hypot(r.width - x, y),
    Math.hypot(x, r.height - y),
    Math.hypot(r.width - x, r.height - y)
  ) + 8;
  dialog.style.transformOrigin = `${x}px ${y}px`;
  const from = { clipPath: `circle(22px at ${x}px ${y}px)`, transform: 'scale(0.95)', opacity: 0.4 };
  const to = { clipPath: `circle(${radius}px at ${x}px ${y}px)`, transform: 'scale(1)', opacity: 1 };
  return reverse ? [to, from] : [from, to];
};

/**
 * Paleta de comandos (Ctrl + K): busca órdenes, herramientas/materiales,
 * personal y vistas desde cualquier pantalla.
 */
export const CommandPalette = ({
  open,
  onClose,
  origin = null,
  views,
  canSeeInventory,
  canSeePeople,
  allowedViews,
  isAdmin,
  onRunIntent,
  initialQuery,
  onNavigate,
  onOpenOrder,
  onOpenInventory,
  onOpenPerson
}: CommandPaletteProps) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [people, setPeople] = useState<User[]>([]);
  const [loans, setLoans] = useState<ActiveLoan[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  // Sigue montada mientras corre la animación de salida
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [intro, setIntro] = useState(true);

  if (open && !rendered) setRendered(true);
  if (open && closing) setClosing(false);
  if (!open && rendered && !closing) setClosing(true);

  // Entrada: sale del botón de buscar
  useLayoutEffect(() => {
    if (!open) return;
    originRef.current = origin ?? visibleSearchButton();
    setIntro(true);
    const timer = window.setTimeout(() => setIntro(false), INTRO_MS);
    const dialog = dialogRef.current;
    if (dialog && !prefersReducedMotion() && typeof dialog.animate === 'function') {
      dialog.animate(originKeyframes(dialog, originRef.current), {
        duration: 420,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
      });
      backdropRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: 'ease-out' });
    }
    return () => window.clearTimeout(timer);
    // Solo al abrir: el origen se lee en ese momento
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Salida: regresa hacia el botón y luego se desmonta
  useEffect(() => {
    if (!closing) return;
    const dialog = dialogRef.current;
    if (!dialog || prefersReducedMotion() || typeof dialog.animate !== 'function') {
      setClosing(false);
      setRendered(false);
      return;
    }
    const easing = 'cubic-bezier(0.4, 0, 1, 1)';
    const out = dialog.animate(originKeyframes(dialog, originRef.current, true), { duration: 220, easing, fill: 'forwards' });
    backdropRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing, fill: 'forwards' });
    let done = false;
    out.onfinish = () => {
      done = true;
      setClosing(false);
      setRendered(false);
    };
    return () => {
      if (!done) out.cancel();
    };
  }, [closing]);

  // Datos frescos cada vez que se abre (solo lectura)
  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    setLoadError(null);
    window.setTimeout(() => inputRef.current?.focus(), 30);

    let cancelled = false;
    setIsLoading(true);
    Promise.all([
      workOrderRepository.getAll(),
      canSeeInventory ? inventoryRepository.getAll() : Promise.resolve([] as InventoryItem[]),
      canSeePeople ? userRepository.getAll() : Promise.resolve([] as User[]),
      canSeeInventory ? loanRepository.getAll() : Promise.resolve([] as ActiveLoan[])
    ])
      .then(([o, i, p, l]) => {
        if (cancelled) return;
        setOrders(o);
        setItems(i);
        setPeople(p);
        setLoans(l);
      })
      .catch(error => {
        if (!cancelled) setLoadError(describeFirestoreError(error));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, canSeeInventory, canSeePeople]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const viewEntries: PaletteEntry[] = views.map(v => ({
      key: `view-${v.id}`,
      group: 'Ir a',
      label: v.label,
      icon: v.icon,
      haystack: normalize(`${v.label} vista pantalla ir`),
      shortcut: v.id in VIEW_SHORTCUTS ? viewShortcutLabel(VIEW_SHORTCUTS[v.id as ShortcutView]) : undefined,
      run: () => onNavigate(v.id)
    }));

    // Acciones generales por pestaña (solo las que el rol puede usar)
    const can = (view: string) => allowedViews.includes(view);
    const action = (
      key: string,
      label: string,
      icon: PaletteEntry['icon'],
      words: string,
      hint: string,
      run: () => void,
      refine?: string
    ): PaletteEntry => {
      const letter = ACTION_SHORTCUTS.find(a => a.key === key)?.letter;
      return {
        key: `action-${key}`,
        group: 'Acciones',
        label,
        hint,
        icon,
        haystack: normalize(`${label} ${words}`),
        run,
        refine,
        shortcut: letter ? actionShortcutLabel(letter) : undefined
      };
    };
    const noop = () => undefined;

    const actionEntries: PaletteEntry[] = [
      ...(can('DASHBOARD')
        ? [action('pdf', 'Exportar reporte PDF', FileDown, 'descargar imprimir informe panel metricas', 'Panel', () => onRunIntent({ view: 'DASHBOARD', action: 'exportPdf' }))]
        : []),
      ...(can('PRODUCCION') && isAdmin
        ? [action('new-order', 'Crear orden de trabajo', ClipboardPlus, 'nueva ot produccion trabajo registrar', 'Producción', () => onRunIntent({ view: 'PRODUCCION', action: 'newOrder' }))]
        : []),
      ...(can('INVENTARIO')
        ? [
            action('loan', 'Prestar herramienta', Wrench, 'prestamo salida check-out entregar', 'Inventario · elige la herramienta', noop, 'prestar '),
            action('consume', 'Consumir material', PackageMinus, 'consumo descontar usar salida', 'Inventario · elige el material', noop, 'consumir '),
            action('return', 'Devolver préstamo', Undo2, 'devolucion regresar check-in herramienta', 'Inventario · elige el préstamo', noop, 'devolver '),
            action('add-item', 'Registrar artículo en inventario', PackagePlus, 'nuevo alta agregar herramienta material maquina', 'Inventario', () => onRunIntent({ view: 'INVENTARIO', action: 'addItem' }))
          ]
        : []),
      ...(can('CONTROL')
        ? [
            action('new-account', 'Crear cuenta de usuario', UserPlus, 'nueva alta registrar usuario acceso', 'Control', () => onRunIntent({ view: 'CONTROL', action: 'createAccount' })),
            action('edit-account', 'Editar una cuenta', UserPen, 'cambiar contraseña rol usuario', 'Control · elige la cuenta', noop, 'editar cuenta '),
            action('drop-account', 'Dar de baja una cuenta', UserX, 'eliminar borrar quitar acceso usuario', 'Control · elige la cuenta', noop, 'dar de baja ')
          ]
        : []),
      ...(can('RH')
        ? [
            action('absence', 'Programar ausencia o vacaciones', CalendarPlus, 'permiso incapacidad falta descanso', 'RH', () => onRunIntent({ view: 'RH', action: 'scheduleAbsence' })),
            action('records', 'Ver expediente de empleado', IdCard, 'datos personales ficha empleado', 'RH · elige a la persona', noop, 'expediente '),
            action('absence-history', 'Ver historial de ausencias', CalendarClock, 'faltas vacaciones permisos', 'RH · elige a la persona', noop, 'historial de ausencias ')
          ]
        : [])
    ];

    // Acciones sobre un registro concreto: aparecen al escribir
    const quick = (
      key: string,
      label: string,
      hint: string,
      icon: PaletteEntry['icon'],
      words: string,
      run: () => void
    ): PaletteEntry => ({ key: `quick-${key}`, group: 'Acciones rápidas', label, hint, icon, haystack: normalize(`${words} ${label} ${hint}`), run });

    const quickEntries: PaletteEntry[] = [
      ...(can('INVENTARIO')
        ? [
            ...items
              .filter(it => it.category === 'Herramientas' && it.quantity > 0 && it.unitLives.length > 0)
              .map(it => quick(`loan-${it.id}`, `Prestar ${it.description}`, `${it.code} · ${it.displayQuantity}`, Wrench, 'prestar prestamo salida check-out herramienta', () => onRunIntent({ view: 'INVENTARIO', action: 'loan', itemId: it.id }))),
            ...items
              .filter(it => it.category === 'Materiales' && it.quantity > 0)
              .map(it => quick(`consume-${it.id}`, `Consumir ${it.description}`, `${it.code} · ${it.displayQuantity}`, PackageMinus, 'consumir consumo descontar usar material', () => onRunIntent({ view: 'INVENTARIO', action: 'consume', itemId: it.id }))),
            ...loans.map(l => quick(`return-${l.id}`, `Devolver ${l.toolName}`, `${l.code} · prestado a ${l.operator}`, Undo2, 'devolver devolucion regresar check-in prestamo', () => onRunIntent({ view: 'INVENTARIO', action: 'return', loanId: l.id })))
          ]
        : []),
      ...(can('CONTROL')
        ? people.flatMap(p => [
            quick(`edit-${p.id}`, `Editar cuenta de ${p.name}`, `Control · ${p.role}`, UserPen, 'editar cuenta usuario contraseña rol', () => onRunIntent({ view: 'CONTROL', action: 'editAccount', userId: p.id })),
            quick(`drop-${p.id}`, `Dar de baja la cuenta de ${p.name}`, `Control · ${p.role} · pide confirmación`, UserX, 'dar de baja eliminar borrar quitar cuenta usuario', () => onRunIntent({ view: 'CONTROL', action: 'deactivateAccount', userId: p.id }))
          ])
        : []),
      ...(can('RH')
        ? people.flatMap(p => [
            quick(`absence-${p.id}`, `Programar ausencia de ${p.name}`, 'RH · vacaciones, permiso o incapacidad', CalendarPlus, 'programar ausencia vacaciones permiso incapacidad falta', () => onRunIntent({ view: 'RH', action: 'scheduleAbsence', employeeId: p.id })),
            quick(`records-${p.id}`, `Expediente de ${p.name}`, 'RH · datos del empleado', IdCard, 'expediente ver datos personales ficha empleado', () => onRunIntent({ view: 'RH', action: 'expediente', employeeId: p.id })),
            quick(`history-${p.id}`, `Historial de ausencias de ${p.name}`, 'RH · faltas, vacaciones y permisos', CalendarClock, 'historial ausencias faltas vacaciones permisos', () => onRunIntent({ view: 'RH', action: 'absenceHistory', employeeId: p.id }))
          ])
        : [])
    ];

    const orderEntries: PaletteEntry[] = [...orders]
      .sort((a, b) => Number(a.status === 'Terminada') - Number(b.status === 'Terminada'))
      .map(o => ({
        key: `order-${o.id}`,
        group: 'Órdenes de trabajo',
        label: o.partName,
        hint: `${o.folio} · ${o.client} · ${o.status}`,
        icon: ClipboardList,
        haystack: normalize(`${o.id} ${o.folio} ${o.partName} ${o.client} ${o.materialType} ${o.status} ${o.assignedOperators.join(' ')}`),
        run: () => onOpenOrder(o)
      }));

    const itemEntries: PaletteEntry[] = items.map(it => ({
      key: `item-${it.id}`,
      group: 'Inventario',
      label: it.description,
      hint: `${it.code} · ${it.category} · ${it.displayQuantity}`,
      icon: it.category === 'Herramientas' ? Wrench : Package,
      haystack: normalize(`${it.code} ${it.description} ${it.category}`),
      run: () => onOpenInventory(it.code)
    }));

    const peopleEntries: PaletteEntry[] = people.map(p => ({
      key: `person-${p.id}`,
      group: 'Personal',
      label: p.name,
      hint: p.role,
      icon: UserRound,
      haystack: normalize(`${p.name} ${p.role}`),
      run: () => onOpenPerson(p.name)
    }));

    const tokens = normalize(query).split(/\s+/).filter(Boolean);
    const matches = (e: PaletteEntry) => tokens.every(t => e.haystack.includes(t));

    const typed = normalize(query).trimStart();
    // Al refinar ("prestar …") se oculta la acción general que ya se eligió
    const visibleActions = actionEntries.filter(e => !e.refine || !typed.startsWith(normalize(e.refine).trim()));

    const groups = [viewEntries, visibleActions, quickEntries, orderEntries, itemEntries, peopleEntries].map(list => {
      if (tokens.length === 0) {
        // Sin texto: vistas, acciones y las órdenes activas más recientes
        if (list === viewEntries || list === visibleActions) return list;
        return list === orderEntries ? list.slice(0, 4) : [];
      }
      return list.filter(matches).slice(0, MAX_PER_GROUP);
    });
    return groups.flat();
  }, [query, views, orders, items, people, loans, allowedViews, isAdmin, onRunIntent, onNavigate, onOpenOrder, onOpenInventory, onOpenPerson]);

  // Texto inicial: vacío, o el de un atajo como Ctrl + Shift + 3 ("prestar ")
  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery?.text ?? '');
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [open, initialQuery]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Mantiene visible la opción activa al navegar con flechas
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!rendered) return null;

  const choose = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    if (entry.refine) {
      setQuery(entry.refine);
      inputRef.current?.focus();
      return;
    }
    onClose();
    entry.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => Math.min(entries.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(entries[activeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  let lastGroup = '';

  return (
    <div
      className={`no-print fixed inset-0 z-[250] flex items-start justify-center px-3 pt-[72px] sm:p-4 sm:pt-[12vh] ${closing ? 'pointer-events-none' : ''}`}
      data-esc-ignore={closing || undefined}
      onClick={onClose}
    >
      <div
        ref={backdropRef}
        aria-hidden="true"
        className="absolute inset-0 bg-[#1C1714]/25 sm:bg-[#1C1714]/45 sm:backdrop-blur-xs"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Búsqueda rápida"
        className="relative flex max-h-[62vh] w-full flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-lg sm:max-h-[70vh] sm:max-w-xl sm:border-0"
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="size-5 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Busca o escribe una acción (prestar, PDF…)"
            aria-label="Buscar"
            aria-controls="palette-results"
            aria-activedescendant={entries[activeIndex] ? `palette-${entries[activeIndex].key}` : undefined}
            className="min-h-14 flex-1 bg-transparent text-base font-semibold outline-none placeholder:text-slate-400"
          />
          <button type="button" onClick={onClose} className="ui-btn-ghost hidden min-h-9 px-2.5 text-xs sm:inline-flex">
            Esc
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar búsqueda"
            className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft sm:hidden"
          >
            <X className="size-5" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <ul id="palette-results" ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-y-auto p-2 sm:max-h-[52vh]">
          {loadError && (
            <li className="mx-2 my-1 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{loadError}</li>
          )}
          {entries.map((entry, index) => {
            const showHeader = entry.group !== lastGroup;
            lastGroup = entry.group;
            const Icon = entry.icon;
            const isActive = index === activeIndex;
            return (
              <li
                key={entry.key}
                role="presentation"
                className="ui-reveal"
                // Al abrir, la lista sale en cascada (50 ms); al escribir, lo nuevo entra sin retraso
                style={intro ? revealDelay(index) : undefined}
              >
                {showHeader && (
                  <div className="px-3 pb-1 pt-3 text-xs font-extrabold uppercase tracking-wider text-muted">
                    {entry.group}
                  </div>
                )}
                <button
                  type="button"
                  id={`palette-${entry.key}`}
                  role="option"
                  aria-selected={isActive}
                  data-index={index}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => choose(entry)}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left transition ${
                    isActive ? 'bg-orange-50 text-orange-800' : 'text-ink'
                  }`}
                >
                  <Icon className="size-5 shrink-0 opacity-80" strokeWidth={1.9} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{entry.label}</span>
                    {entry.hint && <span className="block truncate text-xs text-muted">{entry.hint}</span>}
                  </span>
                  {entry.shortcut && (
                    // Solo con mouse/teclado de escritorio: en teléfono y tableta no ocupa espacio
                    <kbd className="hidden shrink-0 rounded-md border border-line bg-white px-1.5 py-0.5 font-sans text-[11px] font-bold text-muted pointer-fine:sm:inline">
                      {entry.shortcut}
                    </kbd>
                  )}
                  {isActive && <CornerDownLeft className="size-4 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />}
                </button>
              </li>
            );
          })}
          {isLoading && (
            <li className="flex flex-col gap-2 px-3 py-3" aria-hidden="true">
              <div className="ui-skeleton h-10" />
              <div className="ui-skeleton h-10" />
            </li>
          )}
          {!isLoading && entries.length === 0 && (
            <li className="px-4 py-10 text-center text-sm text-muted">
              Sin resultados para <span className="font-bold text-ink">“{query}”</span>.
            </li>
          )}
        </ul>

        <div className="hidden items-center gap-4 whitespace-nowrap border-t border-line bg-soft px-4 py-2 text-xs font-semibold text-muted sm:flex">
          <span>↑ ↓ moverse</span>
          <span>Enter abrir</span>
          <span>Esc cerrar</span>
          <span className="ml-auto hidden whitespace-nowrap pointer-fine:inline">{viewShortcutLabel('1–6')} secciones · letra = acción</span>
        </div>
      </div>
    </div>
  );
};
