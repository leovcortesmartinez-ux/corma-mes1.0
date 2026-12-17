import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import { Check, CircleAlert, LoaderCircle, Minus, Plus, Printer, X } from 'lucide-react';
import type { WorkOrder, WorkOrderStatus } from '../../../domain/entities/WorkOrder';
import {
  ROUTE_CELL_MAX_LENGTH,
  ROUTE_DEFAULT_ROWS,
  ROUTE_MAX_ROWS,
  ROUTE_MIN_ROWS,
  clampRouteRows,
  emptyRouteStep,
  type RouteStep
} from '../../../domain/entities/WorkOrderRoute';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { describeFirestoreError } from '../../services/firestoreErrors';
import cormaLogo from '../../../Images/CORMA_logo2.png';

interface WorkOrderTravelerProps {
  order: WorkOrder;
  onClose: () => void;
  /** Administrador y Operador pueden llenar la ruta (igual que las reglas de Firestore) */
  canEdit?: boolean;
  /** Avisa a la vista que abrió la hoja que la ruta se guardó */
  onRouteSaved?: (orderId: string, route: RouteStep[]) => void;
}

const STAGES: WorkOrderStatus[] = ['Pendiente', 'Asignado', 'Trabajando', 'Inspección', 'Terminada'];
/** Espera tras la última tecla antes de guardar la ruta */
const AUTOSAVE_MS = 900;

const ROUTE_COLUMNS: { key: keyof RouteStep; label: string; width?: string; align: 'left' | 'center' }[] = [
  { key: 'operation', label: 'Operación', align: 'left' },
  { key: 'machine', label: 'Máquina o herramienta', width: 'w-[15%]', align: 'center' },
  { key: 'measuring', label: 'Equipo de medición', width: 'w-[15%]', align: 'center' },
  { key: 'time', label: 'Tiempo de operación', width: 'w-[12%]', align: 'center' },
  { key: 'operator', label: 'Operario', width: 'w-[18%]', align: 'center' }
];

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

const workOrderRepository = new FirestoreWorkOrderRepository();

const formatDate = (dateStr: string) => {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-');
  return y && m && d ? `${d}/${m}/${y}` : dateStr;
};

/** Enlace que abre la orden en CORMA MES al escanear el QR. */
export const buildOrderLink = (orderId: string) =>
  `${window.location.origin}${window.location.pathname}?ot=${encodeURIComponent(orderId)}`;

/**
 * Hoja de ruta (Job Traveler) lista para imprimir o guardar en PDF.
 * Solo muestra datos que existen hoy en la orden; al pie quedan los
 * espacios para firmar la liberación a mano.
 */
export const WorkOrderTraveler = ({ order, onClose, canEdit = false, onRouteSaved }: WorkOrderTravelerProps) => {
  // Ruta de operaciones: se llena en pantalla y se guarda sola en la orden
  const [rows, setRows] = useState(() => clampRouteRows(order.route.length || ROUTE_DEFAULT_ROWS));
  const [rowsInput, setRowsInput] = useState(() => String(clampRouteRows(order.route.length || ROUTE_DEFAULT_ROWS)));
  const [steps, setSteps] = useState<RouteStep[]>(() => {
    const initial = order.route.map(step => ({ ...step }));
    while (initial.length < ROUTE_MAX_ROWS) initial.push(emptyRouteStep());
    return initial;
  });
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');

  // Lo último que falta por guardar, para guardarlo al cerrar o imprimir
  const pendingRef = useRef<RouteStep[] | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const onRouteSavedRef = useRef(onRouteSaved);
  onRouteSavedRef.current = onRouteSaved;

  const persist = useCallback(
    async (route: RouteStep[]) => {
      setSaveState('saving');
      try {
        await workOrderRepository.updateRoute(order.id, route);
        onRouteSavedRef.current?.(order.id, route);
        setSaveState(current => (current === 'saving' ? 'saved' : current));
      } catch (error) {
        const message = describeFirestoreError(error);
        setSaveError(
          message === 'No se pudieron cargar los datos. Intenta de nuevo.'
            ? 'No se pudo guardar la ruta. Intenta de nuevo.'
            : message
        );
        setSaveState('error');
      }
    },
    [order.id]
  );

  const flushPending = useCallback(() => {
    window.clearTimeout(timerRef.current);
    const route = pendingRef.current;
    pendingRef.current = null;
    if (route) void persist(route);
  }, [persist]);

  const scheduleSave = (nextSteps: RouteStep[], nextRows: number) => {
    if (!canEdit) return;
    const route = nextSteps.slice(0, nextRows).map(step => ({ ...step }));
    pendingRef.current = route;
    setSaveState('pending');
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      if (pendingRef.current === route) pendingRef.current = null;
      void persist(route);
    }, AUTOSAVE_MS);
  };

  const updateCell = (index: number, key: keyof RouteStep, value: string) => {
    const next = steps.map((step, i) => (i === index ? { ...step, [key]: value.slice(0, ROUTE_CELL_MAX_LENGTH) } : step));
    setSteps(next);
    scheduleSave(next, rows);
  };

  const applyRows = (value: number) => {
    const next = clampRouteRows(value);
    setRowsInput(String(next));
    if (next === rows) return;
    setRows(next);
    scheduleSave(steps, next);
  };

  const handleClose = useCallback(() => {
    flushPending();
    onClose();
  }, [flushPending, onClose]);

  const handlePrint = () => {
    flushPending();
    window.print();
  };

  // Al desmontar, guarda lo que haya quedado pendiente
  useEffect(() => () => flushPending(), [flushPending]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    const previousTitle = document.title;
    // El nombre sugerido del PDF sale del título de la página
    document.title = `Hoja de ruta ${order.folio}`;
    return () => {
      window.removeEventListener('keydown', onKey);
      document.title = previousTitle;
    };
  }, [order.id, handleClose]);

  const stageIndex = STAGES.indexOf(order.status);
  const printedAt = new Date().toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
  const contact = [order.customerPhone, order.customerEmail].filter(Boolean).join(' · ');

  const field = (label: string, value: string, strong = false) => (
    <div className="traveler-field">
      <div className="text-[10px] font-extrabold uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-0.5 break-words text-[13px] ${strong ? 'font-extrabold' : 'font-semibold'}`}>{value || '—'}</div>
    </div>
  );

  /** Espacio amplio para firmar o escribir a mano, con la línea al pie. */
  const signBox = (label: string) => (
    <div className="traveler-field flex flex-col">
      <div className="traveler-sign-space h-20 border-b-2 border-ink" aria-label={`${label}: espacio para firmar a mano`} />
      <div className="mt-1.5 text-center text-[11px] font-extrabold uppercase tracking-wider">{label}</div>
    </div>
  );

  return createPortal(
    <div
      className="traveler-overlay fixed inset-0 z-[300] overflow-y-auto bg-[#1C1714]/55 p-3 backdrop-blur-xs animate-fadeIn sm:p-8"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Hoja de ruta de la orden ${order.folio}`}
    >
      {/* Barra de herramientas (no se imprime) */}
      <div
        className="no-print mx-auto mb-3 flex max-w-[816px] flex-wrap items-center gap-2 rounded-xl bg-white p-2.5 shadow-lg"
        onClick={e => e.stopPropagation()}
      >
        <p className="hidden min-w-0 flex-1 px-2 text-sm font-extrabold sm:block">
          Hoja de ruta · <span className="font-mono">{order.folio}</span>
        </p>
        <div className="flex items-center gap-1.5" role="group" aria-label="Renglones de la ruta de operaciones">
          <label htmlFor="traveler-rows" className="px-1 text-xs font-extrabold text-muted">
            Renglones
          </label>
          <button
            type="button"
            onClick={() => applyRows(rows - 1)}
            disabled={rows <= ROUTE_MIN_ROWS}
            className="ui-btn-ghost !px-2"
            aria-label="Quitar un renglón"
          >
            <Minus className="size-4" strokeWidth={2.4} aria-hidden="true" />
          </button>
          <input
            id="traveler-rows"
            type="number"
            inputMode="numeric"
            min={ROUTE_MIN_ROWS}
            max={ROUTE_MAX_ROWS}
            value={rowsInput}
            onChange={e => setRowsInput(e.target.value)}
            onBlur={() => applyRows(Number(rowsInput))}
            onKeyDown={e => {
              if (e.key === 'Enter') applyRows(Number(rowsInput));
            }}
            className="ui-input w-16 text-center font-extrabold"
          />
          <button
            type="button"
            onClick={() => applyRows(rows + 1)}
            disabled={rows >= ROUTE_MAX_ROWS}
            className="ui-btn-ghost !px-2"
            aria-label="Agregar un renglón"
          >
            <Plus className="size-4" strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
        <button type="button" onClick={handlePrint} className="ui-btn-brand flex-1 sm:flex-none">
          <Printer className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          Imprimir o guardar PDF
        </button>
        <button type="button" onClick={handleClose} className="ui-btn-ghost" aria-label="Cerrar hoja de ruta">
          <X className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          Cerrar
        </button>
      </div>

      {/* Hoja tamaño carta */}
      <article
        className="traveler-sheet mx-auto max-w-[816px] rounded-xl bg-white p-5 text-ink shadow-lg sm:p-9"
        onClick={e => e.stopPropagation()}
      >
        {/* Encabezado */}
        <header className="flex items-start gap-4 border-b-2 border-ink pb-4">
          <img src={cormaLogo} alt="CORMA" className="h-auto w-14 object-contain" />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold leading-tight text-muted">
              Mecanizados Metálicos Industriales Corma S.A. de C.V.
            </div>
            <h1 className="mt-1 text-xl font-extrabold uppercase tracking-tight sm:text-2xl">Hoja de ruta</h1>
            <div className="mt-1 text-[11px] font-semibold text-muted">Orden de trabajo · Impresa el {printedAt}</div>
          </div>
          <div className="flex shrink-0 flex-col items-center gap-1">
            <QRCodeSVG value={buildOrderLink(order.id)} size={92} level="M" marginSize={0} />
            <span className="text-[9px] font-bold text-muted">Escanear para abrir</span>
          </div>
        </header>

        {/* Folio y estado */}
        <section className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-muted">Folio</div>
            <div className="break-all font-mono text-2xl font-extrabold">{order.folio}</div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <span className="rounded-md border-2 border-ink px-2.5 py-1 text-xs font-extrabold uppercase">
              Prioridad: {order.priority === 'Critica' ? 'Crítica' : order.priority}
            </span>
            <span className="rounded-md bg-ink px-2.5 py-1 text-xs font-extrabold uppercase text-white">
              Estado: {order.status}
            </span>
          </div>
        </section>

        {/* Avance por etapa */}
        <ol className="mt-4 grid grid-cols-5 gap-1" aria-label="Etapas de la orden">
          {STAGES.map((stage, i) => (
            <li key={stage} className="text-center">
              <div
                className={`h-2 rounded-full ${i <= stageIndex ? 'bg-ink' : 'border border-slate-300 bg-white'}`}
                aria-hidden="true"
              />
              <div className={`mt-1 text-[10px] ${i === stageIndex ? 'font-extrabold' : 'font-semibold text-muted'}`}>
                {stage}
              </div>
            </li>
          ))}
        </ol>

        {/* Datos de la orden (existentes en el sistema) */}
        <section className="mt-5">
          <h2 className="traveler-h2">Datos de la orden</h2>
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            {field('Pieza / trabajo', order.partName, true)}
            {field('Cliente', order.client, true)}
            {field('Contacto del cliente', contact)}
            {field('Material', order.materialType, true)}
            {field('Cantidad de piezas', String(order.quantity), true)}
            {field('Fecha de entrega', formatDate(order.dueDate), true)}
            <div className="col-span-2 sm:col-span-3">
              {field('Operadores asignados', order.assignedOperators.join(', ') || 'Sin asignar')}
            </div>
          </div>
        </section>

        {/* Notas */}
        <section className="mt-5">
          <h2 className="traveler-h2">Descripción y notas de maquinado</h2>
          <p className="min-h-12 whitespace-pre-wrap break-words rounded-lg border border-slate-300 p-3 text-[13px]">
            {order.description || 'Sin notas registradas.'}
          </p>
          {order.attachments.length > 0 && (
            <p className="mt-2 break-words text-[12px]">
              <span className="font-extrabold">Planos y archivos en CORMA MES:</span>{' '}
              {order.attachments.map(a => a.name).join(' · ')}
            </p>
          )}
        </section>

        {/* Ruta de operaciones: se llena en pantalla y se imprime ya escrita */}
        <section className="mt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="traveler-h2 flex-1">Ruta de operaciones</h2>
            <RouteSaveStatus canEdit={canEdit} state={saveState} error={saveError} />
          </div>
          <div className="overflow-x-auto">
            <table className="traveler-table w-full min-w-[620px] table-fixed border-collapse text-[11px]">
              <thead>
                <tr>
                  <th className="w-10 text-center">No.</th>
                  {ROUTE_COLUMNS.map(col => (
                    <th key={col.key} className={`${col.width ?? ''} text-center`}>
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {steps.slice(0, rows).map((step, i) => (
                  <tr key={i}>
                    <td className="text-center font-mono font-bold">{i + 1}</td>
                    {ROUTE_COLUMNS.map(col => (
                      <td key={col.key} className={col.align === 'left' ? 'text-left' : 'text-center'}>
                        {canEdit && (
                          <textarea
                            value={step[col.key]}
                            onChange={e => updateCell(i, col.key, e.target.value)}
                            rows={2}
                            maxLength={ROUTE_CELL_MAX_LENGTH}
                            aria-label={`${col.label}, renglón ${i + 1}`}
                            className={`traveler-cell-input ${col.align === 'left' ? 'text-left' : 'text-center'}`}
                          />
                        )}
                        <span className={canEdit ? 'traveler-cell-print' : 'traveler-cell-text'}>{step[col.key]}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Liberación */}
        <section className="traveler-signs mt-8 grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-3">
          {signBox('Liberó')}
          {signBox('Fecha de liberación')}
          {signBox('Firma de calidad')}
        </section>

        <footer className="mt-6 border-t border-slate-300 pt-3 text-[10px] font-semibold text-muted">
          Documento generado por CORMA MES. Este papel acompaña a la pieza en todo el proceso; escanea el código QR
          para abrir la orden en el sistema.
        </footer>
      </article>
    </div>,
    document.body
  );
};

/** Aviso discreto del guardado automático de la ruta (no se imprime). */
const RouteSaveStatus = ({ canEdit, state, error }: { canEdit: boolean; state: SaveState; error: string }) => {
  if (!canEdit) {
    return (
      <span className="no-print mb-2 text-[11px] font-semibold text-muted">
        Solo Administrador u Operador pueden llenar la ruta.
      </span>
    );
  }
  const base = 'no-print mb-2 inline-flex items-center gap-1 text-[11px] font-bold';
  switch (state) {
    case 'pending':
    case 'saving':
      return (
        <span className={`${base} text-muted`} aria-live="polite">
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          Guardando…
        </span>
      );
    case 'saved':
      return (
        <span className={`${base} text-emerald-700`} aria-live="polite">
          <Check className="size-3.5" strokeWidth={2.6} aria-hidden="true" />
          Ruta guardada en la orden
        </span>
      );
    case 'error':
      return (
        <span className={`${base} text-red-700`} role="alert">
          <CircleAlert className="size-3.5" aria-hidden="true" />
          {error}
        </span>
      );
    default:
      return (
        <span className={`${base} text-muted`}>Escribe en la tabla; se guarda sola en la orden.</span>
      );
  }
};
