import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  browserLocalPersistence,
  browserSessionPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  type User as AuthUser
} from 'firebase/auth';
import { FirebaseError } from 'firebase/app';
import { auth } from '../database/firebase';
import { FirestoreUserRepository } from '../../adapters/repositories/FirestoreUserRepository';
import type { User } from '../../domain/entities/User';
import { normalizeUsername, usernameToEmail } from '../../domain/accountIdentity';

const userRepository = new FirestoreUserRepository();

/** Mensajes de Firebase Auth traducidos a lenguaje de planta. */
export const authErrorMessage = (error: unknown): string => {
  const code = error instanceof FirebaseError ? error.code : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'Usuario o contraseña incorrectos. Revisa e inténtalo de nuevo.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos fallidos. Espera unos minutos o pide a Control que revise tu cuenta.';
    case 'auth/user-disabled':
      return 'Esta cuenta está desactivada. Habla con Control.';
    case 'auth/network-request-failed':
      return 'Sin conexión con el servidor. Revisa el internet de este equipo.';
    case 'auth/operation-not-allowed':
      return 'El inicio de sesión con usuario y contraseña no está habilitado en Firebase.';
    default:
      return code
        ? `No se pudo iniciar sesión (${code.replace('auth/', '')}). Inténtalo de nuevo o avisa a Control.`
        : 'No se pudo iniciar sesión. Inténtalo de nuevo.';
  }
};

/**
 * remember = true: la sesión sigue abierta aunque se cierre el navegador.
 * remember = false: se cierra al cerrar la pestaña o el navegador (terminales compartidas).
 */
export const signInWithUsername = async (username: string, password: string, remember: boolean): Promise<void> => {
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
  await signInWithEmailAndPassword(auth, usernameToEmail(username), password);
};

const REMEMBER_KEY = 'corma.rememberMe';

/** Última elección de "Recordarme" en este equipo (por defecto: sí). */
export const getRememberPreference = (): boolean => {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== '0';
  } catch {
    return true;
  }
};

export const saveRememberPreference = (remember: boolean) => {
  try {
    localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
  } catch {
    /* no crítico */
  }
};

export const signOutUser = () => signOut(auth);

/**
 * Cambia la persistencia de la sesión abierta sin volver a pedir contraseña
 * (Recordarme en este equipo desde Ajustes).
 */
export const setSessionPersistence = (remember: boolean) =>
  setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);

/** Mensajes al cambiar la contraseña desde Ajustes. */
export const passwordChangeErrorMessage = (error: unknown): string => {
  const code = error instanceof FirebaseError ? error.code : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'La contraseña actual no es correcta.';
    case 'auth/weak-password':
      return 'La contraseña nueva es muy débil. Usa al menos 6 caracteres.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.';
    case 'auth/network-request-failed':
      return 'Sin conexión con el servidor. Revisa el internet de este equipo.';
    case 'auth/requires-recent-login':
      return 'Por seguridad, cierra sesión, vuelve a entrar e inténtalo otra vez.';
    default:
      return 'No se pudo cambiar la contraseña. Inténtalo de nuevo.';
  }
};

/**
 * Cambia la contraseña de la cuenta abierta. Firebase pide confirmar la
 * contraseña actual justo antes (reautenticación).
 */
export const changeOwnPassword = async (currentPassword: string, newPassword: string): Promise<void> => {
  const current = auth.currentUser;
  if (!current?.email) throw new FirebaseError('auth/requires-recent-login', 'Sin sesión');
  await reauthenticateWithCredential(current, EmailAuthProvider.credential(current.email, currentPassword));
  await updatePassword(current, newPassword);
};

export type SessionState =
  | { status: 'checking' }
  | { status: 'signed-out'; notice?: string }
  | { status: 'signed-in'; user: User };

/**
 * Escucha la sesión de Firebase Auth y carga el perfil users/{uid}.
 * Si la cuenta existe en Auth pero ya no tiene perfil (fue dada de baja),
 * se cierra la sesión.
 */
export const subscribeToSession = (onChange: (state: SessionState) => void) =>
  onAuthStateChanged(auth, async (authUser: AuthUser | null) => {
    if (!authUser) {
      onChange({ status: 'signed-out' });
      return;
    }
    try {
      const profile = await userRepository.getById(authUser.uid);
      if (!profile) {
        await signOut(auth);
        onChange({ status: 'signed-out', notice: 'Tu cuenta fue dada de baja o no tiene perfil en CORMA MES. Habla con Control.' });
        return;
      }
      onChange({ status: 'signed-in', user: profile });
    } catch {
      await signOut(auth);
      onChange({ status: 'signed-out', notice: 'No se pudo cargar tu perfil. Revisa la conexión e inténtalo de nuevo.' });
    }
  });

/* ---------- Usuarios recientes de ESTE equipo (terminales de planta) ---------- */

export interface RecentUser {
  username: string;
  name: string;
}

const RECENT_KEY = 'corma.recentUsers';
const RECENT_MAX = 6;

export const getRecentUsers = (): RecentUser[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((u): u is RecentUser => typeof u?.username === 'string' && typeof u?.name === 'string')
      : [];
  } catch {
    return [];
  }
};

const saveRecentUsers = (list: RecentUser[]) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {
    /* almacenamiento lleno o bloqueado: no es crítico */
  }
};

export const rememberRecentUser = (user: User) => {
  if (!user.username) return;
  const rest = getRecentUsers().filter(u => u.username !== user.username);
  saveRecentUsers([{ username: user.username, name: user.name }, ...rest]);
};

export const forgetRecentUser = (username: string) => {
  const target = normalizeUsername(username);
  saveRecentUsers(getRecentUsers().filter(u => u.username !== target));
};
