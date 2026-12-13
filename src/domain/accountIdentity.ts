/**
 * Identidad de las cuentas de CORMA MES.
 *
 * En planta se entra con un USUARIO corto (ej. "jperez"), nunca con correo.
 * Firebase Auth necesita un correo, así que cada usuario se convierte en un
 * correo interno que nadie ve ni recibe mensajes: jperez@usuarios.corma-mes.local
 *
 * IMPORTANTE: api/cuentas.ts repite estas mismas reglas (la función de Vercel
 * no importa código de src/). Si cambias algo aquí, cámbialo también allá.
 */

export const AUTH_EMAIL_DOMAIN = 'usuarios.corma-mes.local';
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
export const PASSWORD_MIN = 6; // mínimo que exige Firebase Auth

/** "José Pérez " → "jose.perez" (minúsculas, sin acentos, espacios → punto). */
export const normalizeUsername = (raw: string): string =>
  raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '.');

/** Devuelve el motivo en español si el usuario no es válido; null si está bien. */
export const validateUsername = (username: string): string | null => {
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) {
    return `El usuario debe tener entre ${USERNAME_MIN} y ${USERNAME_MAX} caracteres.`;
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(username)) {
    return 'El usuario solo puede llevar letras, números, punto, guion o guion bajo (sin espacios ni ñ).';
  }
  return null;
};

export const validatePassword = (password: string): string | null =>
  password.length < PASSWORD_MIN
    ? `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`
    : null;

export const usernameToEmail = (username: string): string =>
  `${normalizeUsername(username)}@${AUTH_EMAIL_DOMAIN}`;
