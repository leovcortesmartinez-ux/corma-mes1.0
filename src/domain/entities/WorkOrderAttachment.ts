/**
 * Archivo adjunto a una orden de trabajo (plano, hoja de especificaciones,
 * foto de croquis…). El archivo vive en Vercel Blob (almacén privado); en
 * Firestore solo se guardan estos metadatos dentro de workOrders/{id}.attachments.
 */
export interface WorkOrderAttachment {
  /** Identificador estable dentro de la orden (para quitarlo sin ambigüedad) */
  id: string;
  /** Nombre original del archivo, como lo vio quien lo subió */
  name: string;
  /** Ruta dentro del almacén: ordenes/<idOrden>/<archivo-con-sufijo> */
  pathname: string;
  contentType: string;
  /** Tamaño en bytes */
  size: number;
  /** Fecha de subida (ms desde 1970) */
  uploadedAt: number;
  uploadedBy: string;
}

/** Tipos aceptados: mismas reglas que valida api/adjuntos.ts */
export const ATTACHMENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png'
};

export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES).map(ext => `.${ext}`).join(',');
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const ATTACHMENT_MAX_PER_ORDER = 10;

export const attachmentExtension = (fileName: string): string =>
  (fileName.split('.').pop() || '').toLowerCase();

export type AttachmentKind = 'pdf' | 'excel' | 'imagen';

export const attachmentKind = (att: Pick<WorkOrderAttachment, 'name' | 'contentType'>): AttachmentKind => {
  const ext = attachmentExtension(att.name);
  if (ext === 'pdf') return 'pdf';
  if (['xlsx', 'xls', 'csv'].includes(ext)) return 'excel';
  return 'imagen';
};

/** Devuelve el motivo en español si el archivo no se puede adjuntar, o null si está bien. */
export const validateAttachmentFile = (file: { name: string; size: number }): string | null => {
  const ext = attachmentExtension(file.name);
  if (!ATTACHMENT_TYPES[ext]) {
    return `"${file.name}" no es PDF, Excel (.xlsx, .xls, .csv) ni imagen (.jpg, .png).`;
  }
  if (file.size <= 0) return `"${file.name}" está vacío.`;
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return `"${file.name}" pesa más de ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.`;
  }
  return null;
};

export const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  const gb = bytes / 1024 / 1024 / 1024;
  return `${Number.isInteger(gb) ? gb : gb.toFixed(2)} GB`;
};

/** Lee el arreglo guardado en Firestore descartando entradas incompletas. */
export const parseAttachments = (raw: unknown): WorkOrderAttachment[] => {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is WorkOrderAttachment =>
      !!a && typeof a === 'object' &&
      typeof (a as WorkOrderAttachment).id === 'string' &&
      typeof (a as WorkOrderAttachment).pathname === 'string' &&
      typeof (a as WorkOrderAttachment).name === 'string'
  );
};

/** Almacenamiento incluido en el plan gratis (Hobby) de Vercel Blob: 1 GB. */
export const ATTACHMENT_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024;
