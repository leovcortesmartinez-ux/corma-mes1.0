import type { Priority, WorkOrder } from '../../domain/entities/WorkOrder';

/**
 * Búsqueda, filtros y orden del tablero de Producción.
 * Todo se calcula en el navegador sobre las órdenes ya cargadas:
 * no hace consultas nuevas ni escribe en Firestore.
 */

export type AttachmentFilter = 'todas' | 'con' | 'sin';
export type ProductionSort = 'atrasadas' | 'prioridad-desc' | 'prioridad-asc';

/** Valor especial del filtro de operadores: órdenes sin nadie asignado */
export const UNASSIGNED_OPERATOR = '__sin_operador__';

export interface ProductionFilterState {
  text: string;
  priorities: Priority[];
  operators: string[];
  attachments: AttachmentFilter;
  sort: ProductionSort;
}

export const PRIORITY_OPTIONS: { value: Priority; label: string }[] = [
  { value: 'Critica', label: 'Crítica' },
  { value: 'Alta', label: 'Alta' },
  { value: 'Media', label: 'Media' },
  { value: 'Baja', label: 'Baja' }
];

export const SORT_OPTIONS: { value: ProductionSort; label: string }[] = [
  { value: 'atrasadas', label: 'Retrasadas primero' },
  { value: 'prioridad-desc', label: 'Prioridad alta a baja' },
  { value: 'prioridad-asc', label: 'Prioridad baja a alta' }
];

export const DEFAULT_PRODUCTION_FILTERS: ProductionFilterState = {
  text: '',
  priorities: [],
  operators: [],
  attachments: 'todas',
  sort: 'atrasadas'
};

const PRIORITY_RANK: Record<Priority, number> = { Critica: 4, Alta: 3, Media: 2, Baja: 1 };

/** Minúsculas y sin acentos, para que "cotizacion" encuentre "Cotización" */
export const normalizeSearch = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Número de filtros activos (sin contar el texto ni el orden) */
export const countActiveFilters = (f: ProductionFilterState): number =>
  (f.priorities.length > 0 ? 1 : 0) + (f.operators.length > 0 ? 1 : 0) + (f.attachments !== 'todas' ? 1 : 0);

export const hasActiveFilters = (f: ProductionFilterState): boolean =>
  normalizeSearch(f.text) !== '' || countActiveFilters(f) > 0;

const matchesText = (wo: WorkOrder, words: string[]): boolean => {
  if (words.length === 0) return true;
  const haystack = normalizeSearch(
    [wo.partName, wo.folio, wo.id, wo.client, wo.materialType].filter(Boolean).join(' ')
  );
  // Cada palabra escrita debe aparecer en alguno de los campos (ej. "acero cotizacion 190")
  return words.every(w => haystack.includes(w));
};

const matchesOperators = (wo: WorkOrder, operators: string[]): boolean => {
  if (operators.length === 0) return true;
  if (operators.includes(UNASSIGNED_OPERATOR) && wo.assignedOperators.length === 0) return true;
  return wo.assignedOperators.some(op => operators.includes(op));
};

const matchesAttachments = (wo: WorkOrder, mode: AttachmentFilter): boolean => {
  if (mode === 'con') return wo.attachments.length > 0;
  if (mode === 'sin') return wo.attachments.length === 0;
  return true;
};

/**
 * Una orden está retrasada si su fecha de entrega ya pasó: exactamente el mismo
 * criterio con el que la tarjeta muestra "Trabajo retrasado", en TODAS las
 * columnas (Inspección incluida; antes se excluía y ahí no subían arriba).
 */
export const isDelayed = (wo: WorkOrder, today: string): boolean =>
  !!wo.dueDate && wo.dueDate < today;

/** Desempate: entrega más próxima primero (sin fecha al final) y luego folio */
const tieBreak = (a: WorkOrder, b: WorkOrder): number => {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  return a.folio.localeCompare(b.folio, 'es', { numeric: true, sensitivity: 'base' });
};

export const filterAndSortOrders = (
  orders: WorkOrder[],
  f: ProductionFilterState,
  today: string
): WorkOrder[] => {
  const words = normalizeSearch(f.text).split(/\s+/).filter(Boolean);

  const filtered = orders.filter(
    wo =>
      matchesText(wo, words) &&
      (f.priorities.length === 0 || f.priorities.includes(wo.priority)) &&
      matchesOperators(wo, f.operators) &&
      matchesAttachments(wo, f.attachments)
  );

  const rank = (wo: WorkOrder) => PRIORITY_RANK[wo.priority] ?? 0;

  return filtered.sort((a, b) => {
    let diff = 0;
    if (f.sort === 'atrasadas') {
      // Orden de siempre: las retrasadas arriba y después la prioridad más alta
      diff = Number(isDelayed(b, today)) - Number(isDelayed(a, today)) || rank(b) - rank(a);
    } else if (f.sort === 'prioridad-desc') {
      diff = rank(b) - rank(a);
    } else {
      diff = rank(a) - rank(b);
    }
    return diff || tieBreak(a, b);
  });
};
