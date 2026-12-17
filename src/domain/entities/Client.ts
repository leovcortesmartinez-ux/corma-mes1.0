import { tidyText, toTextKey } from '../textKey';

/** Cliente del catálogo (colección clients). El id se deriva del nombre para evitar duplicados. */
export interface Client {
  id: string;
  name: string;
  phone: string;
  email: string;
}

export const CLIENT_NAME_MAX_LENGTH = 120;

export const normalizeClientName = (name: string): string => tidyText(name).slice(0, CLIENT_NAME_MAX_LENGTH);

/** "Grupo Acme, S.A." y "grupo acme sa" dan el mismo id → no se duplican */
export const clientIdFromName = (name: string): string => toTextKey(normalizeClientName(name).replace(/[.,]/g, ''), 100);

/** Busca el cliente que corresponde exactamente a un nombre escrito */
export const findClientByName = (clients: Client[], name: string): Client | undefined => {
  const id = clientIdFromName(name);
  return id ? clients.find(c => c.id === id) : undefined;
};

export class ClientExistsError extends Error {
  constructor(name: string) {
    super(`El cliente "${name}" ya está guardado.`);
    this.name = 'ClientExistsError';
  }
}
