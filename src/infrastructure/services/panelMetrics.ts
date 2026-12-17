import type { WorkOrder } from '../../domain/entities/WorkOrder';
import type { InventoryItem } from '../../domain/entities/InventoryItem';
import type { User } from '../../domain/entities/User';
import type { SystemLogEntry } from './systemLogger';
import { overlapMinutes, type MonthlyAdjustments, type MonthlyMetrics } from './periodMetrics';

/**
 * Cálculos del Panel que también usa "Control manual de datos" para saber
 * cuánto marca hoy cada indicador antes de ajustarlo.
 *
 * Los ajustes manuales se guardan como DIFERENCIA (metrics_monthly/{mes}.ajustes):
 * si el Panel contaba 12 préstamos y el Administrador escribe 10, se guarda -2.
 * Así, en el mes en curso, lo que pase después se sigue sumando de forma normal.
 */

export interface OperatorMetric {
  id: string;
  name: string;
  avanzados: number;
  terminados: number;
  herramientasOk: number;
  matReg: number;
  rotas: number;
  /** Eficiencia confirmada (sin borradores por aprobar) */
  efficiency: number;
  /** Puntos de tareas borrador que aún no aprueba un administrador */
  pendingPoints: number;
  /** Lo que subiría la eficiencia si se aprueban (ya topado a 100 %) */
  pendingEfficiency: number;
}

const adj = (m: MonthlyMetrics | null | undefined, key: keyof Omit<MonthlyAdjustments, 'eficiencia'>): number => {
  const v = m?.ajustes?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

const numOr0 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Préstamos, paros y alertas del mes con el ajuste manual aplicado (nunca negativos). */
export const adjustedCounters = (m: MonthlyMetrics | null | undefined) => ({
  prestamos: Math.max(0, numOr0(m?.prestamos) + adj(m, 'prestamos')),
  parosMaquina: Math.max(0, numOr0(m?.parosMaquina) + adj(m, 'parosMaquina')),
  alertasStock: Math.max(0, numOr0(m?.alertasStock) + adj(m, 'alertasStock'))
});

/** Minutos que se suman (o restan) a las horas paradas calculadas. */
export const downtimeAdjustment = (list: (MonthlyMetrics | null | undefined)[]): number =>
  list.reduce((sum, m) => sum + adj(m, 'minutosParados'), 0);

/** Puntos de eficiencia ajustados por operador, sumando varios meses (PDF por rango). */
export const efficiencyAdjustmentsOf = (list: (MonthlyMetrics | null | undefined)[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const m of list) {
    for (const [id, v] of Object.entries(m?.ajustes?.eficiencia ?? {})) {
      if (typeof v === 'number' && Number.isFinite(v)) out[id] = (out[id] ?? 0) + v;
    }
  }
  return out;
};

export const isFinishLog = (l: SystemLogEntry) => l.module === 'KANBAN' && l.action === 'TERMINAR TRABAJO';
/** Tarea interna terminada (limpieza, afilado…): da puntos, pero no son piezas entregadas */
export const isTaskFinishLog = (l: SystemLogEntry) => l.module === 'KANBAN' && l.action === 'TERMINAR TAREA';

/**
 * Orden a la que se refiere un registro "TERMINAR TRABAJO".
 * Los registros nuevos guardan el id; los anteriores solo traen el texto
 * "trabajo: <pieza> (Cliente: ...)", así que se busca el nombre exacto.
 */
export const findFinishedOrder = (log: SystemLogEntry, orders: WorkOrder[]): WorkOrder | undefined => {
  if (log.workOrderId) return orders.find(wo => wo.id === log.workOrderId);
  const detail = log.detail.toLowerCase();
  return orders.find(
    wo => wo.status === 'Terminada' && detail.includes(`trabajo: ${wo.partName.toLowerCase()} (`)
  );
};

/** Piezas que entregó un registro de orden terminada. */
export const piecesOfFinishLog = (log: SystemLogEntry, orders: WorkOrder[]): number => {
  if (typeof log.quantity === 'number') return log.quantity;
  const order = findFinishedOrder(log, orders);
  return order ? Number(order.quantity || 1) : 1;
};

export const sumPieces = (logs: SystemLogEntry[], orders: WorkOrder[]) =>
  logs.filter(isFinishLog).reduce((sum, log) => sum + piecesOfFinishLog(log, orders), 0);

/**
 * Piezas de un mes: si los contadores del mes cubren todas las órdenes cerradas
 * (se guardan en la misma transacción que el cierre) se usan; si no, se suman los registros.
 */
export const rawPiecesForMonth = (
  monthlyDoc: MonthlyMetrics | null | undefined,
  monthLogs: SystemLogEntry[],
  orders: WorkOrder[]
): number => {
  const finishCount = monthLogs.filter(isFinishLog).length;
  if (
    monthlyDoc &&
    typeof monthlyDoc.piezasEntregadas === 'number' &&
    (monthlyDoc.ordenesTerminadas ?? 0) >= finishCount
  ) {
    return monthlyDoc.piezasEntregadas;
  }
  return sumPieces(monthLogs, orders);
};

export const formatHours = (minutes: number): string => {
  if (minutes <= 0) return '0 h';
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`;
};

/** Suma los contadores de varios meses (para el PDF por rango). */
export const mergeMonthly = (list: MonthlyMetrics[]): MonthlyMetrics => {
  const out: MonthlyMetrics = {
    year: 0, month: 0, piezasEntregadas: 0, ordenesTerminadas: 0, prestamos: 0, devoluciones: 0,
    herramientasRotas: 0, parosMaquina: 0, minutosParados: 0, alertasStock: 0,
    consumoPorArticulo: {}, alertasPorArticulo: {}, parosPorMaquina: {}, herramientasConsumidas: {}
  };
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  for (const m of list) {
    // Préstamos, paros y alertas ya con el ajuste manual de Control
    const counters = adjustedCounters(m);
    out.piezasEntregadas! += num(m.piezasEntregadas);
    out.ordenesTerminadas! += num(m.ordenesTerminadas);
    out.prestamos! += counters.prestamos;
    out.devoluciones! += num(m.devoluciones);
    out.herramientasRotas! += num(m.herramientasRotas);
    out.parosMaquina! += counters.parosMaquina;
    out.minutosParados! += num(m.minutosParados);
    out.alertasStock! += counters.alertasStock;
    for (const [id, c] of Object.entries(m.consumoPorArticulo ?? {})) {
      const prev = out.consumoPorArticulo![id];
      out.consumoPorArticulo![id] = {
        ...c,
        cantidad: num(prev?.cantidad) + num(c.cantidad),
        movimientos: num(prev?.movimientos) + num(c.movimientos)
      };
    }
    for (const [id, c] of Object.entries(m.herramientasConsumidas ?? {})) {
      const prev = out.herramientasConsumidas![id];
      out.herramientasConsumidas![id] = {
        ...c,
        unidades: num(prev?.unidades) + num(c.unidades),
        desgaste: num(prev?.desgaste) + num(c.desgaste)
      };
    }
    for (const [id, c] of Object.entries(m.alertasPorArticulo ?? {})) {
      const prev = out.alertasPorArticulo![id];
      out.alertasPorArticulo![id] = { ...c, alertas: num(prev?.alertas) + num(c.alertas) };
    }
    for (const [id, c] of Object.entries(m.parosPorMaquina ?? {})) {
      const prev = out.parosPorMaquina![id];
      out.parosPorMaquina![id] = {
        ...c,
        paros: num(prev?.paros) + num(c.paros),
        minutos: num(prev?.minutos) + num(c.minutos)
      };
    }
  }
  return out;
};

export interface MachineDowntimeRow {
  id: string;
  label: string;
  paros: number;
  minutos: number;
  ongoing: boolean;
}

/**
 * Paros por máquina en un periodo: lo guardado en los contadores del mes más,
 * para las máquinas que siguen paradas hoy, los minutos que van dentro del periodo.
 */
export const machineDowntimeFor = (
  monthlyList: MonthlyMetrics[],
  inventory: InventoryItem[],
  from: number,
  to: number,
  months: { year: number; month: number }[]
): MachineDowntimeRow[] => {
  const merged = mergeMonthly(monthlyList);
  const rows = new Map<string, MachineDowntimeRow>();
  for (const [id, c] of Object.entries(merged.parosPorMaquina ?? {})) {
    rows.set(id, {
      id,
      label: `${c.code ?? ''} ${c.description ?? ''}`.trim() || id,
      paros: c.paros ?? 0,
      minutos: c.minutos ?? 0,
      ongoing: false
    });
  }
  const now = Date.now();
  for (const item of inventory) {
    const since = item.stoppedSince;
    if (item.category !== 'Máquinas' || item.status !== 'PARADA' || typeof since !== 'number') continue;
    if (since >= to) continue;
    const extra = months.reduce(
      (sum, m) => sum + overlapMinutes(since, Math.min(now, to), m.year, m.month),
      0
    );
    if (extra <= 0 && since < from) continue;
    const prev = rows.get(item.id);
    rows.set(item.id, {
      id: item.id,
      label: prev?.label ?? `${item.code} ${item.description}`.trim(),
      paros: prev?.paros ?? 0,
      minutos: (prev?.minutos ?? 0) + Math.max(0, extra),
      ongoing: true
    });
  }
  return [...rows.values()].sort((a, b) => b.minutos - a.minutos || b.paros - a.paros);
};

/** Piezas entregadas del mes con el ajuste manual de Control. */
export const piecesForMonth = (
  monthlyDoc: MonthlyMetrics | null | undefined,
  monthLogs: SystemLogEntry[],
  orders: WorkOrder[]
): number => Math.max(0, rawPiecesForMonth(monthlyDoc, monthLogs, orders) + adj(monthlyDoc, 'piezasEntregadas'));

export const computeOperatorMetrics = (
  logsSource: SystemLogEntry[],
  users: User[],
  workOrders: WorkOrder[],
  /** Ajustes manuales de Control: puntos que se suman a la eficiencia de cada operador */
  efficiencyAdjustments: Record<string, number> = {}
): OperatorMetric[] => {
  const operatorsList = users.filter(u => u.role === 'Operador');
  // Tareas borrador sin aprobar: sus puntos se muestran aparte (provisionales)
  const draftIds = new Set(workOrders.filter(wo => wo.isDraft).map(wo => wo.id));
  const isDraftLog = (l: SystemLogEntry) => !!l.workOrderId && draftIds.has(l.workOrderId);

  return operatorsList
    .map(op => {
      const nameLower = op.name.trim().toLowerCase();

      const isMe = (name: string) => name.trim().toLowerCase() === nameLower;

      // Avances: los registros nuevos dicen a qué operadores asignados les toca
      // el punto y cuántos puntos dan (0 si la etapa ya se había contado).
      // Los anteriores no lo dicen: cuentan para quien movió la orden.
      const myAdvances = logsSource.filter(l => {
        if (l.module !== 'KANBAN' || l.action !== 'AVANZAR') return false;
        if (Array.isArray(l.operators)) return (l.points ?? 0) > 0 && l.operators.some(isMe);
        return isMe(l.operator);
      });
      const avanzados = myAdvances.filter(l => !isDraftLog(l)).length;
      const pendingPoints = myAdvances.filter(isDraftLog).length;

      // Cuenta para los operadores asignados a ESA orden (la cierre quien la cierre)
      const terminados = logsSource.filter(l => {
        if (!isFinishLog(l) && !isTaskFinishLog(l)) return false;
        if (isMe(l.operator)) return true;
        const assigned = l.operators ?? findFinishedOrder(l, workOrders)?.assignedOperators ?? [];
        return assigned.some(isMe);
      }).length;

      const herramientasOk = logsSource.filter(
        l =>
          l.module === 'HERRAMIENTAS' &&
          l.action.includes('CHECK-IN') &&
          l.operator.trim().toLowerCase() === nameLower &&
          l.detail.toLowerCase().includes('estado: ok')
      ).length;

      const rotas = logsSource.filter(
        l =>
          l.module === 'HERRAMIENTAS' &&
          l.action.includes('CHECK-IN') &&
          l.operator.trim().toLowerCase() === nameLower &&
          l.detail.toLowerCase().includes('estado: rota')
      ).length;

      const matReg = logsSource.filter(
        l =>
          l.module === 'INVENTARIO' &&
          l.action === 'CONSUMO MATERIAL' &&
          (l.detail.trim().toLowerCase().startsWith(nameLower) ||
            l.operator.trim().toLowerCase() === nameLower)
      ).length;

      const rawEfficiency =
        avanzados * 1 +
        terminados * 5 +
        herramientasOk * 1 +
        matReg * 1 -
        rotas * 5;

      // Puntos → % visible: se topa entre 0 y 100 y luego se aplica el ajuste de Control
      const toPercent = (points: number) =>
        Math.min(100, Math.max(0, Math.min(100, Math.max(0, points)) + (efficiencyAdjustments[op.id] ?? 0)));
      const efficiency = toPercent(rawEfficiency);
      // Lo que REALMENTE subiría al aprobar: si el operador trae saldo negativo
      // (herramientas rotas o un ajuste de Control), los borradores primero lo cubren
      const pendingEfficiency = Math.max(0, toPercent(rawEfficiency + pendingPoints) - efficiency);

      return {
        id: op.id,
        name: op.name,
        avanzados,
        terminados,
        herramientasOk,
        matReg,
        rotas,
        efficiency,
        pendingPoints,
        pendingEfficiency
      };
    })
    .sort(
      (a, b) =>
        b.efficiency - a.efficiency ||
        b.terminados - a.terminados ||
        b.avanzados - a.avanzados
    );
};
