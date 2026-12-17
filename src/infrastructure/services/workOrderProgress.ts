import { db } from '../database/firebase';
import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
  type DocumentData,
  type Transaction
} from 'firebase/firestore';
import type { SystemLogEntry } from './systemLogger';

/**
 * Movimiento de órdenes en el Kanban y puntos de eficiencia.
 *
 * Reglas:
 * - Cada vez que una orden ENTRA por primera vez a una etapa (Asignado,
 *   Trabajando, Inspección) se gana 1 punto para CADA operador asignado,
 *   la mueva quien la mueva (administrador u operador).
 * - La orden guarda en `creditedStages` las etapas que ya dieron puntos.
 *   Regresarla y volverla a avanzar no vuelve a sumar: el registro queda
 *   en el historial con 0 puntos.
 * - Todo va en una transacción (orden + registros del historial), así que
 *   dos clics seguidos o dos personas a la vez no cuentan doble.
 */

export const KANBAN_STAGES = ['Pendiente', 'Asignado', 'Trabajando', 'Inspección'] as const;
export type KanbanStage = typeof KANBAN_STAGES[number];

const WORK_ORDERS = 'workOrders';
const SYSTEM_LOGS = 'system_logs';

const stringList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/**
 * Etapas que ya dieron puntos. Las órdenes creadas antes de esta regla no
 * tienen el campo: se toma como contado todo lo que ya recorrieron, para no
 * regalar puntos al regresarlas y volverlas a avanzar.
 */
export const creditedStagesOf = (data: DocumentData): string[] => {
  if (Array.isArray(data.creditedStages)) return stringList(data.creditedStages);
  if (data.status === 'Terminada') return KANBAN_STAGES.slice(1);
  const idx = KANBAN_STAGES.indexOf(data.status as KanbanStage);
  return idx > 0 ? KANBAN_STAGES.slice(1, idx + 1) : [];
};

const addLog = (tx: Transaction, now: Date, entry: Omit<SystemLogEntry, 'id' | 'timestamp' | 'month' | 'year'>) => {
  const data = Object.fromEntries(
    Object.entries({ timestamp: now.getTime(), month: now.getMonth(), year: now.getFullYear(), ...entry })
      .filter(([, v]) => v !== undefined)
  );
  tx.set(doc(collection(db, SYSTEM_LOGS)), data);
};

export interface StageMoveResult {
  status: KanbanStage;
  partName: string;
  operators: string[];
  /** Etapas nuevas que dieron punto en este movimiento */
  awardedSteps: number;
  /** Avances a etapas que ya se habían contado (0 puntos) */
  repeatedSteps: number;
}

export const moveWorkOrderStage = (params: {
  orderId: string;
  /** Etapa en la que estaba la orden en pantalla: si cambió, alguien más la movió */
  expectedStatus: string;
  target: KanbanStage;
  actor: string;
  actorRole: string;
}): Promise<StageMoveResult> =>
  runTransaction(db, async tx => {
    const ref = doc(db, WORK_ORDERS, params.orderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('La orden ya no existe.');
    const data = snap.data();
    const operators = stringList(data.assignedOperators);
    const partName = String(data.partName ?? params.orderId);

    if (data.status !== params.expectedStatus) {
      throw new Error(`Alguien más ya movió esta orden: ahora está en ${data.status}.`);
    }
    if (params.actorRole !== 'Administrador' && !operators.includes(params.actor)) {
      throw new Error('Solo el administrador o el operador asignado pueden mover esta orden.');
    }
    const from = KANBAN_STAGES.indexOf(data.status as KanbanStage);
    const to = KANBAN_STAGES.indexOf(params.target);
    if (from < 0) throw new Error('Esta orden ya está terminada.');
    if (to < 0) throw new Error('Para cerrar una orden en Inspección usa "Terminar trabajo".');
    if (from === to) {
      return { status: params.target, partName, operators, awardedSteps: 0, repeatedSteps: 0 };
    }

    const credited = new Set(creditedStagesOf(data));
    const now = new Date();
    const who = operators.join(', ');
    let awardedSteps = 0;
    let repeatedSteps = 0;
    let i = from;

    while (i < to) {
      i++;
      const stage = KANBAN_STAGES[i];
      // Sin operadores asignados no hay a quién darle el punto: la etapa queda
      // pendiente de contar para cuando se asigne a alguien
      const fresh = operators.length > 0 && !credited.has(stage);
      if (fresh) {
        credited.add(stage);
        awardedSteps++;
      } else if (credited.has(stage)) {
        repeatedSteps++;
      }
      const note = fresh
        ? ` · +1 punto a ${who}`
        : operators.length === 0
        ? ' · sin puntos: no tiene operador asignado'
        : ' · sin puntos: esta etapa ya se había contado';
      addLog(tx, now, {
        module: 'KANBAN',
        action: 'AVANZAR',
        operator: params.actor || 'Sistema',
        detail: `avanzó de fase (${stage.toLowerCase()}) el trabajo: ${partName}${note}`,
        workOrderId: params.orderId,
        operators,
        points: fresh ? 1 : 0
      });
    }
    while (i > to) {
      i--;
      const stage = KANBAN_STAGES[i];
      addLog(tx, now, {
        module: 'KANBAN',
        action: 'RETROCEDER',
        operator: params.actor || 'Sistema',
        detail: `se regresó a la fase anterior (${stage.toLowerCase()}) el trabajo: ${partName}`,
        workOrderId: params.orderId,
        operators,
        points: 0
      });
    }

    tx.update(ref, { status: KANBAN_STAGES[to], creditedStages: [...credited] });
    return { status: KANBAN_STAGES[to], partName, operators, awardedSteps, repeatedSteps };
  });

/** El administrador aprueba un borrador: desde ahora la tarea cuenta como trabajo real. */
export const approveDraft = (params: { orderId: string; actor: string }): Promise<{ partName: string }> =>
  runTransaction(db, async tx => {
    const ref = doc(db, WORK_ORDERS, params.orderId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('La tarea ya no existe.');
    const data = snap.data();
    if (data.isDraft !== true) throw new Error('Esta tarea ya estaba aprobada.');
    const now = new Date();
    tx.update(ref, { isDraft: false, approvedBy: params.actor, approvedAt: now.getTime() });
    addLog(tx, now, {
      module: 'KANBAN',
      action: 'APROBAR TAREA',
      operator: params.actor || 'Sistema',
      detail: `aprobó la tarea de ${data.createdBy || 'un operador'}: ${data.partName}`,
      workOrderId: params.orderId,
      operators: stringList(data.assignedOperators)
    });
    return { partName: String(data.partName ?? params.orderId) };
  });

/**
 * El administrador rechaza un borrador: se borra la tarea y TODOS sus
 * registros del historial (los AVANZAR que dieron puntos), así que los
 * puntos que se sumaron mientras la hacían desaparecen del Panel.
 */
export const rejectDraft = async (params: { orderId: string; actor: string }): Promise<{ partName: string; removedPoints: number }> => {
  const ref = doc(db, WORK_ORDERS, params.orderId);
  const logs = await getDocs(query(collection(db, SYSTEM_LOGS), where('workOrderId', '==', params.orderId)));

  return runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('La tarea ya no existe.');
    const data = snap.data();
    if (data.isDraft !== true) {
      throw new Error('Esta tarea ya fue aprobada; si no cuenta, elimínala o ajusta los puntos en Control.');
    }
    const operators = stringList(data.assignedOperators);
    const removedPoints = logs.docs.reduce((sum, d) => {
      const p = d.data().points;
      return sum + (typeof p === 'number' ? p : 0);
    }, 0);
    logs.docs.forEach(d => tx.delete(d.ref));
    tx.delete(ref);
    const now = new Date();
    addLog(tx, now, {
      module: 'KANBAN',
      action: 'RECHAZAR TAREA',
      operator: params.actor || 'Sistema',
      detail: `rechazó la tarea de ${data.createdBy || 'un operador'}: ${data.partName}${
        removedPoints > 0 ? ` · se quitaron ${removedPoints} punto(s) a ${operators.join(', ')}` : ''
      }`,
      operators
    });
    return { partName: String(data.partName ?? params.orderId), removedPoints };
  });
};

