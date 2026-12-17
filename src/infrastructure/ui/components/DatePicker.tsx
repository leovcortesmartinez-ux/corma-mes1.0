import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { prefersReducedMotion, revealDelay } from './Motion';
import { Select } from './Select';
import { formatShortDate } from './DateRangePicker';

/**
 * Selector de una fecha con calendario propio (reemplaza al calendario del
 * sistema de <input type="date">). Mismo formato 'AAAA-MM-DD'.
 * - El calendario crece en 200 ms desde el ícono (escala 0.95 → 1) y las
 *   semanas entran en cascada de 50 ms.
 * - Mes y año se cambian con flechas o con sus selectores (útil para
 *   fechas lejanas como la de nacimiento).
 * - Teclado: flechas mueven el día, RePág/AvPág el mes, Enter elige, Esc cierra.
 */

const WEEKDAYS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];
const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromIso = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
const isValidIso = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso);

interface DatePickerProps {
  value: string | undefined;
  onChange: (iso: string) => void;
  className?: string;
  id?: string;
  required?: boolean;
  placeholder?: string;
  /** Años que ofrece el selector de año */
  minYear?: number;
  maxYear?: number;
  'aria-label'?: string;
}

const GAP = 6;
const EDGE = 8;
const PANEL_W = 300;

export const DatePicker = ({
  value,
  onChange,
  className = '',
  id,
  required,
  placeholder = 'Elegir fecha',
  minYear,
  maxYear,
  'aria-label': ariaLabel
}: DatePickerProps) => {
  const today = useMemo(() => new Date(), []);
  const todayIso = toIso(today);
  const selected = value && isValidIso(value) ? value : '';
  const firstYear = minYear ?? today.getFullYear() - 80;
  const lastYear = maxYear ?? today.getFullYear() + 10;

  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [view, setView] = useState(() => (selected ? fromIso(selected) : today));
  const [focusIso, setFocusIso] = useState(selected || todayIso);
  const [placement, setPlacement] = useState<{ top?: number; bottom?: number; left: number; origin: string } | null>(null);
  const [animKey, setAnimKey] = useState(0);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const iconRef = useRef<SVGSVGElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const labelId = useId();

  const year = view.getFullYear();
  const month = view.getMonth();

  const weeks = useMemo(() => {
    const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (string | null)[] = Array.from({ length: firstWeekday }, () => null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(toIso(new Date(year, month, d)));
    // Siempre 6 semanas: el calendario no cambia de alto al cambiar de mes
    while (cells.length < 42) cells.push(null);
    const rows: (string | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    return rows;
  }, [year, month]);

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const icon = iconRef.current?.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(PANEL_W, vw - EDGE * 2);
    const below = vh - rect.bottom - GAP - EDGE;
    const openUp = below < 360 && rect.top > below;
    const left = Math.min(Math.max(EDGE, rect.right - width), vw - EDGE - width);
    const iconX = icon ? icon.left + icon.width / 2 : rect.right - 16;
    setPlacement({
      ...(openUp ? { bottom: vh - rect.top + GAP } : { top: rect.bottom + GAP }),
      left,
      origin: `${Math.round(iconX - left)}px ${openUp ? '100%' : '0%'}`
    });
  }, []);

  const openPicker = () => {
    const base = selected ? fromIso(selected) : today;
    setView(new Date(base.getFullYear(), base.getMonth(), 1));
    setFocusIso(selected || todayIso);
    setClosing(false);
    place();
    setOpen(true);
  };

  const close = useCallback((refocus = true) => {
    if (!open) return;
    if (prefersReducedMotion()) setOpen(false);
    else setClosing(true);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }, [open]);

  const pick = (iso: string) => {
    onChange(iso);
    close();
  };

  const moveMonth = (delta: number) => {
    setView(v => new Date(v.getFullYear(), v.getMonth() + delta, 1));
    setAnimKey(k => k + 1);
  };

  // Mueve el día enfocado (y el mes si se sale)
  const moveFocus = (days: number, months = 0) => {
    const d = fromIso(focusIso);
    const next = months ? new Date(d.getFullYear(), d.getMonth() + months, Math.min(d.getDate(), 28)) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
    const nextIso = toIso(next);
    setFocusIso(nextIso);
    if (next.getMonth() !== month || next.getFullYear() !== year) {
      setView(new Date(next.getFullYear(), next.getMonth(), 1));
      setAnimKey(k => k + 1);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onMove = () => place();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  // Clic fuera (los menús de mes/año viven aparte, cuentan como "dentro")
  useEffect(() => {
    if (!open || closing) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target) || target.closest?.('.ui-select-menu')) return;
      close(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, closing, close]);

  // Foco en el día al abrir y al moverse con el teclado
  useLayoutEffect(() => {
    if (!open || closing) return;
    const panel = panelRef.current;
    if (!panel || (document.activeElement && panel.contains(document.activeElement) && !gridRef.current?.contains(document.activeElement))) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-iso="${focusIso}"]`)?.focus({ preventScroll: true });
  }, [open, closing, focusIso, view]);

  const handleGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const map: Record<string, () => void> = {
      ArrowLeft: () => moveFocus(-1),
      ArrowRight: () => moveFocus(1),
      ArrowUp: () => moveFocus(-7),
      ArrowDown: () => moveFocus(7),
      PageUp: () => moveFocus(0, -1),
      PageDown: () => moveFocus(0, 1),
      Home: () => moveFocus(-((fromIso(focusIso).getDay() + 6) % 7)),
      End: () => moveFocus(6 - ((fromIso(focusIso).getDay() + 6) % 7))
    };
    if (map[e.key]) {
      e.preventDefault();
      map[e.key]();
    }
  };

  const years = useMemo(() => {
    const list: number[] = [];
    for (let y = lastYear; y >= firstYear; y--) list.push(y);
    if (!list.includes(year)) list.push(year);
    return list;
  }, [firstYear, lastYear, year]);

  const panel =
    open && placement
      ? createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="false"
            aria-labelledby={labelId}
            data-closing={closing || undefined}
            className="ui-pop ui-date-panel no-print"
            style={{ top: placement.top, bottom: placement.bottom, left: placement.left, '--pop-origin': placement.origin } as CSSProperties}
            onAnimationEnd={e => {
              if (closing && e.target === e.currentTarget) {
                setClosing(false);
                setOpen(false);
              }
            }}
            onKeyDown={e => {
              if (e.key === 'Escape' && !e.defaultPrevented) {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          >
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => moveMonth(-1)} aria-label="Mes anterior" className="ui-date-nav">
                <ChevronLeft className="size-[18px]" strokeWidth={2.2} aria-hidden="true" />
              </button>
              <span id={labelId} className="sr-only">
                {MONTHS[month]} {year}
              </span>
              <Select
                value={month}
                onChange={e => {
                  setView(new Date(year, Number(e.target.value), 1));
                  setAnimKey(k => k + 1);
                }}
                aria-label="Mes"
                className="min-h-9 flex-1 rounded-lg border border-transparent px-2 text-sm font-extrabold text-ink hover:bg-soft"
              >
                {MONTHS.map((m, i) => (
                  <option key={m} value={i}>{m}</option>
                ))}
              </Select>
              <Select
                value={year}
                onChange={e => {
                  setView(new Date(Number(e.target.value), month, 1));
                  setAnimKey(k => k + 1);
                }}
                aria-label="Año"
                className="min-h-9 rounded-lg border border-transparent px-2 text-sm font-extrabold text-ink hover:bg-soft"
              >
                {years.map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </Select>
              <button type="button" onClick={() => moveMonth(1)} aria-label="Mes siguiente" className="ui-date-nav">
                <ChevronRight className="size-[18px]" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-2 grid grid-cols-7 text-center text-[11px] font-extrabold uppercase tracking-wide text-muted" aria-hidden="true">
              {WEEKDAYS.map(d => (
                <span key={d} className="py-1">{d}</span>
              ))}
            </div>
            <div ref={gridRef} role="grid" aria-labelledby={labelId} onKeyDown={handleGridKey} key={animKey}>
              {weeks.map((week, w) => (
                <div key={w} role="row" className="ui-pop-item grid grid-cols-7" style={revealDelay(w, 50, 300)}>
                  {week.map((iso, i) =>
                    iso ? (
                      <button
                        key={iso}
                        type="button"
                        role="gridcell"
                        data-iso={iso}
                        tabIndex={iso === focusIso ? 0 : -1}
                        aria-selected={iso === selected}
                        aria-current={iso === todayIso ? 'date' : undefined}
                        onClick={() => pick(iso)}
                        className="ui-date-day"
                      >
                        {Number(iso.slice(8))}
                      </button>
                    ) : (
                      <span key={`e-${w}-${i}`} className="h-10" aria-hidden="true" />
                    )
                  )}
                </div>
              ))}
            </div>

            <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
              <button type="button" onClick={() => pick(todayIso)} className="ui-date-link">
                Hoy
              </button>
              {!required && selected && (
                <button type="button" onClick={() => pick('')} className="ui-date-link text-muted">
                  Borrar
                </button>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <span className="relative block">
      <button
        ref={triggerRef}
        type="button"
        id={id}
        aria-haspopup="dialog"
        aria-expanded={open && !closing}
        aria-label={ariaLabel}
        onClick={() => (open && !closing ? close() : openPicker())}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || (e.altKey && e.key === 'ArrowDown')) {
            e.preventDefault();
            openPicker();
          }
        }}
        className={`ui-select-trigger ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate text-left ${selected ? '' : 'text-slate-400'}`}>
          {selected ? formatShortDate(selected) : placeholder}
        </span>
        <CalendarDays ref={iconRef} className="size-[18px] shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
      </button>
      {/* Para que el formulario siga pidiendo la fecha si es obligatoria */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={selected}
          onChange={() => undefined}
          onFocus={() => triggerRef.current?.focus()}
          className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0"
        />
      )}
      {panel}
    </span>
  );
};
