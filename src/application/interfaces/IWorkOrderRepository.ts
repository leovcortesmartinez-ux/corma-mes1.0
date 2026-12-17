import { WorkOrder } from '../../domain/entities/WorkOrder';

export interface IWorkOrderRepository {
  save(workOrder: WorkOrder): Promise<void>;
  /** Crea una orden nueva; falla con FolioTakenError si ya existe una con ese folio */
  create(workOrder: WorkOrder): Promise<void>;
  findById(id: string): Promise<WorkOrder | null>;
  getAll(): Promise<WorkOrder[]>;
  delete(id: string): Promise<void>; // <--- Nueva función
}