import { collection, doc, getDocs, runTransaction, updateDoc } from 'firebase/firestore';
import { db } from '../../infrastructure/database/firebase';
import type { IClientRepository } from '../../application/interfaces/IClientRepository';
import {
  ClientExistsError,
  clientIdFromName,
  normalizeClientName,
  type Client
} from '../../domain/entities/Client';

const CLIENTS = 'clients';

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

export class FirestoreClientRepository implements IClientRepository {
  public async getAll(): Promise<Client[]> {
    const snapshot = await getDocs(collection(db, CLIENTS));
    return snapshot.docs
      .map(d => {
        const data = d.data();
        return { id: d.id, name: str(data.name) || d.id, phone: str(data.phone), email: str(data.email) };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }

  /**
   * Alta en transacción: el id sale del nombre, así que si dos personas dan de
   * alta el mismo cliente a la vez, solo una lo crea y la otra recibe el aviso.
   */
  public async create(data: Omit<Client, 'id'>): Promise<Client> {
    const name = normalizeClientName(data.name);
    const id = clientIdFromName(name);
    if (!id) throw new Error('Escribe el nombre del cliente.');
    const client: Client = { id, name, phone: data.phone.trim(), email: data.email.trim() };
    const ref = doc(db, CLIENTS, id);
    await runTransaction(db, async tx => {
      const snap = await tx.get(ref);
      if (snap.exists()) throw new ClientExistsError(str(snap.data().name) || name);
      tx.set(ref, { name: client.name, phone: client.phone, email: client.email, createdAt: Date.now() });
    });
    return client;
  }

  public async updateContact(id: string, contact: { phone: string; email: string }): Promise<void> {
    await updateDoc(doc(db, CLIENTS, id), {
      phone: contact.phone.trim(),
      email: contact.email.trim(),
      updatedAt: Date.now()
    });
  }
}
