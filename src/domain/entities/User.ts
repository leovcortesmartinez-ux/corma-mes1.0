export type Role = 'Administrador' | 'Operador' | 'RH';

export const ROLES: Role[] = ['Administrador', 'Operador', 'RH'];

/**
 * Cuenta de CORMA MES. El documento users/{id} usa como id el UID de
 * Firebase Auth. La contraseña ya NO se guarda en Firestore.
 */
export class User {
  public id: string;
  public name: string;
  public role: Role;
  /** Usuario con el que entra (ej. "jperez"). Vacío = cuenta anterior sin acceso. */
  public username: string;

  constructor(id: string, name: string, role: Role, username = '') {
    this.id = id;
    this.name = name;
    this.role = role;
    this.username = username;
  }

  /** true si la cuenta ya tiene acceso con Firebase Auth. */
  public get hasAccess(): boolean {
    return this.username !== '';
  }
}
