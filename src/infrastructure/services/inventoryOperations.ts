import {
  collection,
  doc,
  runTransaction,
  type DocumentData,
  type Transaction
} from 'firebase/firestore';
import { db } from '../database/firebase';
import { InventoryItem, type ItemCategory } from '../../domain/entities/InventoryItem';
import {
  STOCK_ALERTS_COLLECTION,
  addToMonth,
  addToMonthOf,
  inc,
  splitMinutesByMonth
} from './periodMetrics';

/**
 * Operaciones de inventario, préstamos y cierre de órdenes dentro de
 * `runTransaction`: cada una lee el documento fresco del servidor, aplica la
 * regla de negocio y escribe stock + préstamo + contadores del mes de forma
 * atómica. Si dos personas operan el mismo artículo a la vez, Firestore
 * reintenta la transacción con el dato nuevo (sin stock duplicado ni negativo).
 */

const INVENTORY = 'inventory';
const LOANS = 'activeLoans';
const WORK_ORDERS = 'workOrders';

export type StockAlertCause = 'CONSUMO' | 'DEVOLUCION' | 'DESGASTE' | 'EDICION' | 'ALTA' | 'PRESTAMO';

// ───────────────────────── Utilidades de documento ─────────────────────────

const itemFromData = (id: string, data: DocumentData): InventoryItem =>
  new InventoryItem(
    data.id || id,
    data.category as ItemCategory,
    data.code,
    data.description,
    data.quantity || 0,
    data.unit || '',
    data.status || 'OK',
    data.minStock || 0,
    data.lifePercentage ?? 100,
    Array.isArray(data.unitLives) ? data.unitLives : undefined
  );

const itemToData = (item: InventoryItem) => ({
  id: item.id,
  category: item.category,
  code: item.code,
  description: item.description,
  quantity: item.quantity,
  unit: item.unit,
  status: item.status,
  minStock: item.minStock,
  lifePercentage: item.lifePercentage ?? 100,
  unitLives: item.unitLives ?? []
});

interface StockSnapshot {
  category: string;
  quantity: number;
  minStock: number;
  loanedUnits: number;
}

/**
 * Regla de alerta: solo hay alerta cuando de verdad falta.
 * En herramientas, las unidades prestadas siguen siendo de la planta,
 * así que cuentan como stock (en almacén + prestadas).
 */
export const isBelowMinimum = (s: StockSnapshot): boolean => {
  if (s.category === 'Máquinas') return false;
  const effective = s.quantity + (s.category === 'Herramientas' ? s.loanedUnits : 0);
  return effective <= s.minStock;
};

const loanedUnitsOf = (data: DocumentData | undefined, hint: number): number =>
  typeof data?.loanedUnits === 'number' ? Math.max(0, data.loanedUnits) : Math.max(0, hint);

// ───────────────────────── Transiciones (solo escriben) ─────────────────────────

interface AlertContext {
  itemId: string;
  code: string;
  description: string;
  category: string;
  unit: string;
  cause: StockAlertCause;
  operator: string;
  workOrder?: string;
  now: Date;
}

/**
 * Abre o cierra la alerta de stock del artículo según su estado ANTES y DESPUÉS.
 * Devuelve los campos que hay que guardar en el documento del artículo.
 */
const applyStockAlertTransition = (
  tx: Transaction,
  before: DocumentData | undefined,
  after: StockSnapshot,
  ctx: AlertContext
): Record<string, unknown> => {
  const openId: string | null = before?.stockAlertOpenId ?? null;
  const below = isBelowMinimum(after);
  const effective = after.quantity + (after.category === 'Herramientas' ? after.loanedUnits : 0);

  if (below && !openId) {
    const alertRef = doc(collection(db, STOCK_ALERTS_COLLECTION));
    tx.set(alertRef, {
      itemId: ctx.itemId,
      code: ctx.code,
      description: ctx.description,
      category: ctx.category,
      unit: ctx.unit,
      minStock: after.minStock,
      quantityAtOpen: effective,
      cause: ctx.cause,
      operator: ctx.operator || 'Sistema',
      workOrder: ctx.workOrder || null,
      openedAt: ctx.now.getTime(),
      year: ctx.now.getFullYear(),
      month: ctx.now.getMonth(),
      closedAt: null,
      quantityAtClose: null
    });
    addToMonth(tx, ctx.now, {
      alertasStock: inc(),
      alertasPorArticulo: {
        [ctx.itemId]: {
          code: ctx.code,
          description: ctx.description,
          category: ctx.category,
          alertas: inc()
        }
      }
    });
    return { stockAlertOpenId: alertRef.id };
  }

  if (!below && openId) {
    tx.set(
      doc(db, STOCK_ALERTS_COLLECTION, openId),
      { closedAt: ctx.now.getTime(), quantityAtClose: effective, closeCause: ctx.cause },
      { merge: true }
    );
    return { stockAlertOpenId: null };
  }

  return {};
};

/** Cierra la alerta abierta de un artículo que se elimina. */
const closeAlertOnDelete = (tx: Transaction, before: DocumentData, now: Date) => {
  if (!before.stockAlertOpenId) return;
  tx.set(
    doc(db, STOCK_ALERTS_COLLECTION, before.stockAlertOpenId),
    { closedAt: now.getTime(), closeCause: 'ELIMINADO' },
    { merge: true }
  );
};

/** Suma los minutos de un paro ya terminado a cada mes que abarcó. */
const addStopMinutes = (
  tx: Transaction,
  itemId: string,
  code: string,
  description: string,
  stoppedSince: unknown,
  now: Date
) => {
  if (typeof stoppedSince !== 'number') return;
  for (const part of splitMinutesByMonth(stoppedSince, now.getTime())) {
    addToMonthOf(tx, part.year, part.month, {
      minutosParados: inc(part.minutes),
      parosPorMaquina: { [itemId]: { code, description, minutos: inc(part.minutes) } }
    });
  }
};

/**
 * Paro de máquina: OPERATIVA → PARADA suma un paro; PARADA → OPERATIVA reparte
 * los minutos parada entre los meses. Devuelve los campos para el artículo.
 */
const applyMachineTransition = (
  tx: Transaction,
  before: DocumentData | undefined,
  after: { category: string; status: string; code: string; description: string },
  itemId: string,
  now: Date
): Record<string, unknown> => {
  const wasStopped = before?.category === 'Máquinas' && before?.status === 'PARADA';
  const isStopped = after.category === 'Máquinas' && after.status === 'PARADA';

  if (!wasStopped && isStopped) {
    addToMonth(tx, now, {
      parosMaquina: inc(),
      parosPorMaquina: { [itemId]: { code: after.code, description: after.description, paros: inc() } }
    });
    return { stoppedSince: now.getTime() };
  }

  if (wasStopped && !isStopped) {
    addStopMinutes(tx, itemId, after.code, after.description, before?.stoppedSince, now);
    return { stoppedSince: null };
  }

  return {};
};

/** Suma desgaste y unidades dadas de baja de una herramienta al mes (consumo de herramientas). */
const addToolConsumption = (
  tx: Transaction,
  now: Date,
  item: { id: string; code: string; description: string },
  wearPercent: number,
  discarded: boolean
) => {
  if (wearPercent <= 0 && !discarded) return;
  addToMonth(tx, now, {
    herramientasConsumidas: {
      [item.id]: {
        code: item.code,
        description: item.description,
        desgaste: inc(Math.max(0, Math.round(wearPercent))),
        unidades: inc(discarded ? 1 : 0)
      }
    }
  });
};

// ───────────────────────── Alta, edición y baja de artículos ─────────────────────────

export const createInventoryItem = (item: InventoryItem, operator: string): Promise<void> =>
  runTransaction(db, async tx => {
    const ref = doc(db, INVENTORY, item.id);
    const snap = await tx.get(ref);
    if (snap.exists()) throw new Error('Ya existe un registro con ese identificador. Intenta de nuevo.');

    const now = new Date();
    const data = { ...itemToData(item), loanedUnits: 0 };
    const machine = applyMachineTransition(tx, undefined, item, item.id, now);
    const alert = applyStockAlertTransition(
      tx,
      undefined,
      { category: item.category, quantity: item.quantity, minStock: item.minStock, loanedUnits: 0 },
      { itemId: item.id, code: item.code, description: item.description, category: item.category, unit: item.unit, cause: 'ALTA', operator, now }
    );
    tx.set(ref, { ...data, stockAlertOpenId: null, stoppedSince: null, ...machine, ...alert });
  });

export const updateInventoryItem = (
  item: InventoryItem,
  operator: string,
  loanedUnitsHint = 0
): Promise<void> =>
  runTransaction(db, async tx => {
    const ref = doc(db, INVENTORY, item.id);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('El registro ya no existe. Recarga el inventario.');
    const before = snap.data();

    const now = new Date();
    const loanedUnits = loanedUnitsOf(before, loanedUnitsHint);
    const machine = applyMachineTransition(tx, before, item, item.id, now);
    const alert = applyStockAlertTransition(
      tx,
      before,
      { category: item.category, quantity: item.quantity, minStock: item.minStock, loanedUnits },
      { itemId: item.id, code: item.code, description: item.description, category: item.category, unit: item.unit, cause: 'EDICION', operator, now }
    );
    tx.set(ref, { ...itemToData(item), loanedUnits, ...machine, ...alert }, { merge: true });
  });

export const deleteInventoryItem = (itemId: string): Promise<void> =>
  runTransaction(db, async tx => {
    const ref = doc(db, INVENTORY, itemId);
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const before = snap.data();
    const now = new Date();
    closeAlertOnDelete(tx, before, now);
    if (before.category === 'Máquinas' && before.status === 'PARADA') {
      addStopMinutes(tx, itemId, before.code, before.description, before.stoppedSince, now);
    }
    tx.delete(ref);
  });

// ───────────────────────── Consumo de material ─────────────────────────

export const consumeMaterial = (params: {
  itemId: string;
  quantity: number;
  operator: string;
  workOrder?: string;
}): Promise<{ remaining: number; item: InventoryItem }> =>
  runTransaction(db, async tx => {
    const ref = doc(db, INVENTORY, params.itemId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('El material ya no existe en el inventario.');
    const before = snap.data();
    const item = itemFromData(snap.id, before);

    const qty = Math.floor(Number(params.quantity));
    if (item.category !== 'Materiales') throw new Error('Solo los materiales se pueden consumir.');
    if (!(qty > 0)) throw new Error('La cantidad a consumir debe ser mayor a cero.');
    if (qty > item.quantity) {
      throw new Error(`Stock insuficiente: solo quedan ${item.quantity} ${item.unit}.`);
    }

    const now = new Date();
    item.quantity -= qty;

    addToMonth(tx, now, {
      consumoPorArticulo: {
        [item.id]: {
          code: item.code,
          description: item.description,
          unit: item.unit,
          cantidad: inc(qty),
          movimientos: inc()
        }
      }
    });
    const alert = applyStockAlertTransition(
      tx,
      before,
      { category: item.category, quantity: item.quantity, minStock: item.minStock, loanedUnits: 0 },
      {
        itemId: item.id, code: item.code, description: item.description, category: item.category,
        unit: item.unit, cause: 'CONSUMO', operator: params.operator, workOrder: params.workOrder, now
      }
    );
    tx.update(ref, { quantity: item.quantity, ...alert });
    return { remaining: item.quantity, item };
  });

// ───────────────────────── Préstamo (check-out) y devolución (check-in) ─────────────────────────

export const checkoutTool = (params: {
  itemId: string;
  /** Vida útil de la unidad que eligió el usuario (se busca en el dato fresco) */
  preferredLife: number;
  loanId: string;
  operator: string;
  notes: string;
  /** Préstamos activos de este código antes de esta operación (solo si el artículo aún no lo guarda) */
  loanedUnitsHint: number;
}): Promise<{ loanedLife: number }> =>
  runTransaction(db, async tx => {
    const ref = doc(db, INVENTORY, params.itemId);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('La herramienta ya no existe en el inventario.');
    const before = snap.data();
    const item = itemFromData(snap.id, before);
    if (item.category !== 'Herramientas') throw new Error('Solo las herramientas se pueden prestar.');
    if (item.unitLives.length === 0) throw new Error('No hay unidades disponibles en stock.');

    const preferredIndex = item.unitLives.indexOf(params.preferredLife);
    const loanedLife = item.checkoutUnit(preferredIndex >= 0 ? preferredIndex : 0);
    const loanedUnits = loanedUnitsOf(before, params.loanedUnitsHint) + 1;
    const now = new Date();

    tx.set(doc(db, LOANS, params.loanId), {
      id: params.loanId,
      itemId: item.id,
      code: item.code,
      toolName: item.description,
      operator: params.operator,
      quantity: 1,
      notes: params.notes || '',
      lifePercentage: loanedLife,
      loanedAt: now.getTime()
    });
    addToMonth(tx, now, { prestamos: inc() });
    const alert = applyStockAlertTransition(
      tx,
      before,
      { category: item.category, quantity: item.quantity, minStock: item.minStock, loanedUnits },
      { itemId: item.id, code: item.code, description: item.description, category: item.category, unit: item.unit, cause: 'PRESTAMO', operator: params.operator, now }
    );
    tx.update(ref, {
      quantity: item.quantity,
      unitLives: item.unitLives,
      lifePercentage: item.lifePercentage,
      loanedUnits,
      ...alert
    });
    return { loanedLife };
  });

export interface CheckinResult {
  found: boolean;
  discarded: boolean;
  remainingLife: number;
}

export const checkinTool = (params: {
  loanId: string;
  /** Respaldo para préstamos anteriores que no guardaban el id del artículo */
  itemIdHint?: string;
  isBroken: boolean;
  wearPercent: number;
  operator: string;
  /** Préstamos activos de este código, incluyendo este (solo si el artículo aún no lo guarda) */
  loanedUnitsHint: number;
}): Promise<CheckinResult> =>
  runTransaction(db, async tx => {
    const loanRef = doc(db, LOANS, params.loanId);
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error('Este préstamo ya fue devuelto. Recarga la lista.');
    const loan = loanSnap.data();

    const itemId: string | undefined = loan.itemId || params.itemIdHint;
    const itemRef = itemId ? doc(db, INVENTORY, itemId) : null;
    const itemSnap = itemRef ? await tx.get(itemRef) : null;

    const now = new Date();
    let result: CheckinResult = { found: false, discarded: false, remainingLife: 0 };

    if (itemRef && itemSnap?.exists()) {
      const before = itemSnap.data();
      const item = itemFromData(itemSnap.id, before);
      const previousLife = typeof loan.lifePercentage === 'number' ? loan.lifePercentage : 100;
      const wear = Math.max(0, Math.min(100, params.wearPercent));
      const r = item.checkinUnit(previousLife, wear, params.isBroken);
      // Desgaste real descontado: si se rompió, se pierde toda la vida que le quedaba
      addToolConsumption(tx, now, item, params.isBroken ? previousLife : Math.min(wear, previousLife), r.discarded);
      const loanedUnits = Math.max(0, loanedUnitsOf(before, params.loanedUnitsHint) - 1);
      const alert = applyStockAlertTransition(
        tx,
        before,
        { category: item.category, quantity: item.quantity, minStock: item.minStock, loanedUnits },
        { itemId: item.id, code: item.code, description: item.description, category: item.category, unit: item.unit, cause: 'DEVOLUCION', operator: params.operator, now }
      );
      tx.update(itemRef, {
        quantity: item.quantity,
        unitLives: item.unitLives,
        lifePercentage: item.lifePercentage,
        loanedUnits,
        ...alert
      });
      result = { found: true, discarded: r.discarded, remainingLife: r.remainingLife };
    }

    tx.delete(loanRef);
    addToMonth(tx, now, {
      devoluciones: inc(),
      ...(params.isBroken ? { herramientasRotas: inc() } : {})
    });
    return result;
  });

// ───────────────────────── Terminar orden de trabajo ─────────────────────────

export interface ToolWearInput {
  toolId: string;
  wearPercent: number;
}

export interface ToolWearResult {
  toolId: string;
  code: string;
  description: string;
  wearPercent: number;
  discarded: boolean;
  remainingLife: number;
}

export interface FinishedOrderInfo {
  id: string;
  partName: string;
  client: string;
  quantity: number;
  assignedOperators: string[];
  /** Tarea interna: no suma piezas entregadas */
  isTask: boolean;
  wear: ToolWearResult[];
}

/**
 * Cierra la orden (Inspección → Terminada), descuenta el desgaste de las
 * herramientas usadas y suma las piezas entregadas del mes, todo en una
 * transacción. Si la orden ya no está en Inspección (otro usuario la cerró),
 * no se cuenta dos veces.
 */
export const finishWorkOrder = (params: {
  orderId: string;
  wear: ToolWearInput[];
  operator: string;
  /** Préstamos activos por herramienta (solo si el artículo aún no lo guarda) */
  loanedUnitsHints?: Record<string, number>;
}): Promise<FinishedOrderInfo> =>
  runTransaction(db, async tx => {
    // 1) Lecturas
    const orderRef = doc(db, WORK_ORDERS, params.orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error('La orden ya no existe.');
    const order = orderSnap.data();
    if (order.status !== 'Inspección') {
      throw new Error('BR-02: Solo un trabajo en "Inspección" puede marcarse como terminado.');
    }
    if (order.isDraft === true) {
      throw new Error('Esta tarea sigue como borrador: apruébala antes de terminarla.');
    }
    const isTask = order.kind === 'tarea';

    const entries = params.wear.filter(w => w.wearPercent > 0);
    const toolIds = [...new Set(entries.map(w => w.toolId))];
    const toolSnaps = await Promise.all(toolIds.map(id => tx.get(doc(db, INVENTORY, id))));

    // 2) Lógica
    const now = new Date();
    const tools = new Map<string, { before: DocumentData; item: InventoryItem }>();
    toolSnaps.forEach(s => {
      if (s.exists()) tools.set(s.id, { before: s.data(), item: itemFromData(s.id, s.data()) });
    });

    const wear: ToolWearResult[] = [];
    for (const entry of entries) {
      const t = tools.get(entry.toolId);
      if (!t) continue;
      const lifeBefore = t.item.unitLives[0] ?? 0;
      const r = t.item.applyWear(entry.wearPercent);
      addToolConsumption(tx, now, t.item, Math.min(entry.wearPercent, lifeBefore), r.discarded);
      wear.push({
        toolId: entry.toolId,
        code: t.item.code,
        description: t.item.description,
        wearPercent: entry.wearPercent,
        discarded: r.discarded,
        remainingLife: r.remainingLife
      });
    }

    // 3) Escrituras
    for (const [id, t] of tools) {
      const item = t.item;
      const loanedUnits = loanedUnitsOf(t.before, params.loanedUnitsHints?.[id] ?? 0);
      const alert = applyStockAlertTransition(
        tx,
        t.before,
        { category: item.category, quantity: item.quantity, minStock: item.minStock, loanedUnits },
        {
          itemId: id, code: item.code, description: item.description, category: item.category,
          unit: item.unit, cause: 'DESGASTE', operator: params.operator, workOrder: order.partName, now
        }
      );
      tx.update(doc(db, INVENTORY, id), {
        quantity: item.quantity,
        unitLives: item.unitLives,
        lifePercentage: item.lifePercentage,
        ...alert
      });
    }

    const quantity = Math.max(1, Number(order.quantity) || 1);
    tx.update(orderRef, { status: 'Terminada', finishedAt: now.getTime() });
    // Las tareas internas (limpieza, afilado…) no son piezas entregadas
    if (!isTask) addToMonth(tx, now, { piezasEntregadas: inc(quantity), ordenesTerminadas: inc() });

    return {
      id: params.orderId,
      partName: order.partName,
      client: order.client,
      quantity,
      assignedOperators: Array.isArray(order.assignedOperators) ? order.assignedOperators : [],
      isTask,
      wear
    };
  });
