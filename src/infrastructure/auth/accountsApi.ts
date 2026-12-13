import { auth } from '../database/firebase';
import type { Role } from '../../domain/entities/User';

/**
 * Cliente de la función del servidor api/cuentas.ts (Vercel + Firebase Admin).
 * Solo esa función puede crear, cambiar contraseña o borrar cuentas de Auth.
 */

export type AccountAction =
  | { accion: 'crear'; nombre: string; usuario: string; rol: Role; contrasena: string }
  | { accion: 'activar'; id: string; usuario: string; contrasena: string }
  | { accion: 'actualizar'; id: string; nombre: string; rol: Role; contrasena?: string }
  | { accion: 'eliminar'; id: string }
  | { accion: 'primer-admin'; clave: string; nombre: string; usuario: string; contrasena: string };

const ENDPOINT = '/api/cuentas';

const readJson = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    return await res.json();
  } catch {
    return {};
  }
};

export const callAccountsApi = async (action: AccountAction): Promise<{ id?: string }> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (action.accion !== 'primer-admin') {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(ENDPOINT, { method: 'POST', headers, body: JSON.stringify(action) });
  } catch {
    throw new Error('Sin conexión con el servidor de cuentas. Revisa el internet de este equipo.');
  }
  const data = await readJson(res);
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `El servidor de cuentas respondió con error ${res.status}.`);
  }
  return { id: typeof data.id === 'string' ? data.id : undefined };
};

/**
 * ¿Ya existe al menos un Administrador con acceso? Si no, el login ofrece la
 * primera configuración. Devuelve null si la función no está disponible
 * (por ejemplo con `npm run dev`, que no levanta /api).
 */
export const fetchSetupStatus = async (): Promise<{ configurado: boolean } | null> => {
  try {
    const res = await fetch(ENDPOINT, { method: 'GET' });
    if (!res.ok) return null;
    const data = await readJson(res);
    return typeof data.configurado === 'boolean' ? { configurado: data.configurado } : null;
  } catch {
    return null;
  }
};
