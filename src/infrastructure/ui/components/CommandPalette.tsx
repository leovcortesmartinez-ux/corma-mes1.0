import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ClipboardList, CornerDownLeft, Package, Search, UserRound, Wrench, X, type LucideProps } from 'lucide-react';
import type { WorkOrder } from '../../../domain/entities/WorkOrder';
import type { InventoryItem } from '../../../domain/entities/InventoryItem';
import type { User } from '../../../domain/entities/User';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import { FirestoreUserRepository } from '../../../adapters/repositories/FirestoreUserRepository';
import { describeFirestoreError } from '../../services/firestoreErrors';

const workOrderRepository = new FirestoreWorkOrderRepository();
const inventoryRepository = new FirestoreInventoryRepository();
const userRepository = new FirestoreUserRepository();

export interface PaletteView {
  id: string;
  label: string;
  icon: ComponentType<LucideProps>;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  views: PaletteView[];
  canSeeInventory: boolean;
  canSeePeople: boolean;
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
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const MAX_PER_GROUP = 6;

/**
 * Paleta de comandos (Ctrl + K): busca órdenes, herramientas/materiales,
 * personal y vistas desde cualquier pantalla.
 */
export const CommandPalette = ({
  open,
  onClose,
  views,
  canSeeInventory,
  canSeePeople,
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
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Datos frescos cada vez que se abre (solo lectura)
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    setLoadError(null);
    window.setTimeout(() => inputRef.current?.focus(), 30);

    let cancelled = false;
    setIsLoading(true);
    Promise.all([
      workOrderRepository.getAll(),
      canSeeInventory ? inventoryRepository.getAll() : Promise.resolve([] as InventoryItem[]),
      canSeePeople ? userRepository.getAll() : Promise.resolve([] as User[])
    ])
      .then(([o, i, p]) => {
        if (cancelled) return;
        setOrders(o);
        setItems(i);
        setPeople(p);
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
      run: () => onNavigate(v.id)
    }));

    const orderEntries: PaletteEntry[] = [...orders]
      .sort((a, b) => Number(a.status === 'Terminada') - Number(b.status === 'Terminada'))
      .map(o => ({
        key: `order-${o.id}`,
        group: 'Órdenes de trabajo',
        label: o.partName,
        hint: `${o.id} · ${o.client} · ${o.status}`,
        icon: ClipboardList,
        haystack: normalize(`${o.id} ${o.partName} ${o.client} ${o.materialType} ${o.status} ${o.assignedOperators.join(' ')}`),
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

    const groups = [viewEntries, orderEntries, itemEntries, peopleEntries].map(list => {
      if (tokens.length === 0) {
        // Sin texto: vistas y las órdenes activas más recientes
        return list === viewEntries ? list : list === orderEntries ? list.slice(0, 4) : [];
      }
      return list.filter(matches).slice(0, MAX_PER_GROUP);
    });
    return groups.flat();
  }, [query, views, orders, items, people, onNavigate, onOpenOrder, onOpenInventory, onOpenPerson]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Mantiene visible la opción activa al navegar con flechas
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!open) return null;

  const choose = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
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
      className="no-print fixed inset-0 z-[250] flex items-start justify-center bg-[#1C1714]/25 px-3 pt-[72px] animate-fadeIn sm:bg-[#1C1714]/45 sm:p-4 sm:pt-[12vh] sm:backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Búsqueda rápida"
        className="flex max-h-[62vh] w-full flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-lg animate-scaleUp sm:max-h-[70vh] sm:max-w-xl sm:border-0"
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="size-5 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Buscar orden, herramienta, persona o vista…"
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
              <li key={entry.key} role="presentation">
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

        <div className="hidden items-center gap-4 border-t border-line bg-soft px-4 py-2 text-xs font-semibold text-muted sm:flex">
          <span>↑ ↓ moverse</span>
          <span>Enter abrir</span>
          <span>Esc cerrar</span>
          <span className="ml-auto">Órdenes abren su hoja de viajero</span>
        </div>
      </div>
    </div>
  );
};
