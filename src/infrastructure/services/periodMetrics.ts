import { doc, increment, serverTimestamp, type Transaction } from 'firebase/firestore';
import { db } from '../database/firebase';

/**
 * Métricas por periodo (mes).
 *
 * Cada mes tiene un documento `metrics_monthly/{AAAA-MM}` con contadores que se
 * suman DENTRO de la misma transacción que la operación que los provoca
 * (préstamo, consumo, paro de máquina, orden terminada...). Así el Panel puede
 * mostrar lo que pasó en un mes cerrado con una sola lectura y sin depender del
 * estado en tiempo real.
 *
 * Los contadores solo se mueven cuando algo cambia de estado de verdad (una
 * máquina que pasa de OPERATIVA a PARADA, un artículo que cae bajo su mínimo),
 * por lo que un doble clic o una edición sin cambios no suma dos veces.
 */

export const METRICS_COLLECTION = 'metrics_monthly';
export const STOCK_ALERTS_COLLECTION = 'stock_alerts';

export interface ItemCounter {
  code: string;
  description: string;
}

export interface ConsumptionCounter extends ItemCounter {
  unit: string;
  /** Unidades consumidas en el mes */
  cantidad: number;
  /** Número de registros de consumo */
  movimientos: number;
}

/** Herramientas consumidas: unidades dadas de baja (rotas o al llegar a 0%) y desgaste acumulado */
export interface ToolConsumptionCounter extends ItemCounter {
  /** Unidades que se dieron de baja en el mes */
  unidades: number;
  /** Suma de % de vida útil descontada en el mes */
  desgaste: number;
}

export interface StockAlertCounter extends ItemCounter {
  category: string;
  alertas: number;
}

export interface MachineCounter extends ItemCounter {
  paros: number;
  /** Minutos parada dentro de este mes (de paros ya reanudados) */
  minutos: number;
}

/**
 * Ajustes manuales hechos desde Control ("Control manual de datos").
 * Cada valor es la DIFERENCIA que se suma a lo que el sistema cuenta solo,
 * para que en el mes en curso los movimientos nuevos se sigan sumando.
 */
export interface MonthlyAdjustments {
  piezasEntregadas?: number;
  prestamos?: number;
  parosMaquina?: number;
  minutosParados?: number;
  alertasStock?: number;
  /** Puntos de eficiencia por operador (id de la cuenta) */
  eficiencia?: Record<string, number>;
}

export interface MonthlyMetrics {
  year: number;
  month: number; // 0 - 11
  piezasEntregadas?: number;
  ordenesTerminadas?: number;
  prestamos?: number;
  devoluciones?: number;
  herramientasRotas?: number;
  parosMaquina?: number;
  minutosParados?: number;
  alertasStock?: number;
  consumoPorArticulo?: Record<string, ConsumptionCounter>;
  herramientasConsumidas?: Record<string, ToolConsumptionCounter>;
  alertasPorArticulo?: Record<string, StockAlertCounter>;
  parosPorMaquina?: Record<string, MachineCounter>;
  ajustes?: MonthlyAdjustments;
}

export const monthKeyOf = (year: number, month: number): string =>
  `${year}-${String(month + 1).padStart(2, '0')}`;

export const monthKeyFromDate = (date: Date): string =>
  monthKeyOf(date.getFullYear(), date.getMonth());

export const monthStart = (year: number, month: number): number =>
  new Date(year, month, 1).getTime();

export const monthEnd = (year: number, month: number): number =>
  new Date(year, month + 1, 1).getTime();

/**
 * Reparte un intervalo [from, to) entre los meses que toca, en minutos enteros.
 * Un paro del 28 de noviembre al 2 de diciembre suma minutos a ambos meses.
 */
export const splitMinutesByMonth = (
  from: number,
  to: number
): { year: number; month: number; minutes: number }[] => {
  if (!(to > from)) return [];
  const parts: { year: number; month: number; minutes: number }[] = [];
  const cursor = new Date(from);
  let year = cursor.getFullYear();
  let month = cursor.getMonth();
  let segmentStart = from;
  while (segmentStart < to) {
    const segmentEnd = Math.min(to, monthEnd(year, month));
    const minutes = Math.round((segmentEnd - segmentStart) / 60000);
    if (minutes > 0) parts.push({ year, month, minutes });
    segmentStart = segmentEnd;
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }
  return parts;
};

/** Minutos de [from, to) que caen dentro del mes indicado. */
export const overlapMinutes = (from: number, to: number, year: number, month: number): number => {
  const start = Math.max(from, monthStart(year, month));
  const end = Math.min(to, monthEnd(year, month));
  return end > start ? Math.round((end - start) / 60000) : 0;
};

// ───────────────────────── Escrituras dentro de una transacción ─────────────────────────

const monthRef = (date: Date) => doc(db, METRICS_COLLECTION, monthKeyFromDate(date));

/** Mapas anidados: Firestore suma con increment() dentro de set(..., { merge: true }). */
export type MetricsPatch = Record<string, unknown>;

const basePatch = (date: Date): MetricsPatch => ({
  year: date.getFullYear(),
  month: date.getMonth(),
  updatedAt: serverTimestamp()
});

/** Suma un parche de contadores al mes de `date`. Solo escribe (no lee), apto para transacciones. */
export const addToMonth = (tx: Transaction, date: Date, patch: MetricsPatch): void => {
  tx.set(monthRef(date), { ...basePatch(date), ...patch }, { merge: true });
};

/** Suma a un mes concreto (se usa al repartir minutos de paro entre meses). */
export const addToMonthOf = (
  tx: Transaction,
  year: number,
  month: number,
  patch: MetricsPatch
): void => {
  tx.set(
    doc(db, METRICS_COLLECTION, monthKeyOf(year, month)),
    { year, month, updatedAt: serverTimestamp(), ...patch },
    { merge: true }
  );
};

export const inc = (n = 1) => increment(n);
