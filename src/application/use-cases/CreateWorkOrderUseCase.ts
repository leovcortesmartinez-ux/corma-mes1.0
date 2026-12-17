import { WorkOrder, type Priority, type WorkOrderKind } from '../../domain/entities/WorkOrder';
import type { IWorkOrderRepository } from '../interfaces/IWorkOrderRepository';
import { autoFolio, folioToOrderId, FolioTakenError, normalizeFolio } from '../../domain/workOrderFolio';

export interface CreateWorkOrderDTO {
  partName: string;
  client: string;
  description: string;
  dueDate: string;
  priority: Priority;
  assignedOperators: string[];
  materialType: string;
  quantity: number;
  customerPhone?: string;
  customerEmail?: string;
  /** Folio opcional escrito por el usuario (ej. "Cotización 190"); vacío = automático WO-xxxx */
  folio?: string;
  /** 'tarea' = tarea interna sin cliente (no exige contacto); por defecto 'orden' */
  kind?: WorkOrderKind;
  /** Borrador de operador: falta que un administrador lo apruebe */
  isDraft?: boolean;
  createdBy?: string;
}

/** Intentos para encontrar un folio automático libre antes de rendirse */
const AUTO_FOLIO_ATTEMPTS = 8;

export class CreateWorkOrderUseCase {
  // Solución al error erasableSyntaxOnly
  private workOrderRepository: IWorkOrderRepository;

  constructor(workOrderRepository: IWorkOrderRepository) {
    this.workOrderRepository = workOrderRepository;
  }

  public async execute(dto: CreateWorkOrderDTO): Promise<WorkOrder> {
    if ((dto.kind ?? 'orden') === 'orden' && (!dto.customerPhone || dto.customerPhone.trim() === '')) {
      throw new Error("BR-01: Toda orden de trabajo debe incluir un número de contacto válido.");
    }

    const manualFolio = normalizeFolio(dto.folio ?? '');
    if (manualFolio) {
      // Folio escrito a mano: si ya existe, se avisa (no se inventa otro)
      const order = this.build(folioToOrderId(manualFolio), dto);
      order.folio = manualFolio;
      await this.workOrderRepository.create(order);
      return order;
    }

    // Folio automático: si por azar el WO-xxxx ya existe, se prueba otro
    for (let attempt = 0; attempt < AUTO_FOLIO_ATTEMPTS; attempt++) {
      const folio = autoFolio();
      const order = this.build(folio, dto);
      try {
        await this.workOrderRepository.create(order);
        return order;
      } catch (error) {
        if (!(error instanceof FolioTakenError)) throw error;
      }
    }
    throw new Error('No se encontró un folio automático libre. Intenta de nuevo o escribe un folio.');
  }

  private build(id: string, dto: CreateWorkOrderDTO): WorkOrder {
    const order = new WorkOrder(
      id,
      dto.partName,
      dto.materialType,
      dto.quantity,
      'Pendiente', 
      dto.customerPhone,
      dto.customerEmail,
      dto.client,
      dto.description,
      dto.dueDate,
      dto.priority,
      dto.assignedOperators,
      dto.kind ?? 'orden'
    );
    order.isDraft = dto.isDraft === true;
    order.createdBy = dto.createdBy ?? '';
    return order;
  }
}