import { useRef, useState, type DragEvent } from 'react';
import { ExternalLink, FileImage, FileSpreadsheet, FileText, LoaderCircle, Paperclip, Upload, X } from 'lucide-react';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_PER_ORDER,
  attachmentKind,
  formatFileSize,
  validateAttachmentFile,
  type WorkOrderAttachment
} from '../../../domain/entities/WorkOrderAttachment';
import type { WorkOrder } from '../../../domain/entities/WorkOrder';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { deleteAttachmentFiles, openAttachment, uploadAttachment } from '../../services/attachmentsApi';
import { logSystemEvent } from '../../services/systemLogger';
import { ModalCloseButton } from './ModalCloseButton';

const KIND_STYLE = {
  pdf: { Icon: FileText, tone: 'bg-red-50 text-red-700', label: 'PDF' },
  excel: { Icon: FileSpreadsheet, tone: 'bg-emerald-50 text-emerald-700', label: 'Excel' },
  imagen: { Icon: FileImage, tone: 'bg-sky-50 text-sky-700', label: 'Imagen' }
} as const;

const formatUploadedAt = (ms: number) =>
  new Date(ms).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });

/* ---------- Fila de un archivo ---------- */
interface FileRowProps {
  name: string;
  contentType: string;
  detail: string;
  onOpen?: () => void;
  opening?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
  disabled?: boolean;
}

export const FileRow = ({ name, contentType, detail, onOpen, opening, onRemove, removeLabel = 'Quitar', disabled }: FileRowProps) => {
  const { Icon, tone, label } = KIND_STYLE[attachmentKind({ name, contentType })];
  return (
    <li className="flex items-center gap-3 rounded-xl border border-line bg-white p-2.5 sm:p-3">
      <span className={`grid size-11 shrink-0 place-items-center rounded-lg ${tone}`} title={label}>
        <Icon className="size-5" strokeWidth={2} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-ink" title={name}>{name}</p>
        <p className="truncate text-xs text-muted">{detail}</p>
      </div>
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          disabled={disabled || opening}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-sm font-bold text-ink transition hover:bg-soft disabled:cursor-wait disabled:opacity-60 cursor-pointer"
        >
          {opening ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <ExternalLink className="size-4" strokeWidth={2} aria-hidden="true" />
          )}
          Abrir
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`${removeLabel} ${name}`}
          title={removeLabel}
          className="grid size-11 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-red-50 hover:text-red-700 disabled:opacity-50 cursor-pointer"
        >
          <X className="size-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      )}
    </li>
  );
};

/* ---------- Zona para elegir archivos (toque o arrastre) ---------- */
interface FilePickerProps {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  /** Cuántos archivos más caben en la orden */
  remaining: number;
}

export const FilePicker = ({ onFiles, disabled, remaining }: FilePickerProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const full = remaining <= 0;

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsOver(false);
    if (disabled || full) return;
    onFiles(Array.from(e.dataTransfer.files));
  };

  return (
    <div
      onDragOver={e => { e.preventDefault(); if (!disabled && !full) setIsOver(true); }}
      onDragLeave={() => setIsOver(false)}
      onDrop={onDrop}
    >
      <button
        type="button"
        disabled={disabled || full}
        onClick={() => inputRef.current?.click()}
        className={`flex min-h-16 w-full items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-3 text-left transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${
          isOver ? 'border-orange-500 bg-orange-50' : 'border-line bg-soft/60 hover:border-orange-400 hover:bg-orange-50/60'
        }`}
      >
        <Upload className="size-6 shrink-0 text-orange-600" strokeWidth={2} aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-sm font-extrabold text-ink">
            {full ? `Límite de ${ATTACHMENT_MAX_PER_ORDER} archivos por orden` : 'Adjuntar plano o archivo'}
          </span>
          <span className="block text-xs text-muted">
            PDF, Excel o foto (JPG/PNG) · hasta {ATTACHMENT_MAX_BYTES / 1024 / 1024} MB c/u
          </span>
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ATTACHMENT_ACCEPT}
        className="hidden"
        onChange={e => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
};

/** Separa los archivos válidos de los rechazados (con motivo) respetando el límite por orden. */
export const pickValidFiles = (files: File[], remaining: number): { valid: File[]; errors: string[] } => {
  const errors: string[] = [];
  const valid: File[] = [];
  for (const file of files) {
    const problem = validateAttachmentFile(file);
    if (problem) errors.push(problem);
    else if (valid.length >= remaining) errors.push(`"${file.name}" no cabe: máximo ${ATTACHMENT_MAX_PER_ORDER} archivos por orden.`);
    else valid.push(file);
  }
  return { valid, errors };
};

export const attachmentDetail = (att: WorkOrderAttachment) =>
  `${formatFileSize(att.size)} · ${att.uploadedBy} · ${formatUploadedAt(att.uploadedAt)}`;

/* ---------- Ventana "Planos y notas" de una orden ---------- */
interface WorkOrderFilesModalProps {
  order: WorkOrder;
  canEdit: boolean;
  userName: string;
  onClose: () => void;
  onChanged: (orderId: string, attachments: WorkOrderAttachment[]) => void;
  showToast: (message: string, type: 'error' | 'success') => void;
}

const repository = new FirestoreWorkOrderRepository();

export const WorkOrderFilesModal = ({ order, canEdit, userName, onClose, onChanged, showToast }: WorkOrderFilesModalProps) => {
  const [attachments, setAttachments] = useState<WorkOrderAttachment[]>(order.attachments);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const open = async (att: WorkOrderAttachment) => {
    setOpeningId(att.id);
    try {
      await openAttachment(att);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudo abrir el archivo.', 'error');
    } finally {
      setOpeningId(null);
    }
  };

  const addFiles = async (files: File[]) => {
    const { valid, errors } = pickValidFiles(files, ATTACHMENT_MAX_PER_ORDER - attachments.length);
    if (errors.length) showToast(errors.join(' '), 'error');
    if (!valid.length) return;
    const uploaded: WorkOrderAttachment[] = [];
    try {
      for (const [i, file] of valid.entries()) {
        const prefix = valid.length > 1 ? `Subiendo ${i + 1} de ${valid.length}` : 'Subiendo';
        setBusy(`${prefix}…`);
        uploaded.push(await uploadAttachment(order.id, file, userName, p => setBusy(`${prefix} · ${Math.round(p)}%`)));
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudo subir el archivo.', 'error');
    }
    if (uploaded.length) {
      try {
        setBusy('Guardando…');
        const next = await repository.updateAttachments(order.id, { add: uploaded }, ATTACHMENT_MAX_PER_ORDER);
        setAttachments(next);
        onChanged(order.id, next);
        await logSystemEvent('KANBAN', 'ADJUNTAR PLANO', userName,
          `adjuntó ${uploaded.map(a => a.name).join(', ')} al trabajo: ${order.partName}`);
        showToast(uploaded.length === 1 ? 'Archivo adjuntado.' : `${uploaded.length} archivos adjuntados.`, 'success');
      } catch (error) {
        // Si no se pudo registrar en la orden, no dejamos archivos huérfanos
        deleteAttachmentFiles(uploaded.map(a => a.pathname)).catch(() => {});
        showToast(error instanceof Error ? error.message : 'No se pudo guardar el adjunto en la orden.', 'error');
      }
    }
    setBusy(null);
  };

  const remove = async (att: WorkOrderAttachment) => {
    setConfirmRemoveId(null);
    setBusy('Quitando…');
    try {
      const next = await repository.updateAttachments(order.id, { removeIds: [att.id] }, ATTACHMENT_MAX_PER_ORDER);
      setAttachments(next);
      onChanged(order.id, next);
      // El registro en la orden ya se quitó; si el borrado del archivo falla solo queda un archivo sin referencia
      deleteAttachmentFiles([att.pathname]).catch(err => console.warn('[adjuntos] no se borró el archivo', err));
      await logSystemEvent('KANBAN', 'QUITAR PLANO', userName, `quitó ${att.name} del trabajo: ${order.partName}`);
      showToast(`"${att.name}" se quitó de la orden.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudo quitar el archivo.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const tryClose = () => {
    if (!busy) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1714]/45 p-4 backdrop-blur-xs animate-fadeIn" onClick={tryClose}>
      <div
        className="relative w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl animate-scaleUp sm:p-7"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Planos y notas de ${order.partName}`}
      >
        <ModalCloseButton />
        <div className="ui-modal-head [--modal-head-top:-1.25rem] sm:[--modal-head-top:-1.75rem] -mx-5 -mt-5 px-5 pt-5 sm:-mx-7 sm:-mt-7 sm:px-7 sm:pt-7 mb-5 border-b border-gray-100 pb-3 pr-14">
          <h2 className="flex items-center gap-2 text-lg font-extrabold uppercase tracking-wide text-slate-900">
            <Paperclip className="size-5 shrink-0 text-orange-600" strokeWidth={2.2} aria-hidden="true" />
            Planos y notas
          </h2>
          <p className="mt-0.5 truncate text-sm text-muted">
            <span className="font-bold text-ink">{order.partName}</span> · <span className="font-mono">{order.folio}</span>
          </p>
        </div>

        <section className="mb-5">
          <h3 className="mb-1.5 text-xs font-extrabold uppercase tracking-wider text-muted">Notas de maquinado</h3>
          <p className="whitespace-pre-wrap break-words rounded-xl bg-soft/70 p-3 text-sm leading-relaxed text-ink">
            {order.description?.trim() || 'Sin notas registradas.'}
          </p>
        </section>

        <section>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-muted">Archivos adjuntos</h3>
            <span className="text-xs font-bold text-muted">{attachments.length} de {ATTACHMENT_MAX_PER_ORDER}</span>
          </div>

          {attachments.length === 0 ? (
            <p className="mb-3 rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted">
              Esta orden todavía no tiene planos ni archivos.
            </p>
          ) : (
            <ul className="mb-3 space-y-2">
              {attachments.map(att => (
                <div key={att.id}>
                  <FileRow
                    name={att.name}
                    contentType={att.contentType}
                    detail={attachmentDetail(att)}
                    onOpen={() => open(att)}
                    opening={openingId === att.id}
                    onRemove={canEdit ? () => setConfirmRemoveId(att.id) : undefined}
                    disabled={!!busy}
                  />
                  {confirmRemoveId === att.id && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-end gap-2 rounded-lg bg-red-50 p-2 text-sm">
                      <span className="mr-auto font-bold text-red-800">¿Quitar este archivo de la orden?</span>
                      <button type="button" onClick={() => setConfirmRemoveId(null)} className="min-h-10 rounded-lg bg-white px-3 font-bold text-slate-700 cursor-pointer">
                        No
                      </button>
                      <button type="button" onClick={() => remove(att)} className="min-h-10 rounded-lg bg-red-600 px-3 font-bold text-white hover:bg-red-700 cursor-pointer">
                        Sí, quitar
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </ul>
          )}

          {canEdit && (
            <FilePicker onFiles={addFiles} disabled={!!busy} remaining={ATTACHMENT_MAX_PER_ORDER - attachments.length} />
          )}
          {busy && (
            <p className="mt-3 flex items-center gap-2 text-sm font-bold text-orange-700" role="status">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              {busy}
            </p>
          )}
        </section>

        <div className="mt-6 flex justify-end border-t border-gray-100 pt-4">
          <button type="button" onClick={tryClose} disabled={!!busy} className="min-h-11 rounded-lg bg-slate-100 px-5 text-sm font-bold text-slate-700 transition hover:bg-slate-200 disabled:opacity-60 cursor-pointer">
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
