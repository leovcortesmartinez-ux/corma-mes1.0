import type { WorkOrder } from '../../domain/entities/WorkOrder';
import type { InventoryItem } from '../../domain/entities/InventoryItem';
import type { ActiveLoan } from '../../domain/entities/ActiveLoan';
import { isBelowMinimum } from '../services/inventoryOperations';

/**
 * Números rojos del menú lateral. Se calculan igual al iniciar sesión y al
 * entrar a cada sección, para que el número no cambie al abrirla.
 */

/** Producción: órdenes críticas o retrasadas (no terminadas). */
export const countUrgentOrders = (orders: WorkOrder[], today = new Date().toISOString().split('T')[0]) =>
  orders.filter(wo => {
    if (wo.status === 'Terminada') return false;
    const isDelayed = !!wo.dueDate && wo.dueDate < today && wo.status !== 'Inspección';
    return wo.priority === 'Critica' || isDelayed;
  }).length;

/** Inventario: bajo mínimo real (prestadas cuentan como stock), vida útil baja o máquina parada. */
export const countInventoryAlerts = (inventory: InventoryItem[], loans: ActiveLoan[]) =>
  inventory.filter(item => {
    const loaned = loans.filter(l => l.code.toLowerCase() === item.code.toLowerCase()).length;
    const lowStock = isBelowMinimum({
      category: item.category,
      quantity: item.quantity,
      minStock: item.minStock,
      loanedUnits: loaned
    });
    const lowLife = item.category === 'Herramientas' && (item.unitLives ?? []).some(v => v <= 20);
    const stopped = item.category === 'Máquinas' && item.status === 'PARADA';
    return lowStock || lowLife || stopped;
  }).length;
