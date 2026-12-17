import { WorkOrder, type WorkOrderStatus, type Priority } from '../../domain/entities/WorkOrder';
import type { IWorkOrderRepository } from '../../application/interfaces/IWorkOrderRepository';
import { db } from '../../infrastructure/database/firebase';
import { collection, doc, setDoc, getDoc, getDocs, deleteDoc, runTransaction, updateDoc } from 'firebase/firestore';
import { parseAttachments, type WorkOrderAttachment } from '../../domain/entities/WorkOrderAttachment';
import { parseRoute, type RouteStep } from '../../domain/entities/WorkOrderRoute';
import { FolioTakenError } from '../../domain/workOrderFolio';

const withAttachments = (data: Record<string, unknown>, order: WorkOrder): WorkOrder => {
  // Órdenes anteriores al folio manual no lo tienen: su folio es el id (WO-xxxx)
  if (typeof data.folio === 'string' && data.folio.trim()) order.folio = data.folio;
  order.attachments = parseAttachments(data.attachments);
  order.route = parseRoute(data.route);
  order.isDraft = data.isDraft === true;
  order.createdBy = typeof data.createdBy === 'string' ? data.createdBy : '';
  return order;
};

const toDocData = (workOrder: WorkOrder) => ({
      id: workOrder.id,
      folio: workOrder.folio || workOrder.id,
      partName: workOrder.partName,
      materialType: workOrder.materialType,
      quantity: workOrder.quantity,
      status: workOrder.status,
      customerPhone: workOrder.customerPhone || null,
      customerEmail: workOrder.customerEmail || null, // 👈 Revisa que sea exactamente esta propiedad
      client: workOrder.client,
      description: workOrder.description,
      dueDate: workOrder.dueDate,
      priority: workOrder.priority,
      assignedOperators: workOrder.assignedOperators,
      kind: workOrder.kind,
      isDraft: workOrder.isDraft,
      createdBy: workOrder.createdBy || null
});

export class FirestoreWorkOrderRepository implements IWorkOrderRepository {
  public async save(workOrder: WorkOrder): Promise<void> {
    const docRef = doc(db, 'workOrders', workOrder.id);
    // merge: conserva campos de métricas (finishedAt, loanedUnits, alertas, paros)
    await setDoc(docRef, toDocData(workOrder), { merge: true });
  }

  /**
   * Alta de una orden nueva sin pisar otra: en una transacción revisa que no
   * exista ya un documento con ese id (folio) y solo entonces lo crea.
   * Si existe, lanza FolioTakenError y no escribe nada.
   */
  public async create(workOrder: WorkOrder): Promise<void> {
    const docRef = doc(db, 'workOrders', workOrder.id);
    await runTransaction(db, async tx => {
      const snapshot = await tx.get(docRef);
      if (snapshot.exists()) {
        const existing = snapshot.data().folio;
        throw new FolioTakenError(workOrder.folio, typeof existing === 'string' ? existing : snapshot.id);
      }
      // Etapas que ya dieron puntos de eficiencia (ver services/workOrderProgress.ts)
      tx.set(docRef, { ...toDocData(workOrder), creditedStages: [] });
    });
  }

  public async findById(id: string): Promise<WorkOrder | null> {
    const docRef = doc(db, 'workOrders', id);
    const snapshot = await getDoc(docRef);
    if (!snapshot.exists()) return null;
    
    const data = snapshot.data();
    return withAttachments(data, new WorkOrder(
      data.id, 
      data.partName, 
      data.materialType, 
      data.quantity, 
      data.status as WorkOrderStatus, 
      data.customerPhone || undefined, 
      data.customerEmail || undefined, // 👈 Evita que pase un 'null' plano
      data.client, 
      data.description, 
      data.dueDate, 
      data.priority as Priority, 
      data.assignedOperators || [],
      data.kind === 'tarea' ? 'tarea' : 'orden'
    ));
  }

  public async getAll(): Promise<WorkOrder[]> {
    const snapshot = await getDocs(collection(db, 'workOrders'));
    return snapshot.docs.map(docSnap => {
      const data = docSnap.data();
      return withAttachments(data, new WorkOrder(
        data.id, 
        data.partName, 
        data.materialType, 
        data.quantity, 
        data.status as WorkOrderStatus, 
        data.customerPhone || undefined, 
        data.customerEmail || undefined, // 👈 Evita que pase un 'null' plano
        data.client, 
        data.description, 
        data.dueDate, 
        data.priority as Priority, 
        data.assignedOperators || [],
        data.kind === 'tarea' ? 'tarea' : 'orden'
      ));
    });
  }

  public async delete(id: string): Promise<void> {
    const docRef = doc(db, 'workOrders', id);
    await deleteDoc(docRef);
  }

  /**
   * Guarda la hoja de ruta de la orden. Solo toca el campo `route`
   * (no hay contadores ni stock involucrados, así que basta un update).
   */
  public async updateRoute(orderId: string, route: RouteStep[]): Promise<void> {
    await updateDoc(doc(db, 'workOrders', orderId), { route: parseRoute(route) });
  }

  /**
   * Agrega o quita adjuntos de la orden en una transacción: lee la lista
   * actual, aplica el cambio y la escribe, para que dos personas adjuntando
   * a la vez no se pisen. Solo toca el campo `attachments`.
   */
  public async updateAttachments(
    orderId: string,
    change: { add?: WorkOrderAttachment[]; removeIds?: string[] },
    maxPerOrder: number
  ): Promise<WorkOrderAttachment[]> {
    const docRef = doc(db, 'workOrders', orderId);
    return runTransaction(db, async tx => {
      const snapshot = await tx.get(docRef);
      if (!snapshot.exists()) throw new Error('La orden ya no existe.');
      const current = parseAttachments(snapshot.data().attachments);
      const removeIds = new Set(change.removeIds ?? []);
      const kept = current.filter(a => !removeIds.has(a.id));
      const known = new Set(kept.map(a => a.id));
      const next = [...kept, ...(change.add ?? []).filter(a => !known.has(a.id))];
      if (next.length > maxPerOrder) {
        throw new Error(`Una orden admite máximo ${maxPerOrder} archivos adjuntos.`);
      }
      tx.update(docRef, { attachments: next });
      return next;
    });
  }
}
