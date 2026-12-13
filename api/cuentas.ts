/**
 * Función de Vercel: administración de cuentas de CORMA MES con Firebase Admin.
 *
 * El navegador no puede crear cuentas ajenas, cambiar contraseñas de otros ni
 * borrar usuarios de Firebase Auth; por eso Control lo hace a través de aquí.
 *
 *   GET  /api/cuentas  → { configurado } ¿ya hay un Administrador con acceso?
 *   POST /api/cuentas  → { accion: 'crear' | 'activar' | 'actualizar' | 'eliminar' | 'primer-admin', ... }
 *
 * Variables de entorno en Vercel (Production y Preview):
 *   FIREBASE_SERVICE_ACCOUNT  JSON completo de la clave de cuenta de servicio
 *   CORMA_CLAVE_INICIAL       clave para crear el primer Administrador
 *
 * Todas las acciones (salvo 'primer-admin') exigen el token de sesión de un
 * Administrador cuyo perfil users/{uid} siga existiendo.
 */
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { timingSafeEqual } from 'node:crypto';

/* ---------- Mismas reglas que src/domain/accountIdentity.ts ---------- */
const AUTH_EMAIL_DOMAIN = 'usuarios.corma-mes.local';
const PASSWORD_MIN = 6;
const ROLES = ['Administrador', 'Operador', 'RH'] as const;
type Role = (typeof ROLES)[number];

const normalizeUsername = (raw: string): string =>
  raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '.');

/* ---------- Errores con mensaje para el usuario ---------- */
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

/* ---------- Firebase Admin ---------- */
let adminApp: App | null = null;

const getAdmin = (): { auth: Auth; db: Firestore } => {
  if (!adminApp) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) {
      throw new HttpError(503, 'Falta configurar FIREBASE_SERVICE_ACCOUNT en Vercel. Avisa al administrador del sistema.');
    }
    let credentials: { project_id?: string; client_email?: string; private_key?: string };
    try {
      credentials = JSON.parse(raw);
    } catch {
      throw new HttpError(503, 'FIREBASE_SERVICE_ACCOUNT no es un JSON válido. Pega el archivo de la clave completo.');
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

/* ---------- Validaciones ---------- */
const asText = (value: unknown, label: string, { required = true, max = 80 } = {}): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) throw new HttpError(400, `Falta ${label}.`);
  if (text.length > max) throw new HttpError(400, `${label} es demasiado largo.`);
  return text;
};

const asUsername = (value: unknown): string => {
  const username = normalizeUsername(asText(value, 'el usuario', { max: 60 }));
  if (username.length < 3 || username.length > 30) {
    throw new HttpError(400, 'El usuario debe tener entre 3 y 30 caracteres.');
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(username)) {
    throw new HttpError(400, 'El usuario solo puede llevar letras, números, punto, guion o guion bajo (sin espacios ni ñ).');
  }
  return username;
};

const asPassword = (value: unknown, required = true): string | undefined => {
  const password = typeof value === 'string' ? value : '';
  if (!password && !required) return undefined;
  if (password.length < PASSWORD_MIN) {
    throw new HttpError(400, `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`);
  }
  if (password.length > 128) throw new HttpError(400, 'La contraseña es demasiado larga.');
  return password;
};

const asRole = (value: unknown): Role => {
  if (typeof value === 'string' && (ROLES as readonly string[]).includes(value)) return value as Role;
  throw new HttpError(400, 'Rol no válido.');
};

const firebaseCode = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';

const translateAuthError = (error: unknown): never => {
  const code = firebaseCode(error);
  if (code === 'auth/email-already-exists' || code === 'auth/uid-already-exists') {
    throw new HttpError(409, 'Ese usuario ya existe. Elige otro.');
  }
  if (code === 'auth/invalid-password') {
    throw new HttpError(400, `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`);
  }
  if (code === 'auth/configuration-not-found' || code === 'auth/operation-not-allowed') {
    throw new HttpError(503, 'Firebase Auth no está habilitado. Activa "Correo electrónico/contraseña" en la consola de Firebase.');
  }
  throw error;
};

const sameSecret = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};

/** ¿Hay al menos un Administrador que ya pueda iniciar sesión? */
const hasActiveAdmin = async (db: Firestore): Promise<boolean> => {
  const snap = await db.collection('users').where('role', '==', 'Administrador').get();
  return snap.docs.some(d => typeof d.get('username') === 'string' && d.get('username') !== '');
};

/** Verifica el token de sesión y que el perfil sea de Administrador. Devuelve su uid. */
const requireAdmin = async (request: Request, auth: Auth, db: Firestore): Promise<string> => {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new HttpError(401, 'Tu sesión expiró. Vuelve a iniciar sesión.');
  let uid: string;
  try {
    uid = (await auth.verifyIdToken(token, true)).uid;
  } catch {
    throw new HttpError(401, 'Tu sesión expiró. Vuelve a iniciar sesión.');
  }
  const profile = await db.collection('users').doc(uid).get();
  if (!profile.exists || profile.get('role') !== 'Administrador') {
    throw new HttpError(403, 'Solo un Administrador puede administrar cuentas.');
  }
  return uid;
};

/* ---------- Acciones ---------- */
type Body = Record<string, unknown>;

const createAccount = async (auth: Auth, db: Firestore, body: Body, forcedRole?: Role) => {
  const name = asText(body.nombre, 'el nombre');
  const username = asUsername(body.usuario);
  const password = asPassword(body.contrasena)!;
  const role = forcedRole ?? asRole(body.rol);

  const record = await auth
    .createUser({ email: `${username}@${AUTH_EMAIL_DOMAIN}`, password, displayName: name })
    .catch(translateAuthError);

  try {
    await db.collection('users').doc(record.uid).set({
      id: record.uid,
      name,
      username,
      role,
      createdAt: Date.now()
    });
  } catch (error) {
    // Sin perfil la cuenta no sirve: se deshace para no dejar basura en Auth
    await auth.deleteUser(record.uid).catch(() => undefined);
    throw error;
  }
  return record.uid;
};

/** Da acceso a un perfil anterior (usr-...) conservando su id y su expediente. */
const activateLegacy = async (auth: Auth, db: Firestore, body: Body) => {
  const id = asText(body.id, 'la cuenta', { max: 128 });
  const username = asUsername(body.usuario);
  const password = asPassword(body.contrasena)!;

  const ref = db.collection('users').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'Esa cuenta ya no existe.');
  if (typeof snap.get('username') === 'string' && snap.get('username')) {
    throw new HttpError(409, 'Esa cuenta ya tiene acceso.');
  }

  await auth
    .createUser({ uid: id, email: `${username}@${AUTH_EMAIL_DOMAIN}`, password, displayName: snap.get('name') || username })
    .catch(translateAuthError);
  // La contraseña en texto plano del sistema anterior se borra del documento
  await ref.update({ id, username, password: FieldValue.delete() });
  return id;
};

const updateAccount = async (auth: Auth, db: Firestore, body: Body, callerUid: string) => {
  const id = asText(body.id, 'la cuenta', { max: 128 });
  const name = asText(body.nombre, 'el nombre');
  const role = asRole(body.rol);
  const password = asPassword(body.contrasena, false);

  if (id === callerUid && role !== 'Administrador') {
    throw new HttpError(400, 'No puedes quitarte a ti mismo el rol de Administrador.');
  }

  const ref = db.collection('users').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'Esa cuenta ya no existe.');
  const hasAccess = typeof snap.get('username') === 'string' && snap.get('username') !== '';

  if (hasAccess) {
    await auth.updateUser(id, { displayName: name, ...(password ? { password } : {}) }).catch(translateAuthError);
    // Al cambiar contraseña o rol, las sesiones abiertas de esa persona se cierran
    if (password || snap.get('role') !== role) await auth.revokeRefreshTokens(id);
  } else if (password) {
    throw new HttpError(400, 'Esta cuenta aún no tiene acceso. Usa "Activar acceso" para asignarle usuario y contraseña.');
  }

  await ref.update({ name, role });
  return id;
};

const deleteAccount = async (auth: Auth, db: Firestore, body: Body, callerUid: string) => {
  const id = asText(body.id, 'la cuenta', { max: 128 });
  if (id === callerUid) throw new HttpError(400, 'No puedes darte de baja a ti mismo.');

  await auth.deleteUser(id).catch(error => {
    if (firebaseCode(error) !== 'auth/user-not-found') throw error; // cuenta anterior sin Auth
  });
  await db.collection('users').doc(id).delete();
  return id;
};

const createFirstAdmin = async (auth: Auth, db: Firestore, body: Body) => {
  const expected = process.env.CORMA_CLAVE_INICIAL || '';
  if (!expected) throw new HttpError(503, 'Falta configurar CORMA_CLAVE_INICIAL en Vercel.');
  if (!sameSecret(asText(body.clave, 'la clave inicial', { max: 200 }), expected)) {
    throw new HttpError(403, 'Clave inicial incorrecta.');
  }
  if (await hasActiveAdmin(db)) {
    throw new HttpError(409, 'Ya existe un Administrador. Pídele que te cree la cuenta desde Control.');
  }
  return createAccount(auth, db, body, 'Administrador');
};

/* ---------- Entrada ---------- */
export default {
  async fetch(request: Request): Promise<Response> {
    try {
      if (request.method === 'GET') {
        const { db } = getAdmin();
        return json(200, { configurado: await hasActiveAdmin(db) });
      }
      if (request.method !== 'POST') return json(405, { error: 'Método no permitido.' });

      let body: Body;
      try {
        body = (await request.json()) as Body;
      } catch {
        throw new HttpError(400, 'Solicitud inválida.');
      }
      const { auth, db } = getAdmin();

      if (body.accion === 'primer-admin') {
        return json(200, { id: await createFirstAdmin(auth, db, body) });
      }

      const callerUid = await requireAdmin(request, auth, db);
      switch (body.accion) {
        case 'crear':
          return json(200, { id: await createAccount(auth, db, body) });
        case 'activar':
          return json(200, { id: await activateLegacy(auth, db, body) });
        case 'actualizar':
          return json(200, { id: await updateAccount(auth, db, body, callerUid) });
        case 'eliminar':
          return json(200, { id: await deleteAccount(auth, db, body, callerUid) });
        default:
          throw new HttpError(400, 'Acción no reconocida.');
      }
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { error: error.message });
      console.error('[api/cuentas]', error);
      return json(500, { error: 'Error interno del servidor de cuentas. Inténtalo de nuevo.' });
    }
  }
};
