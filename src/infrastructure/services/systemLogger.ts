import { db } from '../database/firebase';
import { collection, addDoc } from 'firebase/firestore';

export type SystemModule = 'RH' | 'HERRAMIENTAS' | 'INVENTARIO' | 'KANBAN' | 'CONTROL';

export interface SystemLogEntry {
  id?: string;
  timestamp: number;
  month: number; // 0 - 11
  year: number;
  module: SystemModule;
  action: string;
  operator: string;
  detail: string;
  /** Datos estructurados opcionales (p. ej. id y cantidad de la orden terminada) */
  workOrderId?: string;
  quantity?: number;
  operators?: string[];
}

export type SystemLogExtra = Pick<SystemLogEntry, 'workOrderId' | 'quantity' | 'operators'>;

export const logSystemEvent = async (
  module: SystemModule,
  action: string,
  operator: string,
  detail: string,
  extra?: SystemLogExtra
): Promise<void> => {
  try {
    const now = new Date();
    const entry: Omit<SystemLogEntry, 'id'> = {
      timestamp: now.getTime(),
      month: now.getMonth(),
      year: now.getFullYear(),
      module,
      action: action.toUpperCase(),
      operator: operator || 'Sistema',
      detail,
      // Firestore no acepta undefined: solo se copian los campos con valor
      ...Object.fromEntries(Object.entries(extra ?? {}).filter(([, v]) => v !== undefined))
    };

    await addDoc(collection(db, 'system_logs'), entry);
  } catch (error) {
    console.error('Error al registrar evento en el historial:', error);
  }
};