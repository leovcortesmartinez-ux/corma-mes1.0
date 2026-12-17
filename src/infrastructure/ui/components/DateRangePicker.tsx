import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Selector de rango de fechas en un solo calendario (estilo vuelos/hoteles).
 * - Primer toque: fecha inicial. Segundo toque: fecha final.
 * - Si el segundo día es anterior al primero, se acomodan solas (la más próxima va primero).
 * - Un tercer toque empieza un rango nuevo.
 * - Los días intermedios se iluminan; en PC se ve una vista previa al pasar el mouse.
 * Trabaja con cadenas 'AAAA-MM-DD' (mismo formato que <input type="date">).
 */

const WEEKDAYS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];
const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const toIso = (y: number, m: number, d: number) =>
  `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const parseIso = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m: m - 1, d };
};

export const formatShortDate = (iso: string) => {
  if (!iso) return '';
  const { y, m, d } = parseIso(iso);
  return `${d} ${MONTHS_SHORT[m]} ${y}`;
};

const daysBetween = (a: string, b: string) =>
  Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000) + 1;

interface DateRangePickerProps {
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
}

export const DateRangePicker = ({ start, end, onChange }: DateRangePickerProps) => {
  const initial = start ? parseIso(start) : { y: new Date().getFullYear(), m: new Date().getMonth(), d: 1 };
  const [viewYear, setViewYear] = useState(initial.y);
  const [viewMonth, setViewMonth] = useState(initial.m);
  const [hovered, setHovered] = useState<string | null>(null);

  const todayIso = (() => {
    const t = new Date();
    return toIso(t.getFullYear(), t.getMonth(), t.getDate());
  })();

  // Celdas del mes (semana empieza en lunes)
  const cells = useMemo(() => {
    const firstWeekday = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const list: (string | null)[] = Array.from({ length: firstWeekday }, () => null);
    for (let d = 1; d <= daysInMonth; d++) list.push(toIso(viewYear, viewMonth, d));
    // Siempre 6 semanas (42 celdas): el modal no cambia de alto al cambiar de mes
    while (list.length < 42) list.push(null);
    return list;
  }, [viewYear, viewMonth]);

  const moveMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const pick = (iso: string) => {
    if (!start || (start && end)) {
      onChange(iso, '');
      return;
    }
    // Segundo toque: la fecha más próxima queda como inicial
    if (iso < start) onChange(iso, start);
    else onChange(start, iso);
  };

  // Rango a iluminar (incluye la vista previa mientras se elige la segunda fecha)
  const previewEnd = start && !end && hovered ? hovered : end;
  const [rangeFrom, rangeTo] =
    start && previewEnd ? (previewEnd < start ? [previewEnd, start] : [start, previewEnd]) : [start, start];

  const summary =
    start && end
      ? `Del ${formatShortDate(start)} al ${formatShortDate(end)} · ${daysBetween(start, end)} ${daysBetween(start, end) === 1 ? 'día' : 'días'}`
      : start
      ? `Inicio: ${formatShortDate(start)} · toca la fecha final`
      : 'Toca la fecha inicial y después la final';

  return (
    <div className="rounded-xl border border-gray-300 bg-white p-3 select-none" onMouseLeave={() => setHovered(null)}>
      <div className="mb-2 grid grid-cols-2 gap-2">
        <div className={`rounded-lg border px-3 py-2 ${start && !end ? 'border-orange-500 ring-2 ring-orange-500/20' : 'border-gray-200'}`}>
          <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">Fecha inicial</span>
          <span className="block text-sm font-extrabold text-slate-900">{start ? formatShortDate(start) : '—'}</span>
        </div>
        <div className={`rounded-lg border px-3 py-2 ${!start || end ? 'border-gray-200' : 'border-orange-500 ring-2 ring-orange-500/20'}`}>
          <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">Fecha final</span>
          <span className="block text-sm font-extrabold text-slate-900">{end ? formatShortDate(end) : '—'}</span>
        </div>
      </div>

      <div className="flex items-center justify-between py-1">
        <button
          type="button"
          onClick={() => moveMonth(-1)}
          aria-label="Mes anterior"
          className="grid size-10 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
        >
          <ChevronLeft className="size-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
        <span className="text-sm font-extrabold text-slate-900">
          {MONTHS[viewMonth]} {viewYear}
        </span>
        <button
          type="button"
          onClick={() => moveMonth(1)}
          aria-label="Mes siguiente"
          className="grid size-10 place-items-center rounded-full text-slate-600 hover:bg-slate-100"
        >
          <ChevronRight className="size-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      <div className="grid grid-cols-7 text-center text-[11px] font-bold uppercase text-slate-400">
        {WEEKDAYS.map(w => (
          <span key={w} className="py-1">{w}</span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-1" role="grid" aria-label={`${MONTHS[viewMonth]} ${viewYear}`}>
        {cells.map((iso, idx) => {
          if (!iso) return <span key={`e-${idx}`} className="h-10" aria-hidden="true" />;
          const isStart = iso === rangeFrom && !!start;
          const isEnd = iso === rangeTo && !!start && !!previewEnd;
          const inRange = !!start && !!previewEnd && iso > rangeFrom && iso < rangeTo;
          const isEdge = isStart || isEnd;
          const hasBand = !!start && !!previewEnd && rangeFrom !== rangeTo && (inRange || isEdge);
          const col = idx % 7;
          // La banda va de centro a centro: empieza en el círculo inicial y termina
          // exactamente en el círculo final (no se pasa del día elegido).
          const bandLeft = isStart ? 'left-1/2' : 'left-0';
          const bandRight = isEnd ? 'right-1/2' : 'right-0';
          const roundL = !isStart && col === 0 ? 'rounded-l-full' : '';
          const roundR = !isEnd && col === 6 ? 'rounded-r-full' : '';
          return (
            <div key={iso} className="relative flex h-10 items-center justify-center">
              {hasBand && (
                <span
                  aria-hidden="true"
                  className={`absolute inset-y-0 ${bandLeft} ${bandRight} ${roundL} ${roundR} bg-orange-100`}
                />
              )}
              <button
                type="button"
                onClick={() => pick(iso)}
                onMouseEnter={() => setHovered(iso)}
                aria-pressed={isEdge || inRange}
                aria-label={formatShortDate(iso)}
                className={`relative grid size-10 place-items-center rounded-full text-sm font-bold transition-colors ${
                  isEdge
                    ? 'bg-orange-600 text-white shadow-sm'
                    : inRange
                    ? 'text-orange-900 hover:bg-orange-200'
                    : iso === todayIso
                    ? 'text-orange-700 ring-1 ring-orange-300 hover:bg-slate-100'
                    : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                {parseIso(iso).d}
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-gray-100 pt-2">
        <span className="text-xs font-semibold text-slate-600" aria-live="polite">{summary}</span>
        {(start || end) && (
          <button
            type="button"
            onClick={() => onChange('', '')}
            className="min-h-9 shrink-0 rounded-lg px-2.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
          >
            Limpiar
          </button>
        )}
      </div>
    </div>
  );
};
