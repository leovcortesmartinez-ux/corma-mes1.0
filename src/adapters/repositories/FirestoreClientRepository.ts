import { collection, deleteDoc, doc, getDocs, runTransaction, updateDoc } from 'firebase/firestore';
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

  /**
   * Edita nombre y contacto. Si el nombre cambia lo suficiente para cambiar el
   * id (ej. "Acme" → "Acme Industrial"), en una sola transacción crea el
   * documento nuevo y borra el viejo, revisando que el nombre nuevo no exista.
   * Las órdenes ya creadas guardan su propia copia del nombre y no cambian.
   */
  public async update(id: string, data: Omit<Client, 'id'>): Promise<Client> {
    const name = normalizeClientName(data.name);
    const newId = clientIdFromName(name);
    if (!newId) throw new Error('Escribe el nombre del cliente.');
    const client: Client = { id: newId, name, phone: data.phone.trim(), email: data.email.trim() };
    const oldRef = doc(db, CLIENTS, id);
    const newRef = doc(db, CLIENTS, newId);
    await runTransaction(db, async tx => {
      const oldSnap = await tx.get(oldRef);
      if (!oldSnap.exists()) throw new Error('Este cliente ya no existe. Actualiza la lista.');
      const fields = { name: client.name, phone: client.phone, email: client.email, updatedAt: Date.now() };
      if (newId === id) {
        tx.update(oldRef, fields);
        return;
      }
      const newSnap = await tx.get(newRef);
      if (newSnap.exists()) throw new ClientExistsError(str(newSnap.data().name) || name);
      tx.set(newRef, { ...fields, createdAt: oldSnap.data().createdAt ?? Date.now() });
      tx.delete(oldRef);
    });
    return client;
  }

  /** Borra el cliente del catálogo. Las órdenes que ya lo usan no cambian. */
  public async delete(id: string): Promise<void> {
    await deleteDoc(doc(db, CLIENTS, id));
  }
}
