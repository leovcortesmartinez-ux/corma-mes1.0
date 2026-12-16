import { upload } from '@vercel/blob/client';
import { auth } from '../database/firebase';
import {
  ATTACHMENT_TYPES,
  attachmentExtension,
  validateAttachmentFile,
  type WorkOrderAttachment
} from '../../domain/entities/WorkOrderAttachment';

/**
 * Cliente de la función del servidor api/adjuntos.ts (Vercel Blob privado).
 * El archivo viaja directo del navegador al almacén; la función solo da
 * permiso (validando la sesión) y firma los enlaces para abrirlo.
 */
const ENDPOINT = '/api/adjuntos';

const sessionToken = async (): Promise<string> => {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  return token;
};

const callApi = async (body: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const token = await sessionToken();
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error('Sin conexión con el almacén de planos. Revisa el internet de este equipo.');
  }
  let data: Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    /* respuesta sin JSON */
  }
  if (!res.ok) {
    if (res.status === 404 && !data.error) {
      throw new Error('El almacén de planos no está disponible en este entorno (solo funciona en Vercel).');
    }
    throw new Error(typeof data.error === 'string' ? data.error : `El almacén de planos respondió con error ${res.status}.`);
  }
  return data;
};

/** Nombre seguro para la ruta: sin acentos, espacios ni símbolos raros. */
const safeFileName = (name: string): string => {
  const ext = attachmentExtension(name);
  const base = name
    .slice(0, name.length - (ext ? ext.length + 1 : 0))
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'archivo';
  return ext ? `${base}.${ext}` : base;
};

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Traduce los errores del SDK de Vercel Blob a mensajes de piso. */
const describeUploadError = (error: unknown, fileName: string): Error => {
  const message = error instanceof Error ? error.message : String(error);
  if (/content type|contentType/i.test(message)) return new Error(`"${fileName}": tipo de archivo no permitido.`);
  if (/too large|maximumSize|file size/i.test(message)) return new Error(`"${fileName}" es demasiado grande.`);
  if (/Failed to fetch|NetworkError|network/i.test(message)) {
    return new Error(`No se pudo subir "${fileName}": revisa el internet de este equipo.`);
  }
  if (/Failed to retrieve the client token/i.test(message)) {
    return new Error(`No se pudo subir "${fileName}": el almacén de planos no respondió. Si estás en modo local, prueba en la versión de Vercel.`);
  }
  return new Error(`No se pudo subir "${fileName}": ${message}`);
};

/**
 * Sube un archivo a la carpeta de la orden y devuelve sus metadatos.
 * No los guarda en Firestore: eso lo hace el repositorio de órdenes.
 */
export const uploadAttachment = async (
  orderId: string,
  file: File,
  uploadedBy: string,
  onProgress?: (percentage: number) => void
): Promise<WorkOrderAttachment> => {
  const invalid = validateAttachmentFile(file);
  if (invalid) throw new Error(invalid);
  const token = await sessionToken();
  const contentType = ATTACHMENT_TYPES[attachmentExtension(file.name)];
  try {
    const blob = await upload(`ordenes/${orderId}/${safeFileName(file.name)}`, file, {
      access: 'private',
      handleUploadUrl: ENDPOINT,
      clientPayload: orderId,
      contentType,
      headers: { Authorization: `Bearer ${token}` },
      onUploadProgress: onProgress ? ({ percentage }) => onProgress(percentage) : undefined
    });
    return {
      id: newId(),
      name: file.name,
      pathname: blob.pathname,
      contentType,
      size: file.size,
      uploadedAt: Date.now(),
      uploadedBy: uploadedBy || 'Sin nombre'
    };
  } catch (error) {
    throw describeUploadError(error, file.name);
  }
};

/**
 * Abre el archivo en una pestaña nueva con un enlace temporal firmado.
 * La pestaña se abre ANTES de pedir el enlace para que el navegador
 * (sobre todo Safari en iPhone/iPad) no la bloquee como ventana emergente.
 */
export const openAttachment = async (att: WorkOrderAttachment): Promise<void> => {
  const tab = window.open('', '_blank');
  try {
    const data = await callApi({ accion: 'enlace', ruta: att.pathname, nombre: att.name });
    const url = typeof data.url === 'string' ? data.url : '';
    if (!url) throw new Error('El almacén de planos no devolvió el enlace.');
    if (tab && !tab.closed) tab.location.href = url;
    else window.location.assign(url);
  } catch (error) {
    tab?.close();
    throw error;
  }
};

/** Borra los archivos del almacén (al quitar adjuntos o eliminar la orden). */
export const deleteAttachmentFiles = async (pathnames: string[]): Promise<void> => {
  if (pathnames.length === 0) return;
  await callApi({ accion: 'eliminar', rutas: pathnames });
};
