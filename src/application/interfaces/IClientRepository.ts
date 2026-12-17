import type { Client } from '../../domain/entities/Client';

export interface IClientRepository {
  getAll(): Promise<Client[]>;
  /** Da de alta un cliente; falla con ClientExistsError si ya hay uno con el mismo nombre */
  create(data: Omit<Client, 'id'>): Promise<Client>;
  /** Edita nombre y contacto (si el nombre cambia, puede cambiar el id) */
  update(id: string, data: Omit<Client, 'id'>): Promise<Client>;
  delete(id: string): Promise<void>;
  updateContact(id: string, contact: { phone: string; email: string }): Promise<void>;
}
