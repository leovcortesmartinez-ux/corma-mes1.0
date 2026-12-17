import { tidyText, toTextKey } from './textKey';

/** Largo máximo del folio que escribe el usuario (ej. "Cotización 190") */
export const FOLIO_MAX_LENGTH = 40;

/**
 * El folio es el nombre visible de la orden ("Cotización 190" o "WO-1234").
 * El id del documento se deriva de él con toTextKey ("COTIZACION-190"), así:
 * - el id sigue siendo válido para la hoja de ruta (QR) y los planos adjuntos,
 * - dos folios que solo cambian en acentos o mayúsculas cuentan como el mismo.
 */
export const normalizeFolio = (folio: string): string => tidyText(folio).slice(0, FOLIO_MAX_LENGTH);

export const folioToOrderId = (folio: string): string => {
  const id = toTextKey(normalizeFolio(folio));
  if (!id) throw new Error('El folio debe tener al menos una letra o número.');
  return id;
};

/** Folio automático, igual que antes: WO- y 4 dígitos */
export const autoFolio = (): string => `WO-${Math.floor(Math.random() * 10000)}`;

export class FolioTakenError extends Error {
  constructor(folio: string, existingFolio?: string) {
    const shown = existingFolio && existingFolio !== folio ? `"${existingFolio}"` : `"${folio}"`;
    super(`Ya existe una orden con el folio ${shown}. Escribe otro folio o déjalo vacío para generarlo automáticamente.`);
    this.name = 'FolioTakenError';
  }
}
