import { User, ROLES, type Role } from '../../domain/entities/User';
import type { IUserRepository } from '../../application/interfaces/IUserRepository';
import { db } from '../../infrastructure/database/firebase';
import { collection, getDocs, doc, getDoc, type DocumentData } from 'firebase/firestore';

/**
 * Solo lectura. Altas, cambios de contraseña y bajas pasan por la función
 * del servidor (api/cuentas.ts) porque tocan Firebase Auth; las reglas de
 * Firestore no permiten crear ni borrar cuentas desde el navegador.
 */
const toUser = (id: string, data: DocumentData): User => {
  const role: Role = ROLES.includes(data.role) ? data.role : 'Operador';
  return new User(id, data.name || 'Sin nombre', role, typeof data.username === 'string' ? data.username : '');
};

export class FirestoreUserRepository implements IUserRepository {
  public async getById(id: string): Promise<User | null> {
    const snap = await getDoc(doc(db, 'users', id));
    return snap.exists() ? toUser(snap.id, snap.data()) : null;
  }

  public async getAll(): Promise<User[]> {
    const snapshot = await getDocs(collection(db, 'users'));
    return snapshot.docs.map(d => toUser(d.id, d.data()));
  }
}
