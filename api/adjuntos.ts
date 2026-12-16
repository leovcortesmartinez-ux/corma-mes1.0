/**
 * Función de Vercel: planos y archivos adjuntos de las órdenes de trabajo.
 *
 * Los archivos se guardan en un almacén PRIVADO de Vercel Blob: nadie puede
 * abrirlos con solo conocer la dirección. Todo pasa por aquí y se valida con
 * la sesión de Firebase de quien lo pide.
 *
 *   POST {type:'blob.generate-client-token'}  → permiso para subir (solo Administrador)
 *   POST {type:'blob.upload-completed'}       → aviso firmado de Vercel Blob (sin uso)
 *   POST {accion:'enlace', ruta, nombre}      → enlace temporal (5 min) para abrir un archivo (cualquier cuenta)
 *   POST {accion:'eliminar', rutas:[...]}     → borra archivos del almacén (solo Administrador)
 *   GET  ?ruta&nombre&exp&firma               → entrega el archivo si el enlace es válido y vigente
 *
 * Variables de entorno en Vercel (Production y Preview):
 *   BLOB_READ_WRITE_TOKEN     la crea Vercel al conectar el almacén Blob al proyecto
 *   FIREBASE_SERVICE_ACCOUNT  la misma que usa api/cuentas.ts
 */
import { del, get } from '@vercel/blob';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { createHmac, timingSafeEqual } from 'node:crypto';

/* ---------- Mismas reglas que src/domain/entities/WorkOrderAttachment.ts ---------- */
const ALLOWED_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'image/jpeg',
  'image/png'
];
const MAX_BYTES = 25 * 1024 * 1024;
const ROOT = 'ordenes/';
const LINK_TTL_MS = 5 * 60 * 1000;
const MEMBER_ROLES = ['Administrador', 'Operador', 'RH'];

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });

/* ---------- Firebase Admin (igual que api/cuentas.ts) ---------- */
let adminApp: App | null = null;

const getAdmin = (): { auth: Auth; db: Firestore } => {
  if (!adminApp) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new HttpError(503, 'Falta configurar FIREBASE_SERVICE_ACCOUNT en Vercel.');
    let credentials: { project_id?: string; client_email?: string; private_key?: string };
    try {
      credentials = JSON.parse(raw);
    } catch {
      throw new HttpError(503, 'FIREBASE_SERVICE_ACCOUNT no es un JSON válido.');
    }
    adminApp =
      getApps()[0] ??
      initializeApp({
        credential: cert({
          projectId: credentials.project_id,
          clientEmail: credentials.client_email,
          privateKey: credentials.private_key
        })
      });
  }
  return { auth: getAuth(adminApp), db: getFirestore(adminApp) };
};

const blobToken = (): string => {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    throw new HttpError(503, 'El almacén de planos no está conectado (falta BLOB_READ_WRITE_TOKEN en Vercel). Avisa al administrador del sistema.');
  }
  return token;
};

/** Verifica la sesión y devuelve el rol de la cuenta. */
const requireRole = async (request: Request, roles: string[], deniedMessage: string): Promise<string> => {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new HttpError(401, 'Tu sesión expiró. Vuelve a iniciar sesión.');
  const { auth, db } = getAdmin();
  let uid: string;
  try {
    uid = (await auth.verifyIdToken(token, true)).uid;
  } catch {
    throw new HttpError(401, 'Tu sesión expiró. Vuelve a iniciar sesión.');
  }
  const profile = await db.collection('users').doc(uid).get();
  const role = profile.exists ? String(profile.get('role') || '') : '';
  if (!roles.includes(role)) throw new HttpError(403, deniedMessage);
  return role;
};

/* ---------- Rutas ---------- */
const ORDER_ID = /^[A-Za-z0-9_-]{1,60}$/;

const asRoute = (value: unknown): string => {
  const route = typeof value === 'string' ? value : '';
  if (!route.startsWith(ROOT) || route.includes('..') || route.length > 300) {
    throw new HttpError(400, 'Ruta de archivo no válida.');
  }
  return route;
};

/* ---------- Enlaces firmados ---------- */
const sign = (route: string, name: string, exp: number) =>
  createHmac('sha256', blobToken()).update(`${route}\n${name}\n${exp}`).digest('hex');

const sameSignature = (a: string, b: string) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

const makeLink = (request: Request, route: string, name: string) => {
  const exp = Date.now() + LINK_TTL_MS;
  const url = new URL(request.url);
  const params = new URLSearchParams({ ruta: route, nombre: name, exp: String(exp), firma: sign(route, name, exp) });
  return `${url.origin}${url.pathname}?${params.toString()}`;
};

const serveFile = async (request: Request): Promise<Response> => {
  const params = new URL(request.url).searchParams;
  const route = asRoute(params.get('ruta'));
  const name = (params.get('nombre') || 'archivo').slice(0, 200);
  const exp = Number(params.get('exp'));
  const signature = params.get('firma') || '';
  if (!Number.isFinite(exp) || exp < Date.now() || !sameSignature(signature, sign(route, name, exp))) {
    return new Response('El enlace del archivo venció o no es válido. Vuelve a abrirlo desde CORMA MES.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
  const result = await get(route, { access: 'private', token: blobToken() });
  if (!result || result.statusCode !== 200) {
    return new Response('El archivo ya no existe en el almacén.', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
  const safeName = name.replace(/["\\\r\n]/g, '_');
  return new Response(result.stream, {
    status: 200,
    headers: {
      'Content-Type': result.blob.contentType || 'application/octet-stream',
      'Content-Disposition': `inline; filename="${safeName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
};

/* ---------- Subida directa del navegador a Vercel Blob ---------- */
const handleBlobEvent = async (request: Request, body: HandleUploadBody): Promise<Response> => {
  const token = blobToken();
  if (body.type === 'blob.generate-client-token') {
    await requireRole(request, ['Administrador'], 'Solo un Administrador puede adjuntar planos a las órdenes.');
  }
  const result = await handleUpload({
    body,
    request,
    token,
    onBeforeGenerateToken: async (pathname, clientPayload) => {
      const orderId = typeof clientPayload === 'string' ? clientPayload : '';
      if (!ORDER_ID.test(orderId) || !pathname.startsWith(`${ROOT}${orderId}/`) || pathname.includes('..')) {
        throw new HttpError(400, 'Ruta de archivo no válida para esta orden.');
      }
      const order = await getAdmin().db.collection('workOrders').doc(orderId).get();
      if (!order.exists) throw new HttpError(404, 'La orden ya no existe.');
      return {
        allowedContentTypes: ALLOWED_CONTENT_TYPES,
        maximumSizeInBytes: MAX_BYTES,
        addRandomSuffix: true
      };
    },
    // Los metadatos los guarda el navegador al terminar la subida
    onUploadCompleted: async () => {}
  });
  return json(200, result);
};

type Body = Record<string, unknown>;

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      if (request.method === 'GET') return await serveFile(request);
      if (request.method !== 'POST') return json(405, { error: 'Método no permitido.' });

      let body: Body;
      try {
        body = (await request.json()) as Body;
      } catch {
        throw new HttpError(400, 'Solicitud inválida.');
      }

      if (typeof body.type === 'string' && body.type.startsWith('blob.')) {
        return await handleBlobEvent(request, body as unknown as HandleUploadBody);
      }

      switch (body.accion) {
        case 'enlace': {
          blobToken();
          await requireRole(request, MEMBER_ROLES, 'Tu cuenta no tiene acceso a los planos.');
          const route = asRoute(body.ruta);
          const name = typeof body.nombre === 'string' && body.nombre.trim() ? body.nombre.trim().slice(0, 200) : 'archivo';
          return json(200, { url: makeLink(request, route, name) });
        }
        case 'eliminar': {
          const token = blobToken();
          await requireRole(request, ['Administrador'], 'Solo un Administrador puede quitar planos.');
          const routes = Array.isArray(body.rutas) ? body.rutas.map(asRoute) : [];
          if (routes.length === 0) throw new HttpError(400, 'No se indicó qué archivo borrar.');
          if (routes.length > 50) throw new HttpError(400, 'Demasiados archivos en una sola solicitud.');
          await del(routes, { token });
          return json(200, { eliminados: routes.length });
        }
        default:
          throw new HttpError(400, 'Acción no reconocida.');
      }
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { error: error.message });
      console.error('[api/adjuntos]', error);
      const message = error instanceof Error && error.name.startsWith('Blob') ? error.message : '';
      return json(500, { error: `No se pudo completar la operación con el almacén de planos.${message ? ` (${message})` : ''}` });
    }
  }
};
