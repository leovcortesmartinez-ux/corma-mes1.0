import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference
} from 'firebase/firestore';
import { db } from '../database/firebase';
import { InventoryItem, type ItemCategory } from '../../domain/entities/InventoryItem';
import type { User } from '../../domain/entities/User';
import type { WorkOrder } from '../../domain/entities/WorkOrder';
import { deleteInventoryItem } from './inventoryOperations';
import { deleteAttachmentFiles } from './attachmentsApi';
import {
  METRICS_COLLECTION,
  STOCK_ALERTS_COLLECTION,
  monthEnd,
  monthKeyOf,
  monthStart,
  type MonthlyMetrics
} from './periodMetrics';
import {
  computeOperatorMetrics,
  machineDowntimeFor,
  rawPiecesForMonth
} from './panelMetrics';
import type { SystemLogEntry } from './systemLogger';

/**
 * "Control manual de datos" (pestaña Control, solo Administrador).
 *
 * Borrados masivos por sección y ajustes manuales de los indicadores del Panel.
 * Reglas para no romper la integridad:
 * - Préstamos: al borrarlos, cada herramienta regresa al almacén con la vida
 *   que tenía y se descuenta de `loanedUnits` en la MISMA transacción
 *   (no se pierden unidades ni queda stock prestado "fantasma").
 * - Artículos: se borran con `deleteInventoryItem` (cierra su alerta abierta y
 *   guarda los minutos de paro si la máquina estaba parada).
 * - Órdenes: primero se borran sus planos del almacén, luego la orden.
 * - Indicadores del Panel: se guarda la diferencia en metrics_monthly/{mes}.ajustes.
 */

const BATCH_LIMIT = 400;
const BLOB_CHUNK = 50;

/** Borra documentos en lotes de 400 (Firestore admite 500 escrituras por lote). */
const deleteRefs = async (refs: DocumentReference[]): Promise<number> => {
  for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    refs.slice(i, i + BATCH_LIMIT).forEach(ref => batch.delete(ref));
    await batch.commit();
  }
  return refs.length;
};

const deleteCollection = async (name: string): Promise<number> => {
  const snap = await getDocs(collection(db, name));
  return deleteRefs(snap.docs.map(d => d.ref));
};

/** Ejecuta tareas con un máximo de `limit` a la vez (transacciones por artículo). */
const runLimited = async <T,>(items: T[], limit: number, task: (item: T) => Promise<void>) => {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const current = items[next++];
      await task(current);
    }
  });
  await Promise.all(workers);
};

// ───────────────────────── Conteos para mostrar antes de borrar ─────────────────────────

export interface MaintenanceCounts {
  workOrders: number;
  attachments: number;
  inventory: Record<ItemCategory, number>;
  loans: number;
  logs: number;
  absences: number;
  pendingAbsences: number;
  users: number;
  clients: number;
  metricsMonths: number;
  stockAlerts: number;
}

export const loadMaintenanceCounts = async (): Promise<MaintenanceCounts> => {
  const [orders, inventory, loans, logs, absences, users, clients, metrics, alerts] = await Promise.all([
    getDocs(collection(db, 'workOrders')),
    getDocs(collection(db, 'inventory')),
    getDocs(collection(db, 'activeLoans')),
    getDocs(collection(db, 'system_logs')),
    getDocs(collection(db, 'absences')),
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'clients')),
    getDocs(collection(db, METRICS_COLLECTION)),
    getDocs(collection(db, STOCK_ALERTS_COLLECTION))
  ]);
  const byCategory: Record<ItemCategory, number> = { Herramientas: 0, Materiales: 0, Máquinas: 0 };
  inventory.docs.forEach(d => {
    const cat = d.data().category as ItemCategory;
    if (cat in byCategory) byCategory[cat] += 1;
  });
  return {
    workOrders: orders.size,
    attachments: orders.docs.reduce(
      (sum, d) => sum + (Array.isArray(d.data().attachments) ? d.data().attachments.length : 0),
      0
    ),
    inventory: byCategory,
    loans: loans.size,
    logs: logs.size,
    absences: absences.size,
    pendingAbsences: absences.docs.filter(d => (d.data().status ?? 'PROGRAMADA') !== 'TOMADA').length,
    users: users.size,
    clients: clients.size,
    metricsMonths: metrics.size,
    stockAlerts: alerts.size
  };
};

// ───────────────────────── Producción ─────────────────────────

/** Borra los planos de las órdenes indicadas (de 50 en 50, límite de la función). */
const deleteOrderFiles = async (orderDocs: DocumentData[]): Promise<number> => {
  const paths = orderDocs.flatMap(o =>
    Array.isArray(o.attachments)
      ? o.attachments.map((a: { pathname?: unknown }) => a?.pathname).filter((p: unknown): p is string => typeof p === 'string' && p !== '')
      : []
  );
  for (let i = 0; i < paths.length; i += BLOB_CHUNK) {
    await deleteAttachmentFiles(paths.slice(i, i + BLOB_CHUNK));
  }
  return paths.length;
};

export const deleteAllWorkOrders = async (): Promise<{ orders: number; files: number }> => {
  const snap = await getDocs(collection(db, 'workOrders'));
  // Primero los planos: si el almacén falla, las órdenes se quedan y no hay archivos huérfanos
  const files = await deleteOrderFiles(snap.docs.map(d => d.data()));
  const orders = await deleteRefs(snap.docs.map(d => d.ref));
  return { orders, files };
};

// ───────────────────────── Inventario ─────────────────────────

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

/**
 * Borra los préstamos activos. Si `onlyForItems` se indica, solo los de esas
 * herramientas. Con `returnToStock`, cada unidad regresa al almacén con su vida útil.
 */
const removeLoans = async (opts: { returnToStock: boolean; onlyForItems?: Set<string> }): Promise<number> => {
  const [loansSnap, inventorySnap] = await Promise.all([
    getDocs(collection(db, 'activeLoans')),
    getDocs(collection(db, 'inventory'))
  ]);
  const byCode = new Map<string, string>();
  inventorySnap.docs.forEach(d => {
    const code = String(d.data().code ?? '').toLowerCase();
    if (code && !byCode.has(code)) byCode.set(code, d.id);
  });

  // Agrupa los préstamos por herramienta (préstamos viejos sin itemId: por código)
  const groups = new Map<string, string[]>();
  const orphans: DocumentReference[] = [];
  for (const d of loansSnap.docs) {
    const data = d.data();
    const itemId: string | undefined = data.itemId || byCode.get(String(data.code ?? '').toLowerCase());
    if (opts.onlyForItems && (!itemId || !opts.onlyForItems.has(itemId))) continue;
    if (!itemId || !opts.returnToStock) {
      orphans.push(d.ref);
      continue;
    }
    groups.set(itemId, [...(groups.get(itemId) ?? []), d.id]);
  }

  let removed = await deleteRefs(orphans);

  await runLimited([...groups.entries()], 5, async ([itemId, loanIds]) => {
    await runTransaction(db, async tx => {
      const itemRef = doc(db, 'inventory', itemId);
      const itemSnap = await tx.get(itemRef);
      const loanSnaps = await Promise.all(loanIds.map(id => tx.get(doc(db, 'activeLoans', id))));
      const live = loanSnaps.filter(s => s.exists());
      if (itemSnap.exists() && itemSnap.data().category === 'Herramientas') {
        const before = itemSnap.data();
        const item = itemFromData(itemSnap.id, before);
        for (const s of live) {
          const life = s.data()!.lifePercentage;
          const value = typeof life === 'number' ? Math.max(0, Math.min(100, Math.round(life))) : 100;
          if (value > 0) item.unitLives.push(value);
        }
        item.syncFromUnitLives();
        // Sin loanedUnits guardado = préstamos viejos: todos los de este código son los que se borran
        const loanedBefore = typeof before.loanedUnits === 'number' ? before.loanedUnits : live.length;
        // La suma almacén + prestadas no cambia, así que la alerta de stock queda igual
        tx.update(itemRef, {
          quantity: item.quantity,
          unitLives: item.unitLives,
          lifePercentage: item.lifePercentage,
          loanedUnits: Math.max(0, loanedBefore - live.length)
        });
      }
      live.forEach(s => tx.delete(s.ref));
    });
    removed += loanIds.length;
  });
  return removed;
};

/** "Borrar todos los préstamos": las herramientas regresan al almacén. */
export const deleteAllLoans = (): Promise<number> => removeLoans({ returnToStock: true });

export type InventoryScope = 'TODO' | ItemCategory;

export const deleteInventory = async (scope: InventoryScope): Promise<{ items: number; loans: number }> => {
  const snap = await getDocs(
    scope === 'TODO'
      ? collection(db, 'inventory')
      : query(collection(db, 'inventory'), where('category', '==', scope))
  );
  const ids = snap.docs.map(d => d.id);
  // Préstamos de las herramientas que se van: se quitan sin regresar al almacén (el artículo desaparece)
  let loans = 0;
  if (scope === 'TODO' || scope === 'Herramientas') {
    loans = await removeLoans({ returnToStock: false, onlyForItems: scope === 'TODO' ? undefined : new Set(ids) });
  }
  await runLimited(ids, 8, id => deleteInventoryItem(id));
  return { items: ids.length, loans };
};

// ───────────────────────── Historial ─────────────────────────

export interface LogGroup {
  key: string;
  count: number;
}

export const loadLogGroups = async (): Promise<{ total: number; modules: LogGroup[]; actions: LogGroup[] }> => {
  const snap = await getDocs(collection(db, 'system_logs'));
  const modules = new Map<string, number>();
  const actions = new Map<string, number>();
  snap.docs.forEach(d => {
    const data = d.data();
    const mod = String(data.module ?? 'SIN MÓDULO');
    const act = String(data.action ?? 'SIN ACCIÓN');
    modules.set(mod, (modules.get(mod) ?? 0) + 1);
    actions.set(act, (actions.get(act) ?? 0) + 1);
  });
  const sorted = (m: Map<string, number>) =>
    [...m.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return { total: snap.size, modules: sorted(modules), actions: sorted(actions) };
};

export type LogFilter = { kind: 'TODO' } | { kind: 'MODULO'; value: string } | { kind: 'ACCION'; value: string };

export const deleteLogs = async (filter: LogFilter): Promise<number> => {
  const ref = collection(db, 'system_logs');
  const snap = await getDocs(
    filter.kind === 'TODO'
      ? ref
      : query(ref, where(filter.kind === 'MODULO' ? 'module' : 'action', '==', filter.value))
  );
  return deleteRefs(snap.docs.map(d => d.ref));
};

// ───────────────────────── Recursos Humanos ─────────────────────────

/** Datos del expediente (lo que se captura en RH). El nombre y el acceso de la cuenta no se tocan. */
export const EXPEDIENTE_FIELDS = [
  'email', 'phone', 'hireDate', 'shift', 'contractType', 'birthDate', 'address', 'curp', 'nss',
  'academicLevel', 'bloodType', 'allergies', 'chronicDiseases', 'emergencyContactName', 'emergencyContactPhone'
] as const;

const TIME_FIELDS = ['extraHours', 'debtHours', 'absencesCount'] as const;

const updateAllUsers = async (patch: Record<string, unknown>): Promise<number> => {
  const snap = await getDocs(collection(db, 'users'));
  for (let i = 0; i < snap.docs.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    snap.docs.slice(i, i + BATCH_LIMIT).forEach(d => batch.update(d.ref, patch));
    await batch.commit();
  }
  return snap.size;
};

export const clearAllExpedientes = (): Promise<number> =>
  updateAllUsers(Object.fromEntries(EXPEDIENTE_FIELDS.map(f => [f, deleteField()])));

export const resetTimeBalances = (): Promise<number> =>
  updateAllUsers(Object.fromEntries(TIME_FIELDS.map(f => [f, 0])));

export const deletePendingAbsences = async (): Promise<number> => {
  const snap = await getDocs(collection(db, 'absences'));
  return deleteRefs(snap.docs.filter(d => (d.data().status ?? 'PROGRAMADA') !== 'TOMADA').map(d => d.ref));
};

// ───────────────────────── Todo el sistema ─────────────────────────

/**
 * Deja el sistema en 0: órdenes (con planos), clientes, inventario, préstamos,
 * ausencias, historial, métricas y alertas; expedientes y saldos de RH en blanco.
 * Las cuentas de acceso (usuario, nombre y rol) se conservan para poder entrar.
 */
export const resetWholeSystem = async (): Promise<void> => {
  const orders = await getDocs(collection(db, 'workOrders'));
  await deleteOrderFiles(orders.docs.map(d => d.data()));
  await deleteRefs(orders.docs.map(d => d.ref));
  // Aquí no hace falta cerrar alertas ni sumar paros: también se borran métricas y alertas
  for (const name of ['activeLoans', 'inventory', 'clients', 'absences', STOCK_ALERTS_COLLECTION, METRICS_COLLECTION, 'system_logs']) {
    await deleteCollection(name);
  }
  await updateAllUsers({
    ...Object.fromEntries(EXPEDIENTE_FIELDS.map(f => [f, deleteField()])),
    ...Object.fromEntries(TIME_FIELDS.map(f => [f, 0])),
    vacationsTaken: 0
  });
};

// ───────────────────────── Indicadores del Panel ─────────────────────────

export interface PanelMonthValues {
  /** Valores que hoy muestra el Panel (con ajustes) */
  piezas: number;
  prestamos: number;
  paros: number;
  minutos: number;
  alertas: number;
  /** Lo mismo sin ajustes: base para calcular la diferencia */
  raw: { piezas: number; prestamos: number; paros: number; minutos: number; alertas: number; ongoingMinutes: number };
  operators: { id: string; name: string; efficiency: number; raw: number }[];
  monthly: MonthlyMetrics | null;
  hasAdjustments: boolean;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Lee y calcula los indicadores de un mes igual que el Panel. */
export const loadPanelMonth = async (
  year: number,
  month: number,
  context: { users: User[]; workOrders: WorkOrder[]; inventory: InventoryItem[] }
): Promise<PanelMonthValues> => {
  const [logsSnap, monthlySnap] = await Promise.all([
    getDocs(query(collection(db, 'system_logs'), where('year', '==', year), where('month', '==', month))),
    getDoc(doc(db, METRICS_COLLECTION, monthKeyOf(year, month)))
  ]);
  const logs = logsSnap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<SystemLogEntry, 'id'>) }));
  const monthly = monthlySnap.exists() ? (monthlySnap.data() as MonthlyMetrics) : null;
  const a = monthly?.ajustes ?? {};
  const periodMonths = [{ year, month }];
  const machines = machineDowntimeFor(monthly ? [monthly] : [], context.inventory, monthStart(year, month), monthEnd(year, month), periodMonths);
  const rawMinutes = machines.reduce((s, m) => s + m.minutos, 0);
  // Minutos de máquinas que siguen paradas hoy (no están en los contadores guardados)
  const ongoingMinutes = machineDowntimeFor([], context.inventory, monthStart(year, month), monthEnd(year, month), periodMonths)
    .reduce((s, m) => s + m.minutos, 0);

  const raw = {
    piezas: rawPiecesForMonth(monthly, logs, context.workOrders),
    prestamos: num(monthly?.prestamos),
    paros: num(monthly?.parosMaquina),
    minutos: rawMinutes,
    alertas: num(monthly?.alertasStock),
    ongoingMinutes
  };
  const rawOps = computeOperatorMetrics(logs, context.users, context.workOrders);
  const adjOps = computeOperatorMetrics(logs, context.users, context.workOrders, a.eficiencia ?? {});
  const adjById = new Map(adjOps.map(o => [o.id, o.efficiency]));

  return {
    piezas: Math.max(0, raw.piezas + num(a.piezasEntregadas)),
    prestamos: Math.max(0, raw.prestamos + num(a.prestamos)),
    paros: Math.max(0, raw.paros + num(a.parosMaquina)),
    minutos: Math.max(0, raw.minutos + num(a.minutosParados)),
    alertas: Math.max(0, raw.alertas + num(a.alertasStock)),
    raw,
    operators: rawOps
      .map(o => ({ id: o.id, name: o.name, raw: o.efficiency, efficiency: adjById.get(o.id) ?? o.efficiency }))
      .sort((x, y) => x.name.localeCompare(y.name)),
    monthly,
    hasAdjustments: Object.keys(a).length > 0
  };
};

export type PanelMetricKey = 'piezas' | 'prestamos' | 'paros' | 'minutos' | 'alertas';

const ADJ_FIELD: Record<PanelMetricKey, string> = {
  piezas: 'piezasEntregadas',
  prestamos: 'prestamos',
  paros: 'parosMaquina',
  minutos: 'minutosParados',
  alertas: 'alertasStock'
};

/** Guarda los valores que escribió el Administrador (como diferencia contra lo calculado). */
export const savePanelAdjustments = async (
  year: number,
  month: number,
  values: Partial<Record<PanelMetricKey, number>>,
  efficiency: Record<string, number>,
  context: { users: User[]; workOrders: WorkOrder[]; inventory: InventoryItem[] }
): Promise<void> => {
  // Se recalcula al momento de guardar para no usar un dato viejo
  const fresh = await loadPanelMonth(year, month, context);
  const ajustes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values) as [PanelMetricKey, number][]) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    const diff = Math.round(value) - fresh.raw[key];
    ajustes[ADJ_FIELD[key]] = diff === 0 ? deleteField() : diff;
  }
  const eff: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(efficiency)) {
    const op = fresh.operators.find(o => o.id === id);
    if (!op || !Number.isFinite(value)) continue;
    const diff = Math.max(0, Math.min(100, Math.round(value))) - op.raw;
    eff[id] = diff === 0 ? deleteField() : diff;
  }
  if (Object.keys(eff).length > 0) ajustes.eficiencia = eff;
  if (Object.keys(ajustes).length === 0) return;
  await setDoc(doc(db, METRICS_COLLECTION, monthKeyOf(year, month)), { year, month, ajustes }, { merge: true });
};

/** Quita los ajustes manuales del mes: el Panel vuelve a contar solo. */
export const clearPanelAdjustments = async (year: number, month: number): Promise<void> => {
  const ref = doc(db, METRICS_COLLECTION, monthKeyOf(year, month));
  const snap = await getDoc(ref);
  if (!snap.exists() || !snap.data().ajustes) return;
  await setDoc(ref, { ajustes: deleteField() }, { merge: true });
};

export type PanelResetPart = PanelMetricKey | 'eficiencia';

/**
 * Pone en 0 una parte del mes. Préstamos, paros y alertas borran también su
 * detalle (por máquina / por artículo). Las piezas y la eficiencia salen de los
 * registros del historial, así que se dejan en 0 con un ajuste.
 * Lo que pase después en el mes en curso se sigue sumando desde 0.
 */
export const resetPanelParts = async (
  year: number,
  month: number,
  parts: PanelResetPart[],
  context: { users: User[]; workOrders: WorkOrder[]; inventory: InventoryItem[] }
): Promise<void> => {
  const fresh = await loadPanelMonth(year, month, context);
  const patch: Record<string, unknown> = { year, month };
  const ajustes: Record<string, unknown> = {};
  const want = new Set(parts);
  if (want.has('piezas')) ajustes.piezasEntregadas = fresh.raw.piezas === 0 ? deleteField() : -fresh.raw.piezas;
  if (want.has('prestamos')) {
    Object.assign(patch, { prestamos: 0, devoluciones: 0, herramientasRotas: 0 });
    ajustes.prestamos = deleteField();
  }
  if (want.has('paros') || want.has('minutos')) {
    Object.assign(patch, { parosMaquina: 0, minutosParados: 0, parosPorMaquina: deleteField() });
    ajustes.parosMaquina = deleteField();
    // Las máquinas que siguen paradas siguen sumando minutos: se descuentan los que ya llevan
    ajustes.minutosParados = fresh.raw.ongoingMinutes === 0 ? deleteField() : -fresh.raw.ongoingMinutes;
  }
  if (want.has('alertas')) {
    Object.assign(patch, { alertasStock: 0, alertasPorArticulo: deleteField() });
    ajustes.alertasStock = deleteField();
  }
  if (want.has('eficiencia')) {
    ajustes.eficiencia = Object.fromEntries(
      fresh.operators.map(o => [o.id, o.raw === 0 ? deleteField() : -o.raw])
    );
  }
  patch.ajustes = ajustes;
  await setDoc(doc(db, METRICS_COLLECTION, monthKeyOf(year, month)), patch, { merge: true });
};
