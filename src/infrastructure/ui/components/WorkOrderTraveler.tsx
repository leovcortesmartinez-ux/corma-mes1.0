import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import { Printer, X } from 'lucide-react';
import type { WorkOrder, WorkOrderStatus } from '../../../domain/entities/WorkOrder';
import cormaLogo from '../../../Images/CORMA_logo2.png';

interface WorkOrderTravelerProps {
  order: WorkOrder;
  onClose: () => void;
}

const STAGES: WorkOrderStatus[] = ['Pendiente', 'Asignado', 'Trabajando', 'Inspección', 'Terminada'];
const ROUTE_ROWS = 6;

const formatDate = (dateStr: string) => {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-');
  return y && m && d ? `${d}/${m}/${y}` : dateStr;
};

/** Enlace que abre la orden en CORMA MES al escanear el QR. */
export const buildOrderLink = (orderId: string) =>
  `${window.location.origin}${window.location.pathname}?ot=${encodeURIComponent(orderId)}`;

/**
 * Hoja de Viajero (Job Traveler) lista para imprimir o guardar en PDF.
 * Solo muestra datos que existen hoy en la orden; plano, revisión y lote
 * de material quedan como espacios para llenar a mano.
 */
export const WorkOrderTraveler = ({ order, onClose }: WorkOrderTravelerProps) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previousTitle = document.title;
    // El nombre sugerido del PDF sale del título de la página
    document.title = `Hoja de viajero ${order.id}`;
    return () => {
      window.removeEventListener('keydown', onKey);
      document.title = previousTitle;
    };
  }, [order.id, onClose]);

  const stageIndex = STAGES.indexOf(order.status);
  const printedAt = new Date().toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
  const contact = [order.customerPhone, order.customerEmail].filter(Boolean).join(' · ');

  const field = (label: string, value: string, strong = false) => (
    <div className="traveler-field">
      <div className="text-[10px] font-extrabold uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-0.5 break-words text-[13px] ${strong ? 'font-extrabold' : 'font-semibold'}`}>{value || '—'}</div>
    </div>
  );

  const blank = (label: string) => (
    <div className="traveler-field">
      <div className="text-[10px] font-extrabold uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-3 border-b border-dashed border-slate-400" aria-label={`${label}: llenar a mano`} />
    </div>
  );

  return createPortal(
    <div
      className="traveler-overlay fixed inset-0 z-[300] overflow-y-auto bg-[#1C1714]/55 p-3 backdrop-blur-xs animate-fadeIn sm:p-8"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Hoja de viajero de la orden ${order.id}`}
    >
      {/* Barra de herramientas (no se imprime) */}
      <div
        className="no-print mx-auto mb-3 flex max-w-[816px] flex-wrap items-center gap-2 rounded-xl bg-white p-2.5 shadow-lg"
        onClick={e => e.stopPropagation()}
      >
        <p className="hidden min-w-0 flex-1 px-2 text-sm font-extrabold sm:block">
          Hoja de viajero · <span className="font-mono">{order.id}</span>
        </p>
        <button type="button" onClick={() => window.print()} className="ui-btn-brand flex-1 sm:flex-none">
          <Printer className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          Imprimir o guardar PDF
        </button>
        <button type="button" onClick={onClose} className="ui-btn-ghost" aria-label="Cerrar hoja de viajero">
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
            <h1 className="mt-1 text-xl font-extrabold uppercase tracking-tight sm:text-2xl">Hoja de viajero</h1>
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
            <div className="break-all font-mono text-2xl font-extrabold">{order.id}</div>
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

        {/* Datos que aún no existen en el sistema: se llenan a mano */}
        <section className="mt-5">
          <h2 className="traveler-h2">Plano y material (llenar a mano)</h2>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {blank('No. de plano')}
            {blank('Revisión')}
            {blank('Lote / colada')}
            {blank('Certificado')}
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

        {/* Ruta de operaciones */}
        <section className="mt-5">
          <h2 className="traveler-h2">Ruta de operaciones</h2>
          <div className="overflow-x-auto">
            <table className="traveler-table w-full min-w-[620px] border-collapse text-left text-[11px]">
              <thead>
                <tr>
                  <th className="w-10">Op.</th>
                  <th>Operación</th>
                  <th className="w-24">Máquina</th>
                  <th className="w-24">Operador</th>
                  <th className="w-20">Fecha</th>
                  <th className="w-14">Pzas OK</th>
                  <th className="w-14">Rechazo</th>
                  <th className="w-20">Firma</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: ROUTE_ROWS }, (_, i) => (
                  <tr key={i}>
                    <td className="font-mono font-bold">{(i + 1) * 10}</td>
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Liberación */}
        <section className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
          {blank('Inspección: liberó')}
          {blank('Fecha de liberación')}
          {blank('Firma de calidad')}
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
