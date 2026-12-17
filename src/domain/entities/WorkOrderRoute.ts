/**
 * Renglón de la hoja de ruta de una orden: qué operación se hace, con qué
 * máquina o herramienta, cómo se mide, cuánto tarda y quién la hace.
 * Se guarda en Firestore dentro de workOrders/{id}.route.
 */
export interface RouteStep {
  operation: string;
  machine: string;
  measuring: string;
  time: string;
  operator: string;
}

export const ROUTE_DEFAULT_ROWS = 5;
export const ROUTE_MIN_ROWS = 1;
export const ROUTE_MAX_ROWS = 30;
/** Largo máximo de cada celda (evita documentos enormes por error de pegado) */
export const ROUTE_CELL_MAX_LENGTH = 300;

export const ROUTE_FIELDS: (keyof RouteStep)[] = ['operation', 'machine', 'measuring', 'time', 'operator'];

export const emptyRouteStep = (): RouteStep => ({
  operation: '',
  machine: '',
  measuring: '',
  time: '',
  operator: ''
});

export const isRouteStepEmpty = (step: RouteStep): boolean =>
  ROUTE_FIELDS.every(field => step[field].trim() === '');

export const clampRouteRows = (value: number): number =>
  Math.min(ROUTE_MAX_ROWS, Math.max(ROUTE_MIN_ROWS, Math.round(value) || ROUTE_MIN_ROWS));

/** Lee la ruta guardada en Firestore; ignora valores que no sean texto. */
export const parseRoute = (raw: unknown): RouteStep[] => {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, ROUTE_MAX_ROWS).map(item => {
    const step = emptyRouteStep();
    if (item && typeof item === 'object') {
      for (const field of ROUTE_FIELDS) {
        const value = (item as Record<string, unknown>)[field];
        if (typeof value === 'string') step[field] = value.slice(0, ROUTE_CELL_MAX_LENGTH);
      }
    }
    return step;
  });
};
