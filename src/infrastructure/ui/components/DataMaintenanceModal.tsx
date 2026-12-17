import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { RefreshCw, RotateCcw, Save, Trash2, TriangleAlert } from 'lucide-react';
import { FirestoreUserRepository } from '../../../adapters/repositories/FirestoreUserRepository';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import type { User } from '../../../domain/entities/User';
import type { WorkOrder } from '../../../domain/entities/WorkOrder';
import type { InventoryItem } from '../../../domain/entities/InventoryItem';
import { describeFirestoreError } from '../../services/firestoreErrors';
import { logSystemEvent } from '../../services/systemLogger';
import { formatHours } from '../../services/panelMetrics';
import {
  clearAllExpedientes,
  clearPanelAdjustments,
  deleteAllLoans,
  deleteAllWorkOrders,
  deleteInventory,
  deleteLogs,
  deletePendingAbsences,
  loadLogGroups,
  loadMaintenanceCounts,
  loadPanelMonth,
  resetPanelParts,
  resetTimeBalances,
  resetWholeSystem,
  savePanelAdjustments,
  type LogGroup,
  type MaintenanceCounts,
  type PanelMetricKey,
  type PanelMonthValues,
  type PanelResetPart
} from '../../services/dataMaintenance';
import { ModalCloseButton } from './ModalCloseButton';
import { SegmentedControl } from './SegmentedControl';
import { Select } from './Select';
import { NumberInput } from './NumberInput';

const userRepository = new FirestoreUserRepository();
const workOrderRepository = new FirestoreWorkOrderRepository();
const inventoryRepository = new FirestoreInventoryRepository();

const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

type Tab = 'PANEL' | 'PRODUCCION' | 'INVENTARIO' | 'HISTORIAL' | 'RH' | 'CONTROL';

const TABS: { value: Tab; label: string }[] = [
  { value: 'PANEL', label: 'Panel' },
  { value: 'PRODUCCION', label: 'Producción' },
  { value: 'INVENTARIO', label: 'Inventario' },
  { value: 'HISTORIAL', label: 'Historial' },
  { value: 'RH', label: 'RH' },
  { value: 'CONTROL', label: 'Control' }
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Mensaje claro cuando falta publicar las reglas nuevas de Firestore. */
const describeError = (error: unknown): string => {
  const code = (error as { code?: string } | null)?.code ?? '';
  if (code === 'permission-denied' || code === 'firestore/permission-denied') {
    return 'Firestore no dio permiso. Revisa que las reglas nuevas de Firestore (firestore.rules) ya estén publicadas en Firebase.';
  }
  return error instanceof Error && !code ? error.message : describeFirestoreError(error);
};

// ───────────────────────── Tarjeta de borrado con confirmación escrita ─────────────────────────

interface DangerActionProps {
  title: string;
  description: ReactNode;
  /** Registros que se borrarían; 0 desactiva el botón */
  count: number | null;
  countLabel: string;
  /** Palabra que hay que escribir para confirmar */
  confirmWord?: string;
  buttonLabel?: string;
  busy: boolean;
  onConfirm: () => Promise<void>;
}

const DangerAction = ({
  title,
  description,
  count,
  countLabel,
  confirmWord = 'BORRAR',
  buttonLabel = 'Borrar',
  busy,
  onConfirm
}: DangerActionProps) => {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const ready = typed.trim().toUpperCase() === confirmWord;
  const empty = count === 0;

  return (
    <div className="ui-reveal rounded-xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-extrabold text-ink">{title}</h4>
          <p className="mt-1 text-[13px] leading-snug text-muted">{description}</p>
          <p className="mt-1.5 text-xs font-bold text-slate-600">
            {count === null ? 'Contando…' : `${count} ${countLabel}`}
          </p>
        </div>
        {!open && (
          <button
            type="button"
            disabled={busy || empty || count === null}
            onClick={() => {
              setTyped('');
              setOpen(true);
            }}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-4 text-sm font-bold text-red-700 transition hover:bg-red-100 cursor-pointer disabled:cursor-not-allowed disabled:border-line disabled:bg-soft disabled:text-muted/60"
          >
            <Trash2 className="size-4" strokeWidth={2.2} aria-hidden="true" />
            {empty ? 'Nada que borrar' : buttonLabel}
          </button>
        )}
      </div>
      {open && (
        <div className="ui-pop mt-3 rounded-lg border border-red-200 bg-red-50/60 p-3">
          <p className="text-[13px] font-bold text-red-800">
            No se puede deshacer. Escribe <span className="font-mono">{confirmWord}</span> para confirmar.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              type="text"
              value={typed}
              onChange={e => setTyped(e.target.value)}
              placeholder={confirmWord}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              aria-label={`Escribe ${confirmWord} para confirmar`}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-red-200 bg-white px-3 font-mono text-sm uppercase outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/30"
            />
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={busy}
              className="min-h-11 rounded-lg bg-slate-100 px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-200 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!ready || busy}
              onClick={async () => {
                await onConfirm();
                setOpen(false);
                setTyped('');
              }}
              className="min-h-11 rounded-lg bg-red-600 px-4 text-sm font-bold text-white shadow-xs transition hover:bg-red-700 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Borrando…' : 'Sí, borrar'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ───────────────────────── Ventana principal ─────────────────────────

interface DataMaintenanceModalProps {
  onClose: () => void;
  userName: string;
}

/**
 * "Control manual de datos": editar los indicadores del Panel por mes y
 * borrar registros por sección. Solo la ve el Administrador (pestaña Control).
 */
export const DataMaintenanceModal = ({ onClose, userName }: DataMaintenanceModalProps) => {
  const [tab, setTab] = useState<Tab>('PANEL');
  const [counts, setCounts] = useState<MaintenanceCounts | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);

  const say = (text: string, ok: boolean) => setNotice({ text, ok });

  const refreshCounts = async () => {
    try {
      setCounts(await loadMaintenanceCounts());
    } catch (error) {
      say(describeError(error), false);
    }
  };

  useEffect(() => {
    void refreshCounts();
  }, []);

  /** Corre un borrado, deja constancia en el historial y vuelve a contar. */
  const run = async (task: () => Promise<string>, logAction: string) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const summary = await task();
      await logSystemEvent('CONTROL', logAction, userName, `Control manual de datos: ${summary}`);
      say(`Listo: ${summary}`, true);
    } catch (error) {
      say(describeError(error), false);
    } finally {
      setBusy(false);
      void refreshCounts();
    }
  };

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#1C1714]/45 p-4 animate-fadeIn" onClick={close}>
      <div
        className="relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl animate-scaleUp sm:p-7"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mantenimiento-titulo"
      >
        <ModalCloseButton />
        <div className="ui-modal-head [--modal-head-top:-1.25rem] sm:[--modal-head-top:-1.75rem] -mx-5 -mt-5 px-5 pt-5 sm:-mx-7 sm:-mt-7 sm:px-7 sm:pt-7 mb-4 border-b border-gray-100 pb-3">
          <h3 id="mantenimiento-titulo" className="text-lg font-extrabold text-ink">Control manual de datos</h3>
          <p className="mt-0.5 text-sm text-muted">
            Corrige los números del Panel o borra registros por sección. Cada cambio queda anotado en el Historial.
          </p>
          <div className="mt-3 -mx-1 overflow-x-auto px-1 pb-1">
            <SegmentedControl ariaLabel="Sección" value={tab} onChange={v => { setTab(v); setNotice(null); }} options={TABS} role="tab" />
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className={`ui-pop mb-3 rounded-lg border px-3 py-2 text-sm font-bold ${notice.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}
          >
            {notice.text}
          </div>
        )}

        {tab === 'PANEL' && <PanelEditor userName={userName} busy={busy} setBusy={setBusy} say={say} />}

        {tab === 'PRODUCCION' && (
          <div className="ui-stagger flex flex-col gap-3">
            <DangerAction
              title="Borrar todas las órdenes de trabajo"
              description="Quita todas las órdenes del tablero de Producción, en cualquier etapa, junto con sus planos y archivos adjuntos. El catálogo de clientes se queda."
              count={counts?.workOrders ?? null}
              countLabel={`órdenes · ${plural(counts?.attachments ?? 0, 'archivo adjunto', 'archivos adjuntos')}`}
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const r = await deleteAllWorkOrders();
                  return `se borraron ${plural(r.orders, 'orden', 'órdenes')} de Producción y ${plural(r.files, 'archivo', 'archivos')}.`;
                }, 'BORRAR ÓRDENES')
              }
            />
          </div>
        )}

        {tab === 'INVENTARIO' && (
          <div className="ui-stagger flex flex-col gap-3">
            <DangerAction
              title="Borrar todo el inventario"
              description="Herramientas, materiales y máquinas, más todos los préstamos activos."
              count={counts ? counts.inventory.Herramientas + counts.inventory.Materiales + counts.inventory.Máquinas : null}
              countLabel="artículos"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const r = await deleteInventory('TODO');
                  return `se borró todo el inventario (${plural(r.items, 'artículo', 'artículos')}, ${plural(r.loans, 'préstamo', 'préstamos')}).`;
                }, 'BORRAR INVENTARIO')
              }
            />
            <DangerAction
              title="Borrar solo las herramientas"
              description="Quita todas las herramientas y sus préstamos activos. Materiales y máquinas se quedan."
              count={counts?.inventory.Herramientas ?? null}
              countLabel="herramientas"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const r = await deleteInventory('Herramientas');
                  return `se borraron ${plural(r.items, 'herramienta', 'herramientas')} y ${plural(r.loans, 'préstamo', 'préstamos')}.`;
                }, 'BORRAR HERRAMIENTAS')
              }
            />
            <DangerAction
              title="Borrar todas las máquinas"
              description="Quita todas las máquinas. Si alguna estaba parada, sus horas de paro se guardan en el mes antes de borrarla."
              count={counts?.inventory.Máquinas ?? null}
              countLabel="máquinas"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const r = await deleteInventory('Máquinas');
                  return `se borraron ${plural(r.items, 'máquina', 'máquinas')}.`;
                }, 'BORRAR MÁQUINAS')
              }
            />
            <DangerAction
              title="Borrar todo el material"
              description="Quita todos los materiales del inventario."
              count={counts?.inventory.Materiales ?? null}
              countLabel="materiales"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const r = await deleteInventory('Materiales');
                  return `se borraron ${plural(r.items, 'material', 'materiales')}.`;
                }, 'BORRAR MATERIAL')
              }
            />
            <DangerAction
              title="Borrar todos los préstamos"
              description="Cierra todos los préstamos activos. Cada herramienta regresa al almacén con la vida útil que tenía, sin desgaste ni conteo de devolución."
              count={counts?.loans ?? null}
              countLabel="préstamos activos"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const n = await deleteAllLoans();
                  return `se borraron ${plural(n, 'préstamo', 'préstamos')}; las herramientas regresaron al almacén.`;
                }, 'BORRAR PRÉSTAMOS')
              }
            />
          </div>
        )}

        {tab === 'HISTORIAL' && <HistoryCleaner busy={busy} run={run} total={counts?.logs ?? null} />}

        {tab === 'RH' && (
          <div className="ui-stagger flex flex-col gap-3">
            <DangerAction
              title="Borrar todos los expedientes"
              description="Deja en blanco los datos personales de cada empleado (contacto, fechas, CURP, NSS, salud, contacto de emergencia). Las cuentas, nombres y roles se quedan."
              count={counts?.users ?? null}
              countLabel="expedientes"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const n = await clearAllExpedientes();
                  return `se borraron los datos de ${plural(n, 'expediente', 'expedientes')}.`;
                }, 'BORRAR EXPEDIENTES')
              }
            />
            <DangerAction
              title="Borrar ausencias programadas sin confirmar"
              description="Quita las vacaciones, incapacidades y permisos que siguen como PROGRAMADA. Las ya confirmadas como TOMADA se quedan."
              count={counts?.pendingAbsences ?? null}
              countLabel="ausencias sin confirmar"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const n = await deletePendingAbsences();
                  return `se borraron ${plural(n, 'ausencia programada', 'ausencias programadas')}.`;
                }, 'BORRAR AUSENCIAS')
              }
            />
            <DangerAction
              title="Poner en 0 horas extra, horas deuda y faltas"
              description="Regresa a 0 el control de tiempo de todos los empleados."
              count={counts?.users ?? null}
              countLabel="empleados"
              buttonLabel="Poner en 0"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  const n = await resetTimeBalances();
                  return `horas extra, horas deuda y faltas en 0 para ${plural(n, 'empleado', 'empleados')}.`;
                }, 'REINICIAR CONTROL DE TIEMPO')
              }
            />
          </div>
        )}

        {tab === 'CONTROL' && (
          <div className="ui-stagger flex flex-col gap-3">
            <div className="ui-reveal flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-900">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              <p>
                Deja el sistema como nuevo: borra órdenes y planos, clientes, inventario, préstamos, ausencias,
                historial, métricas del Panel y alertas de stock, y deja en blanco expedientes y saldos de RH.
                <strong> Las cuentas de acceso se quedan</strong> para que puedan seguir entrando.
              </p>
            </div>
            <DangerAction
              title="Borrar todos los registros del sistema"
              description="Empezar desde 0. Incluye los datos en tiempo real (stock, máquinas paradas y préstamos)."
              count={
                counts
                  ? counts.workOrders + counts.clients + counts.inventory.Herramientas + counts.inventory.Materiales +
                    counts.inventory.Máquinas + counts.loans + counts.absences + counts.logs + counts.metricsMonths + counts.stockAlerts
                  : null
              }
              countLabel="registros en total"
              confirmWord="BORRAR TODO"
              buttonLabel="Borrar todo"
              busy={busy}
              onConfirm={() =>
                run(async () => {
                  await resetWholeSystem();
                  return 'se borraron todos los registros del sistema para empezar desde 0.';
                }, 'REINICIO DEL SISTEMA')
              }
            />
          </div>
        )}
      </div>
    </div>
  );
};

// ───────────────────────── Historial: todo, por módulo o por acción ─────────────────────────

interface HistoryCleanerProps {
  busy: boolean;
  total: number | null;
  run: (task: () => Promise<string>, logAction: string) => Promise<void>;
}

const HistoryCleaner = ({ busy, total, run }: HistoryCleanerProps) => {
  const [groups, setGroups] = useState<{ modules: LogGroup[]; actions: LogGroup[] } | null>(null);
  const [moduleKey, setModuleKey] = useState('');
  const [actionKey, setActionKey] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const g = await loadLogGroups();
      setGroups(g);
      setModuleKey(prev => (g.modules.some(m => m.key === prev) ? prev : g.modules[0]?.key ?? ''));
      setActionKey(prev => (g.actions.some(a => a.key === prev) ? prev : g.actions[0]?.key ?? ''));
    } catch (err) {
      setError(describeError(err));
    }
  };

  useEffect(() => {
    void load();
  }, [total]);

  const moduleCount = groups?.modules.find(m => m.key === moduleKey)?.count ?? 0;
  const actionCount = groups?.actions.find(a => a.key === actionKey)?.count ?? 0;

  return (
    <div className="ui-stagger flex flex-col gap-3">
      {error && <p className="text-sm font-bold text-red-700">{error}</p>}
      <DangerAction
        title="Borrar todo el historial"
        description="Quita todos los movimientos del Historial. Ojo: la eficiencia de operadores y las piezas de meses sin contadores se calculan con el historial."
        count={total}
        countLabel="registros"
        busy={busy}
        onConfirm={() =>
          run(async () => {
            const n = await deleteLogs({ kind: 'TODO' });
            return `se borró todo el historial (${plural(n, 'registro', 'registros')}).`;
          }, 'BORRAR HISTORIAL')
        }
      />
      <div className="ui-reveal rounded-xl border border-line bg-white p-4">
        <h4 className="text-sm font-extrabold text-ink">Borrar por módulo</h4>
        <Select
          value={moduleKey}
          onChange={e => setModuleKey(e.target.value)}
          className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm font-medium min-h-11"
          aria-label="Módulo"
        >
          {(groups?.modules ?? []).map(m => (
            <option key={m.key} value={m.key}>{`${m.key} (${m.count})`}</option>
          ))}
        </Select>
        <div className="mt-2">
          <DangerAction
            title={moduleKey ? `Módulo ${moduleKey}` : 'Sin registros'}
            description="Borra todos los movimientos de este módulo."
            count={groups ? moduleCount : null}
            countLabel="registros"
            busy={busy}
            onConfirm={() =>
              run(async () => {
                const n = await deleteLogs({ kind: 'MODULO', value: moduleKey });
                return `se borraron ${plural(n, 'registro', 'registros')} del módulo ${moduleKey} en el historial.`;
              }, 'BORRAR HISTORIAL POR MÓDULO')
            }
          />
        </div>
      </div>
      <div className="ui-reveal rounded-xl border border-line bg-white p-4">
        <h4 className="text-sm font-extrabold text-ink">Borrar por acción</h4>
        <Select
          value={actionKey}
          onChange={e => setActionKey(e.target.value)}
          className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm font-medium min-h-11"
          aria-label="Acción"
        >
          {(groups?.actions ?? []).map(a => (
            <option key={a.key} value={a.key}>{`${a.key} (${a.count})`}</option>
          ))}
        </Select>
        <div className="mt-2">
          <DangerAction
            title={actionKey ? `Acción ${actionKey}` : 'Sin registros'}
            description="Borra todos los movimientos con esta acción."
            count={groups ? actionCount : null}
            countLabel="registros"
            busy={busy}
            onConfirm={() =>
              run(async () => {
                const n = await deleteLogs({ kind: 'ACCION', value: actionKey });
                return `se borraron ${plural(n, 'registro', 'registros')} con la acción ${actionKey} en el historial.`;
              }, 'BORRAR HISTORIAL POR ACCIÓN')
            }
          />
        </div>
      </div>
    </div>
  );
};

// ───────────────────────── Panel: editar y poner en 0 por mes ─────────────────────────

interface PanelEditorProps {
  userName: string;
  busy: boolean;
  setBusy: (b: boolean) => void;
  say: (text: string, ok: boolean) => void;
}

type Draft = { piezas: number; prestamos: number; paros: number; horas: number; minutos: number; alertas: number; eficiencia: Record<string, number> };

const draftFrom = (v: PanelMonthValues): Draft => ({
  piezas: v.piezas,
  prestamos: v.prestamos,
  paros: v.paros,
  horas: Math.floor(v.minutos / 60),
  minutos: v.minutos % 60,
  alertas: v.alertas,
  eficiencia: Object.fromEntries(v.operators.map(o => [o.id, o.efficiency]))
});

const PanelEditor = ({ userName, busy, setBusy, say }: PanelEditorProps) => {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [context, setContext] = useState<{ users: User[]; workOrders: WorkOrder[]; inventory: InventoryItem[] } | null>(null);
  const [values, setValues] = useState<PanelMonthValues | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmReset, setConfirmReset] = useState<PanelResetPart | 'TODO' | null>(null);

  const years = useMemo(() => [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()], []);
  const isFuture = year * 12 + month > now.getFullYear() * 12 + now.getMonth();

  useEffect(() => {
    Promise.all([userRepository.getAll(), workOrderRepository.getAll(), inventoryRepository.getAll()])
      .then(([users, workOrders, inventory]) => setContext({ users, workOrders, inventory }))
      .catch(err => say(describeError(err), false));
  }, []);

  const load = async () => {
    if (!context) return;
    setLoading(true);
    try {
      const v = await loadPanelMonth(year, month, context);
      setValues(v);
      setDraft(draftFrom(v));
    } catch (err) {
      say(describeError(err), false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setConfirmReset(null);
    void load();
  }, [context, year, month]);

  const period = `${MONTHS[month]} ${year}`;

  const changed = useMemo(() => {
    if (!values || !draft) return { values: {} as Partial<Record<PanelMetricKey, number>>, efficiency: {} as Record<string, number> };
    const out: Partial<Record<PanelMetricKey, number>> = {};
    if (draft.piezas !== values.piezas) out.piezas = draft.piezas;
    if (draft.prestamos !== values.prestamos) out.prestamos = draft.prestamos;
    if (draft.paros !== values.paros) out.paros = draft.paros;
    const mins = draft.horas * 60 + draft.minutos;
    if (mins !== values.minutos) out.minutos = mins;
    if (draft.alertas !== values.alertas) out.alertas = draft.alertas;
    const eff: Record<string, number> = {};
    for (const op of values.operators) {
      if ((draft.eficiencia[op.id] ?? op.efficiency) !== op.efficiency) eff[op.id] = draft.eficiencia[op.id];
    }
    return { values: out, efficiency: eff };
  }, [values, draft]);
  const changeCount = Object.keys(changed.values).length + Object.keys(changed.efficiency).length;

  const withBusy = async (task: () => Promise<void>, ok: string, log: string) => {
    if (!context || busy) return;
    setBusy(true);
    try {
      await task();
      await logSystemEvent('CONTROL', 'AJUSTE MANUAL PANEL', userName, `Control manual de datos (${period}): ${log}`);
      say(ok, true);
      await load();
    } catch (err) {
      say(describeError(err), false);
    } finally {
      setBusy(false);
      setConfirmReset(null);
    }
  };

  const save = () => {
    if (!context || changeCount === 0 || !values) return;
    const parts: string[] = [];
    const label: Record<PanelMetricKey, string> = { piezas: 'piezas entregadas', prestamos: 'préstamos', paros: 'paros de máquina', minutos: 'horas paradas', alertas: 'alertas de inventario' };
    for (const [k, v] of Object.entries(changed.values) as [PanelMetricKey, number][]) {
      parts.push(`${label[k]} ${k === 'minutos' ? formatHours(values.minutos) : values[k]} → ${k === 'minutos' ? formatHours(v) : v}`);
    }
    for (const [id, v] of Object.entries(changed.efficiency)) {
      const op = values.operators.find(o => o.id === id);
      parts.push(`eficiencia de ${op?.name ?? id} ${op?.efficiency ?? 0}% → ${v}%`);
    }
    void withBusy(
      () => savePanelAdjustments(year, month, changed.values, changed.efficiency, context),
      `Cambios guardados en el Panel de ${period}.`,
      parts.join('; ')
    );
  };

  const reset = (part: PanelResetPart | 'TODO') => {
    if (!context) return;
    const parts: PanelResetPart[] = part === 'TODO' ? ['piezas', 'prestamos', 'paros', 'alertas', 'eficiencia'] : [part];
    const names: Record<PanelResetPart, string> = { piezas: 'piezas entregadas', prestamos: 'préstamos', paros: 'paros y horas paradas', minutos: 'paros y horas paradas', alertas: 'alertas de inventario', eficiencia: 'eficiencia de operadores' };
    const text = part === 'TODO' ? 'todos los indicadores del mes' : names[part];
    void withBusy(() => resetPanelParts(year, month, parts, context), `Se puso en 0: ${text} (${period}).`, `se puso en 0 ${text}`);
  };

  const resetButton = (part: PanelResetPart) =>
    confirmReset === part ? (
      <span className="ui-pop inline-flex gap-1.5">
        <button type="button" onClick={() => setConfirmReset(null)} className="min-h-9 rounded-lg bg-slate-100 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-200 cursor-pointer">No</button>
        <button type="button" disabled={busy} onClick={() => reset(part)} className="min-h-9 rounded-lg bg-red-600 px-2.5 text-xs font-bold text-white hover:bg-red-700 cursor-pointer disabled:opacity-60">Sí, poner en 0</button>
      </span>
    ) : (
      <button
        type="button"
        disabled={busy || loading}
        onClick={() => setConfirmReset(part)}
        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-white px-2.5 text-xs font-bold text-slate-700 transition hover:bg-soft cursor-pointer disabled:opacity-50"
        title="Poner en 0 este indicador del mes"
      >
        <RotateCcw className="size-3.5" strokeWidth={2.2} aria-hidden="true" />
        Poner en 0
      </button>
    );

  const auto = (n: number, unit = '') => (
    <span className="text-xs text-muted">Calculado por el sistema: {n}{unit}</span>
  );

  const numberClass = 'w-24 rounded-lg border border-gray-300 bg-white px-3 py-2 text-right text-sm font-bold min-h-11 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={String(month)} onChange={e => setMonth(Number(e.target.value))} aria-label="Mes" className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-bold">
          {MONTHS.map((m, i) => (
            <option key={m} value={String(i)}>{m}</option>
          ))}
        </Select>
        <Select value={String(year)} onChange={e => setYear(Number(e.target.value))} aria-label="Año" className="min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-bold">
          {years.map(y => (
            <option key={y} value={String(y)}>{y}</option>
          ))}
        </Select>
        {loading && (
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-muted" role="status">
            <RefreshCw className="size-3.5 animate-spin" strokeWidth={2.2} aria-hidden="true" /> Calculando
          </span>
        )}
        {values?.hasAdjustments && !loading && (
          <span className="rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-xs font-bold text-orange-800">Este mes tiene ajustes manuales</span>
        )}
      </div>

      <p className="text-[13px] text-muted">
        Escribe el número correcto y toca <strong>Guardar cambios</strong>. En el mes en curso, lo que pase después se sigue sumando
        al número que escribas. Los datos en tiempo real (herramientas prestadas ahora, máquinas paradas ahora y artículos bajo mínimo) no se editan aquí.
      </p>

      {isFuture ? (
        <p className="rounded-lg bg-soft p-3 text-sm font-bold text-muted">Ese mes todavía no llega.</p>
      ) : draft && values ? (
        <>
          <div className="ui-stagger flex flex-col divide-y divide-line rounded-xl border border-line">
            {([
              { key: 'piezas', label: 'Piezas entregadas', unit: 'piezas' },
              { key: 'prestamos', label: 'Préstamos en el mes', unit: 'préstamos' },
              { key: 'alertas', label: 'Alertas de inventario en el mes', unit: 'alertas' }
            ] as const).map(row => (
              <div key={row.key} className="ui-reveal flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-ink">{row.label}</div>
                  {auto(values.raw[row.key])}
                </div>
                <div className="flex items-center gap-2">
                  <NumberInput aria-label={row.label} value={draft[row.key]} min={0} max={999999} onValueChange={v => setDraft({ ...draft, [row.key]: v })} className={numberClass} />
                  {resetButton(row.key)}
                </div>
              </div>
            ))}
            <div className="ui-reveal flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <div className="text-sm font-extrabold text-ink">Paros de máquina y horas paradas</div>
                <span className="text-xs text-muted">
                  Calculado por el sistema: {values.raw.paros} paros · {formatHours(values.raw.minutos)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                  Paros
                  <NumberInput aria-label="Paros de máquina" value={draft.paros} min={0} max={99999} onValueChange={v => setDraft({ ...draft, paros: v })} className={`${numberClass} w-20`} />
                </label>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                  Horas
                  <NumberInput aria-label="Horas paradas" value={draft.horas} min={0} max={9999} onValueChange={v => setDraft({ ...draft, horas: v })} className={`${numberClass} w-20`} />
                </label>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                  Min
                  <NumberInput aria-label="Minutos parados" value={draft.minutos} min={0} max={59} onValueChange={v => setDraft({ ...draft, minutos: v })} className={`${numberClass} w-16`} />
                </label>
                {resetButton('paros')}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-line">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-slate-50 p-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">Eficiencia de operadores (%)</h4>
              {values.operators.length > 0 && resetButton('eficiencia')}
            </div>
            {values.operators.length === 0 ? (
              <p className="p-3 text-sm text-muted">No hay cuentas con rol Operador.</p>
            ) : (
              <div className="ui-stagger divide-y divide-line">
                {values.operators.map(op => (
                  <div key={op.id} className="ui-reveal flex items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-ink">{op.name}</div>
                      {auto(op.raw, '%')}
                    </div>
                    <NumberInput
                      aria-label={`Eficiencia de ${op.name}`}
                      value={draft.eficiencia[op.id] ?? op.efficiency}
                      min={0}
                      max={100}
                      onValueChange={v => setDraft({ ...draft, eficiencia: { ...draft.eficiencia, [op.id]: v } })}
                      className={`${numberClass} w-20`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="sticky -bottom-5 z-10 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-white px-5 py-3 sm:-bottom-7 sm:-mx-7 sm:-mb-7 sm:px-7">
            <div className="flex flex-wrap gap-2">
              {confirmReset === 'TODO' ? (
                <span className="ui-pop inline-flex gap-1.5">
                  <button type="button" onClick={() => setConfirmReset(null)} className="min-h-11 rounded-lg bg-slate-100 px-3 text-sm font-bold text-slate-700 hover:bg-slate-200 cursor-pointer">No</button>
                  <button type="button" disabled={busy} onClick={() => reset('TODO')} className="min-h-11 rounded-lg bg-red-600 px-3 text-sm font-bold text-white hover:bg-red-700 cursor-pointer disabled:opacity-60">Sí, todo el mes en 0</button>
                </span>
              ) : (
                <button type="button" disabled={busy || loading} onClick={() => setConfirmReset('TODO')} className="min-h-11 rounded-lg border border-red-200 bg-red-50 px-3 text-sm font-bold text-red-700 hover:bg-red-100 cursor-pointer disabled:opacity-50">
                  Poner todo el mes en 0
                </button>
              )}
              {values.hasAdjustments && (
                <button
                  type="button"
                  disabled={busy || loading}
                  onClick={() => context && void withBusy(() => clearPanelAdjustments(year, month), `Se quitaron los ajustes manuales de ${period}.`, 'se quitaron los ajustes manuales')}
                  className="min-h-11 rounded-lg border border-line bg-white px-3 text-sm font-bold text-slate-700 hover:bg-soft cursor-pointer disabled:opacity-50"
                  title="El Panel vuelve a mostrar solo lo que cuenta el sistema"
                >
                  Quitar ajustes manuales
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={busy || loading || changeCount === 0}
              onClick={save}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-orange-600 px-5 text-sm font-bold text-white shadow-xs transition hover:bg-orange-700 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="size-4" strokeWidth={2.2} aria-hidden="true" />
              {busy ? 'Guardando…' : changeCount > 0 ? `Guardar cambios (${changeCount})` : 'Guardar cambios'}
            </button>
          </div>
        </>
      ) : (
        <p className="text-sm text-muted">{context ? 'Cargando…' : 'Cargando datos del sistema…'}</p>
      )}
    </div>
  );
};
