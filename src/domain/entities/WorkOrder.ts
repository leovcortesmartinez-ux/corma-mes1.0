import type { WorkOrderAttachment } from './WorkOrderAttachment';
import type { RouteStep } from './WorkOrderRoute';

export type WorkOrderStatus = 'Pendiente' | 'Asignado' | 'Trabajando' | 'Inspección' | 'Terminada';
export type Priority = 'Baja' | 'Media' | 'Alta' | 'Critica';
/**
 * 'orden': trabajo de un cliente (lleva contacto y piezas).
 * 'tarea': tarea interna (limpieza, afilado…): sin cliente ni piezas entregadas.
 */
export type WorkOrderKind = 'orden' | 'tarea';

export class WorkOrder {
  public id: string;
  /** Nombre visible de la orden ("Cotización 190" o "WO-1234"); el id se deriva de él */
  public folio: string;
  public partName: string;
  public materialType: string;
  public quantity: number;
  public status: WorkOrderStatus;
  public customerPhone?: string;
  public customerEmail?: string;
  
  public client: string;
  public description: string;
  public dueDate: string;
  public priority: Priority;
  public assignedOperators: string[];
  /** Planos y archivos adjuntos (se administran aparte, no los escribe save()) */
  public attachments: WorkOrderAttachment[] = [];
  /** Hoja de ruta (operaciones); se guarda aparte con updateRoute(), no la escribe save() */
  public route: RouteStep[] = [];
  /** Orden de cliente o tarea interna */
  public kind: WorkOrderKind;
  /** Borrador creado por un operador: cuenta puntos, pero falta que un administrador lo apruebe */
  public isDraft = false;
  /** Quién la dio de alta (se usa en borradores) */
  public createdBy = '';

  constructor(
    id: string,
    partName: string,
    materialType: string,
    quantity: number,
    status: WorkOrderStatus = 'Pendiente',
    customerPhone: string | undefined,
    customerEmail: string | undefined,
    client: string,
    description: string,
    dueDate: string,
    priority: Priority,
    assignedOperators: string[],
    kind: WorkOrderKind = 'orden'
  ) {
    // Las tareas internas no tienen cliente, así que no llevan contacto
    if (kind === 'orden' && !customerPhone && !customerEmail) {
      throw new Error("BR-01: Toda orden de trabajo debe incluir un número de contacto válido.");
    }
    if (quantity <= 0) {
      throw new Error("La cantidad de piezas debe ser mayor a cero.");
    }

    this.id = id;
    this.folio = id;
    this.partName = partName;
    this.materialType = materialType;
    this.quantity = quantity;
    this.status = status;
    this.customerPhone = customerPhone;
    this.customerEmail = customerEmail;
    this.client = client;
    this.description = description;
    this.dueDate = dueDate;
    this.priority = priority;
    this.assignedOperators = assignedOperators;
    this.kind = kind;
  }

  // Transiciones de Estado (BR-02)
  public assign(): void {
    if (this.status !== 'Pendiente') throw new Error("BR-02: Solo una orden 'Pendiente' puede pasar a 'Asignado'.");
    this.status = 'Asignado';
  }

  public startMachining(): void {
    if (this.status !== 'Asignado') throw new Error("BR-02: Solo una orden 'Asignada' puede pasar a 'Trabajando'.");
    this.status = 'Trabajando';
  }

  public sendToInspection(): void {
    if (this.status !== 'Trabajando') throw new Error("BR-02: Una orden debe estar 'Trabajando' para pasar a 'Inspección'.");
    this.status = 'Inspección';
  }

  public finish(): void {
    if (this.status !== 'Inspección') throw new Error("BR-02: Solo un trabajo en 'Inspección' puede ser marcado como Terminado.");
    this.status = 'Terminada';
  }

  public revert(): void {
    if (this.status === 'Inspección') this.status = 'Trabajando';
    else if (this.status === 'Trabajando') this.status = 'Asignado';
    else if (this.status === 'Asignado') this.status = 'Pendiente';
    else throw new Error("BR-02: Un trabajo en estado 'Pendiente' no se puede regresar más.");
  }
}