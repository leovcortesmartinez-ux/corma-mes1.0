import { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, Check, ChevronDown, Paperclip, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  PRIORITY_OPTIONS,
  SORT_OPTIONS,
  UNASSIGNED_OPERATOR,
  countActiveFilters,
  hasActiveFilters,
  type AttachmentFilter,
  type ProductionFilterState,
  type ProductionSort
} from '../productionFilters';
import { isTypingOrModalOpen } from '../shortcuts';

interface ProductionFilterBarProps {
  filters: ProductionFilterState;
  onChange: (next: ProductionFilterState) => void;
  onClear: () => void;
  /** Operadores que se pueden elegir (cuentas de operador + los ya asignados en órdenes) */
  operators: string[];
  shownCount: number;
  totalCount: number;
}

const ATTACHMENT_OPTIONS: { value: AttachmentFilter; label: string }[] = [
  { value: 'todas', label: 'Todas' },
  { value: 'con', label: 'Con archivos' },
  { value: 'sin', label: 'Sin archivos' }
];

const toggle = <T,>(list: T[], value: T): T[] =>
  list.includes(value) ? list.filter(v => v !== value) : [...list, value];

/** Píldora que se prende y se apaga (filtros de selección múltiple) */
const FilterPill = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-bold transition duration-200 ease-out-expo active:scale-[0.97] cursor-pointer ${
      active ? 'border-orange-500 bg-orange-50 text-orange-800' : 'border-line bg-white text-ink hover:bg-soft'
    }`}
  >
    {active && <Check className="size-4 shrink-0" strokeWidth={2.6} aria-hidden="true" />}
    {children}
  </button>
);

export const ProductionFilterBar = ({ filters, onChange, onClear, operators, shownCount, totalCount }: ProductionFilterBarProps) => {
  const [panelOpen, setPanelOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeCount = countActiveFilters(filters);
  const anyActive = hasActiveFilters(filters);

  const set = <K extends keyof ProductionFilterState>(key: K, value: ProductionFilterState[K]) =>
    onChange({ ...filters, [key]: value });

  // Tecla "/" (solo escritorio): ir directo al buscador, como en Gmail o GitHub
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || isTypingOrModalOpen(e)) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="ui-card mb-4 p-3 sm:px-4" onClick={e => e.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-2">
        {/* Buscador */}
        <div className="relative min-w-0 basis-full sm:basis-auto sm:flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-muted" strokeWidth={2} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={filters.text}
            onChange={e => set('text', e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && filters.text) {
                e.stopPropagation();
                set('text', '');
              }
            }}
            placeholder="Orden, folio, cliente o material"
            aria-label="Buscar órdenes por nombre, folio, cliente o material"
            className="ui-input w-full pl-10 pr-11 [&::-webkit-search-cancel-button]:hidden"
          />
          {filters.text ? (
            <button
              type="button"
              onClick={() => {
                set('text', '');
                inputRef.current?.focus();
              }}
              aria-label="Borrar búsqueda"
              className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-muted transition hover:bg-soft hover:text-ink cursor-pointer"
            >
              <X className="size-[18px]" strokeWidth={2.2} aria-hidden="true" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-line bg-soft px-1.5 text-xs font-bold text-muted [@media(pointer:fine)]:sm:inline">
              /
            </kbd>
          )}
        </div>

        {/* Orden de las tarjetas */}
        <label className="relative flex min-w-0 flex-1 items-center sm:flex-none">
          <span className="sr-only">Ordenar tarjetas</span>
          <ArrowDownUp className="pointer-events-none absolute left-2.5 size-4 sm:left-3 text-muted" strokeWidth={2.2} aria-hidden="true" />
          <select
            value={filters.sort}
            onChange={e => set('sort', e.target.value as ProductionSort)}
            title="Orden de las tarjetas dentro de cada columna"
            className="ui-input w-full appearance-none pl-8 pr-6 font-bold max-sm:text-[13px] cursor-pointer sm:w-auto sm:pl-9 sm:pr-9"
          >
            {SORT_OPTIONS.map(o => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 size-4 sm:right-3 text-muted" strokeWidth={2.2} aria-hidden="true" />
        </label>

        {/* Abrir / cerrar filtros */}
        <button
          type="button"
          onClick={() => setPanelOpen(open => !open)}
          aria-expanded={panelOpen}
          aria-controls="produccion-filtros"
          className={`ui-btn shrink-0 max-sm:px-3 ${activeCount > 0 ? 'border-orange-500 bg-orange-50 text-orange-800 hover:bg-orange-100' : 'border-line bg-white text-ink hover:bg-soft'}`}
        >
          <SlidersHorizontal className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          Filtros
          {activeCount > 0 && (
            <span className="grid min-w-5 place-items-center rounded-full bg-orange-600 px-1.5 text-xs font-extrabold text-white">{activeCount}</span>
          )}
          <ChevronDown className={`size-4 transition-transform max-sm:hidden ${panelOpen ? 'rotate-180' : ''}`} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* Panel plegable de filtros */}
      <div
        id="produccion-filtros"
        className={`grid transition-[grid-template-rows,opacity] duration-500 ease-out-expo motion-reduce:transition-none ${
          panelOpen ? 'grid-rows-[1fr] opacity-100' : 'pointer-events-none grid-rows-[0fr] opacity-0'
        }`}
        inert={!panelOpen}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="mt-3 grid gap-3.5 border-t border-line pt-3.5 lg:grid-cols-[auto_1fr_auto] lg:gap-6">
            <fieldset className="min-w-0">
              <legend className="mb-1.5 text-xs font-extrabold uppercase tracking-wide text-muted">Prioridad</legend>
              <div className="flex flex-wrap gap-1.5">
                {PRIORITY_OPTIONS.map(p => (
                  <FilterPill key={p.value} active={filters.priorities.includes(p.value)} onClick={() => set('priorities', toggle(filters.priorities, p.value))}>
                    {p.label}
                  </FilterPill>
                ))}
              </div>
            </fieldset>

            <fieldset className="min-w-0">
              <legend className="mb-1.5 text-xs font-extrabold uppercase tracking-wide text-muted">Operadores asignados</legend>
              <div className="flex max-h-[9.5rem] flex-wrap gap-1.5 overflow-y-auto">
                {operators.map(op => (
                  <FilterPill key={op} active={filters.operators.includes(op)} onClick={() => set('operators', toggle(filters.operators, op))}>
                    {op}
                  </FilterPill>
                ))}
                <FilterPill
                  active={filters.operators.includes(UNASSIGNED_OPERATOR)}
                  onClick={() => set('operators', toggle(filters.operators, UNASSIGNED_OPERATOR))}
                >
                  Sin operador
                </FilterPill>
              </div>
            </fieldset>

            <fieldset className="min-w-0">
              <legend className="mb-1.5 flex items-center gap-1 text-xs font-extrabold uppercase tracking-wide text-muted">
                <Paperclip className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
                Planos y archivos
              </legend>
              <div className="ui-segment" role="radiogroup" aria-label="Planos y archivos adjuntos">
                {ATTACHMENT_OPTIONS.map(o => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={filters.attachments === o.value}
                    onClick={() => set('attachments', o.value)}
                    className={`ui-segment-item px-3 cursor-pointer ${filters.attachments === o.value ? 'ui-segment-item-active' : ''}`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        </div>
      </div>

      {/* Resultado y limpiar */}
      {anyActive && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-2.5 text-sm">
          <span className="font-semibold text-muted">
            Mostrando <strong className="font-extrabold text-ink">{shownCount}</strong> de {totalCount} órdenes
          </span>
          <button type="button" onClick={onClear} className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 font-bold text-orange-700 transition hover:bg-orange-50 cursor-pointer">
            <X className="size-4" strokeWidth={2.4} aria-hidden="true" />
            Limpiar filtros
          </button>
        </div>
      )}
    </div>
  );
};
