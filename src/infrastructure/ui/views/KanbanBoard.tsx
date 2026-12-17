import { useState, useEffect, useMemo, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent
} from '@dnd-kit/core';
import { WorkOrder, type Priority } from '../../../domain/entities/WorkOrder';
import { InventoryItem } from '../../../domain/entities/InventoryItem';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import { CreateWorkOrderUseCase } from '../../../application/use-cases/CreateWorkOrderUseCase';
import { FirestoreUserRepository } from '../../../adapters/repositories/FirestoreUserRepository';
import { FirestoreClientRepository } from '../../../adapters/repositories/FirestoreClientRepository';
import { ClientExistsError, type Client } from '../../../domain/entities/Client';
import { FOLIO_MAX_LENGTH } from '../../../domain/workOrderFolio';
import { ClientPicker } from '../components/ClientPicker';
import { ClientsManager } from '../components/ClientsManager';
import { logSystemEvent } from '../../services/systemLogger';
import { finishWorkOrder } from '../../services/inventoryOperations';
import { countUrgentOrders } from '../badgeCounts';
import { FirestoreLoanRepository } from '../../../adapters/repositories/FirestoreLoanRepository';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Inbox, Paperclip, Pencil, Plus, Printer, RefreshCw, SearchX, Trash2, TriangleAlert, UserRound, X } from 'lucide-react';
import { ToastBanner } from '../components/ToastBanner';
import { SkeletonCards, LoadingLabel } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { HoldToConfirmButton } from '../components/HoldToConfirmButton';
import { WorkOrderTraveler } from '../components/WorkOrderTraveler';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { describeFirestoreError } from '../../services/firestoreErrors';
import { useCommandIntent } from '../commandIntents';
import { FloatingBarSlot, MobileCollapse, revealDelay } from '../components/Motion';
import { ModalCloseButton } from '../components/ModalCloseButton';
import { Avatar } from '../components/Avatar';
import { useProfilePhotos } from '../../services/profilePhotos';
import { FilePicker, FileRow, WorkOrderFilesModal, attachmentDetail, pickValidFiles } from '../components/WorkOrderFiles';
import { ATTACHMENT_MAX_PER_ORDER, formatFileSize, type WorkOrderAttachment } from '../../../domain/entities/WorkOrderAttachment';
import { deleteAttachmentFiles, openAttachment, uploadAttachment } from '../../services/attachmentsApi';
import { Select } from '../components/Select';
import { DatePicker } from '../components/DatePicker';
import { ContextMenu } from '../components/ContextMenu';
import { ProductionFilterBar } from '../components/ProductionFilterBar';
import {
  DEFAULT_PRODUCTION_FILTERS,
  SORT_OPTIONS,
  filterAndSortOrders,
  hasActiveFilters,
  type ProductionFilterState,
  type ProductionSort
} from '../productionFilters';
import { NumberInput } from '../components/NumberInput';

// El orden elegido se recuerda en este equipo; los filtros empiezan limpios
const SORT_STORAGE_KEY = 'corma.produccion.orden';
const readSavedSort = (): ProductionSort => {
  try {
    const saved = localStorage.getItem(SORT_STORAGE_KEY);
    return SORT_OPTIONS.some(o => o.value === saved) ? (saved as ProductionSort) : DEFAULT_PRODUCTION_FILTERS.sort;
  } catch {
    return DEFAULT_PRODUCTION_FILTERS.sort;
  }
};

// Nombre de la acción real de cada etapa (botones de tableta)
const NEXT_ACTION: Record<string, string> = {
  'Pendiente': 'Asignar',
  'Asignado': 'Iniciar maquinado',
  'Trabajando': 'Enviar a inspección'
};
const PREV_STAGE: Record<string, string> = {
  'Asignado': 'Pendiente',
  'Trabajando': 'Asignado',
  'Inspección': 'Trabajando'
};

// Color de la etapa en el encabezado de cada columna (solo visual)
const COLUMN_DOT: Record<string, string> = {
  'Pendiente': 'bg-amber-500',
  'Asignado': 'bg-sky-500',
  'Trabajando': 'bg-orange-500',
  'Inspección': 'bg-violet-500'
};

const STAGES = ['Pendiente', 'Asignado', 'Trabajando', 'Inspección'] as const;
type Stage = typeof STAGES[number];

// La columna destino es la que está bajo el dedo/puntero; si no hay ninguna, la que más se cruza
const collisionDetection: CollisionDetection = args => {
  const underPointer = pointerWithin(args);
  return underPointer.length > 0 ? underPointer : rectIntersection(args);
};

/** Tarjeta que se puede arrastrar entre columnas (mouse o mantener presionado con el dedo). */
const DraggableCard = ({ id, disabled, children }: { id: string; disabled: boolean; children: ReactNode }) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id, disabled });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role={undefined}
      tabIndex={undefined}
      aria-roledescription={disabled ? undefined : 'tarjeta arrastrable'}
      className={`transition-opacity [-webkit-touch-callout:none] ${isDragging ? 'opacity-35' : ''}`}
    >
      {children}
    </div>
  );
};

/** Columna que recibe tarjetas; se resalta cuando una tarjeta pasa encima. */
const DroppableColumn = ({ id, className, children }: { id: string; className: string; children: ReactNode }) => {
  const { setNodeRef, isOver, active } = useDroppable({ id });
  // Borde por dentro (inset): el contenedor con scroll horizontal no lo recorta
  const highlight = active && isOver ? 'ring-2 ring-inset ring-orange-500 bg-orange-100/70' : '';
  return (
    <div ref={setNodeRef} className={`${className} ${highlight}`}>
      {children}
    </div>
  );
};

const userRepository = new FirestoreUserRepository();
const workOrderRepository = new FirestoreWorkOrderRepository();
const inventoryRepository = new FirestoreInventoryRepository();
const loanRepository = new FirestoreLoanRepository();
const clientRepository = new FirestoreClientRepository();
const createWorkOrderUseCase = new CreateWorkOrderUseCase(workOrderRepository);

interface KanbanBoardProps {
  onOrdersLoaded?: (count: number) => void;
  userRole?: 'Administrador' | 'Operador' | string;
  userName?: string;
}

interface ToolWearEntry {
  toolId: string;
  wearPercent: number;
}

export const KanbanBoard = ({ onOrdersLoaded, userRole = 'Admin', userName = '' }: KanbanBoardProps) => {
  const { photoForName } = useProfilePhotos();
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [availableTools, setAvailableTools] = useState<InventoryItem[]>([]);
  // Préstamos activos por herramienta: no cuentan como faltante en la alerta de stock
  const [loanedByToolId, setLoanedByToolId] = useState<Record<string, number>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isClosingModal, setIsClosingModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isClosingDelete, setIsClosingDelete] = useState(false);

  const [isFinishModalOpen, setIsFinishModalOpen] = useState(false);
  const [isClosingFinish, setIsClosingFinish] = useState(false);
  const [toolWearEntries, setToolWearEntries] = useState<ToolWearEntry[]>([]);

  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [travelerOrder, setTravelerOrder] = useState<WorkOrder | null>(null);
  const { isSubmitting, runLocked } = useSubmitLock();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Columna que se muestra mientras se guarda un movimiento por arrastre
  const [optimisticStatus, setOptimisticStatus] = useState<Record<string, Stage>>({});
  // Teléfono: barra de acciones plegable y columnas plegables
  const [actionsOpen, setActionsOpen] = useState(false);
  const [collapsedColumns, setCollapsedColumns] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (selectedId) setActionsOpen(true);
  }, [selectedId]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } })
  );
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  const showToast = (message: string, type: 'error' | 'success' = 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const [dbOperators, setDbOperators] = useState<string[]>([]);

  const [partName, setPartName] = useState('');
  const [client, setClient] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<Priority>('Baja');
  const [assignedOperators, setAssignedOperators] = useState<string[]>([]);
  
  const [isSuccessModalOpen, setIsSuccessModalOpen] = useState(false);
  const [isClosingSuccess, setIsClosingSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  
  const [materialType, setMaterialType] = useState('');
  const [quantity, setQuantity] = useState<number>(1);
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  // Folio opcional (ej. "Cotización 190"); vacío = automático WO-xxxx
  const [folio, setFolio] = useState('');
  // Catálogo de clientes guardados (se recarga al abrir el formulario)
  const [clients, setClients] = useState<Client[]>([]);
  const [isSavingClient, setIsSavingClient] = useState(false);
  const [isClientsManagerOpen, setIsClientsManagerOpen] = useState(false);
  // Planos y archivos: los nuevos se suben al guardar; los quitados se borran al guardar
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  /** La animación de agregar archivo está corriendo: se espera a que termine para guardar */
  const [attaching, setAttaching] = useState(false);
  const [removedAttachmentIds, setRemovedAttachmentIds] = useState<string[]>([]);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [filesOrderId, setFilesOrderId] = useState<string | null>(null);
  // Búsqueda y filtros del tablero (solo en pantalla, no tocan Firestore)
  const [filters, setFilters] = useState<ProductionFilterState>(() => ({ ...DEFAULT_PRODUCTION_FILTERS, sort: readSavedSort() }));
  
  const formatDateToMexican = (dateStr: string) => {
    if (!dateStr) return '';
    const [year, month, day] = dateStr.split('-');
    if (!year || !month || !day) return dateStr;
    return `${day}/${month}/${year}`;
  };

  const closeSuccessModal = () => {
    // Se quita al instante: la animación global (useGlobalMotion) deja una copia
    // que se encoge a 0.95 y se cierra de regreso hacia el botón que abrió la ventana.
    setIsSuccessModalOpen(false);
    setIsClosingSuccess(false);
  };

  const loadOrders = async () => {
    setLoadError(null);
    try {
      const [orders, users, invItems, activeLoans] = await Promise.all([
        workOrderRepository.getAll(),
        userRepository.getAll(),
        inventoryRepository.getAll(),
        loanRepository.getAll()
      ]);
      
      setWorkOrders(orders);
      const tools = invItems.filter(item => item.category === 'Herramientas');
      setAvailableTools(tools);
      setLoanedByToolId(
        Object.fromEntries(
          tools.map(t => [
            t.id,
            activeLoans.filter(l => l.code.toLowerCase() === t.code.toLowerCase()).length
          ])
        )
      );
      
      const operatorsOnly = users
        .filter(u => u.role === 'Operador')
        .map(u => u.name);
        
      setDbOperators(operatorsOnly); 
      
      const urgentCount = countUrgentOrders(orders);

      if (onOrdersLoaded) onOrdersLoaded(urgentCount);
    } catch (error) {
      console.error("Error al cargar órdenes:", error);
      setLoadError(describeFirestoreError(error));
    } finally {
      setIsLoading(false);
    }
  };

  const retryLoad = () => {
    setIsLoading(true);
    loadOrders();
  };

  useEffect(() => {
    loadOrders();
  }, []);

  const closeModal = () => {
    if (isSubmitting) return; // no cerrar a media subida de planos
    // Se quita al instante: la animación global (useGlobalMotion) deja una copia
    // que se encoge a 0.95 y se cierra de regreso hacia el botón que abrió la ventana.
    setIsModalOpen(false);
    setIsClosingModal(false);
  };

  const closeDeleteModal = () => {
    // Se quita al instante: la animación global (useGlobalMotion) deja una copia
    // que se encoge a 0.95 y se cierra de regreso hacia el botón que abrió la ventana.
    setIsDeleteModalOpen(false);
    setIsClosingDelete(false);
  };

  // Casillas de operadores: tocar uno lo agrega o lo quita (sin Ctrl+Clic)
  const toggleOperator = (op: string) => {
    setAssignedOperators(prev => (prev.includes(op) ? prev.filter(o => o !== op) : [...prev, op]));
  };

  const selectedOrder = workOrders.find(wo => wo.id === selectedId);

  const isAssignedToMe = selectedOrder?.assignedOperators.includes(userName);
  const canActOnOrder = userRole === 'Administrador' || (userRole === 'Operador' && isAssignedToMe);

  // Un paso adelante: misma transición de dominio, mismo guardado y misma bitácora
  // que el botón Siguiente (las métricas de operador cuentan un AVANZAR por paso).
  const applyForward = (order: WorkOrder) => {
    if (order.status === 'Pendiente') order.assign();
    else if (order.status === 'Asignado') order.startMachining();
    else if (order.status === 'Trabajando') order.sendToInspection();
    else throw new Error('Para cerrar una orden en Inspección usa "Terminar trabajo".');
  };

  const stepForward = async (order: WorkOrder) => {
    applyForward(order);
    await workOrderRepository.save(order);
    await logSystemEvent(
      'KANBAN',
      'AVANZAR',
      userName,
      `avanzó de fase (${order.status.toLowerCase()}) el trabajo: ${order.partName}`
    );
  };

  // Un paso atrás: misma lógica que el botón Anterior
  const stepBack = async (order: WorkOrder) => {
    order.revert();
    await workOrderRepository.save(order);
    await logSystemEvent(
      'KANBAN',
      'RETROCEDER',
      userName,
      `se regresó a la fase anterior (${order.status.toLowerCase()}) el trabajo: ${order.partName}`
    );
  };

  const handleAdvancePhase = () => runLocked(async () => {
    if (!selectedOrder) return;
    try {
      await stepForward(selectedOrder);
      showToast(`"${selectedOrder.partName}" pasó a ${selectedOrder.status}.`, 'success');
      await loadOrders();
    } catch (error: any) {
      showToast(`Error: ${error.message}`, 'error');
    }
  });

  const handleRevertPhase = () => runLocked(async () => {
    if (!selectedOrder) return;
    try {
      await stepBack(selectedOrder);
      showToast(`"${selectedOrder.partName}" regresó a ${selectedOrder.status}.`, 'success');
      await loadOrders();
    } catch (error: any) {
      showToast(`Error: ${error.message}`, 'error');
    }
  });

  const canActOn = (order: WorkOrder) =>
    userRole === 'Administrador' || (userRole === 'Operador' && order.assignedOperators.includes(userName));

  // Arrastrar y soltar: la tarjeta aparece de inmediato en la columna destino
  // (actualización optimista). El paso por las etapas intermedias se aplica solo
  // en los datos con las mismas reglas de dominio (BR-02), se guarda la orden en
  // UNA sola escritura y se registra un AVANZAR/RETROCEDER por etapa en la
  // bitácora, igual que con los botones, para no alterar las métricas.
  const moveOrderToStage = (order: WorkOrder, target: Stage) => runLocked(async () => {
    const targetIndex = STAGES.indexOf(target);
    const fromIndex = STAGES.indexOf(order.status as Stage);
    if (targetIndex < 0 || fromIndex < 0 || targetIndex === fromIndex) return;
    if (!canActOn(order)) {
      showToast('Solo el administrador o el operador asignado pueden mover esta orden.', 'error');
      return;
    }

    // Copia de trabajo: el estado en pantalla no se toca hasta confirmar
    const draft = Object.assign(Object.create(Object.getPrototypeOf(order)), order, {
      assignedOperators: [...order.assignedOperators]
    }) as WorkOrder;
    const steps: { action: 'AVANZAR' | 'RETROCEDER'; detail: string }[] = [];

    setSelectedId(order.id);
    setOptimisticStatus(prev => ({ ...prev, [order.id]: target }));
    try {
      while (STAGES.indexOf(draft.status as Stage) < targetIndex) {
        applyForward(draft);
        steps.push({ action: 'AVANZAR', detail: `avanzó de fase (${draft.status.toLowerCase()}) el trabajo: ${draft.partName}` });
      }
      while (STAGES.indexOf(draft.status as Stage) > targetIndex) {
        draft.revert();
        steps.push({ action: 'RETROCEDER', detail: `se regresó a la fase anterior (${draft.status.toLowerCase()}) el trabajo: ${draft.partName}` });
      }

      await workOrderRepository.save(draft);
      for (const step of steps) {
        await logSystemEvent('KANBAN', step.action, userName, step.detail);
      }
      setWorkOrders(prev => prev.map(wo => (wo.id === draft.id ? draft : wo)));
      showToast(`"${draft.partName}" se movió a ${draft.status}.`, 'success');
    } catch (error: any) {
      showToast(`Error: ${error.message}`, 'error');
    } finally {
      await loadOrders();
      setOptimisticStatus(prev => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
    }
  });

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingId(String(event.active.id));
    setContextMenu(null);
    if (navigator.vibrate) navigator.vibrate(20);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingId(null);
    const order = workOrders.find(wo => wo.id === event.active.id);
    const target = event.over?.id;
    if (!order || !target || target === order.status) return;
    if (!STAGES.includes(target as Stage)) return;
    moveOrderToStage(order, target as Stage);
  };

  const closeFinishModal = () => {
    // Se quita al instante: la animación global (useGlobalMotion) deja una copia
    // que se encoge a 0.95 y se cierra de regreso hacia el botón que abrió la ventana.
    setIsFinishModalOpen(false);
    setIsClosingFinish(false);
  };

  const handleFinishClick = () => {
    if (!selectedId) return;
    setToolWearEntries([]);
    setIsFinishModalOpen(true);
  };

  const handleAddToolWearRow = () => {
    if (availableTools.length === 0) {
      showToast('No hay herramientas registradas en el inventario.', 'error');
      return;
    }
    setToolWearEntries(prev => [
      ...prev,
      { toolId: availableTools[0].id, wearPercent: 5 }
    ]);
  };

  const handleUpdateToolWearRow = (index: number, field: keyof ToolWearEntry, value: string | number) => {
    setToolWearEntries(prev =>
      prev.map((row, idx) =>
        idx === index
          ? {
              ...row,
              [field]:
                field === 'wearPercent'
                  ? Math.max(0, Math.min(100, Number(value)))
                  : String(value)
            }
          : row
      )
    );
  };

  const handleRemoveToolWearRow = (index: number) => {
    setToolWearEntries(prev => prev.filter((_, idx) => idx !== index));
  };

  const confirmFinishOrder = () => runLocked(async () => {
    if (!selectedOrder) return;
    try {
      // Transacción: cierra la orden, descuenta desgaste y suma las piezas del mes a la vez.
      // Si otra persona ya la cerró, falla en lugar de contar doble.
      const finished = await finishWorkOrder({
        orderId: selectedOrder.id,
        wear: toolWearEntries,
        operator: userName,
        loanedUnitsHints: loanedByToolId
      });

      const wearSummaryParts: string[] = [];
      for (const w of finished.wear) {
        const statusDetail = w.discarded
          ? 'Unidad llegó a 0% (dada de baja del stock)'
          : `Restante: ${w.remainingLife}%`;

        await logSystemEvent(
          'HERRAMIENTAS',
          'DESGASTE HERRAMIENTA',
          userName,
          `${w.code} - ${w.description} (-${w.wearPercent}% vida útil | ${statusDetail}) en O.T. ${finished.partName}`
        );

        wearSummaryParts.push(`${w.code}: ${w.discarded ? '0% (baja)' : `${w.remainingLife}%`}`);
      }

      await logSystemEvent(
        'KANBAN',
        'TERMINAR TRABAJO',
        userName,
        `marcó como terminado el trabajo: ${finished.partName} (Cliente: ${finished.client})${
          wearSummaryParts.length > 0 ? ` | Desgaste: ${wearSummaryParts.join(', ')}` : ''
        }`,
        {
          workOrderId: finished.id,
          quantity: finished.quantity,
          operators: finished.assignedOperators
        }
      );

      setSelectedId(null);
      setToolWearEntries([]);
      setIsFinishModalOpen(false); 
      loadOrders();
      
      setSuccessMessage(
        wearSummaryParts.length > 0
          ? `Trabajo completado y vida útil actualizada (${wearSummaryParts.join(' · ')}).`
          : 'Se ha sumado al historial de completados.'
      );
      setIsSuccessModalOpen(true); 
    } catch (error: any) {
      showToast(`Error: ${error.message}`, 'error');
    }
  });

  const handleOpenEdit = () => {
    if (!selectedOrder) return;
    setEditingId(selectedOrder.id);
    setPartName(selectedOrder.partName);
    setClient(selectedOrder.client);
    setDescription(selectedOrder.description);
    setDueDate(selectedOrder.dueDate);
    setPriority(selectedOrder.priority);
    setAssignedOperators(selectedOrder.assignedOperators);
    setMaterialType(selectedOrder.materialType || '');
    setQuantity(selectedOrder.quantity || 1);
    setCustomerPhone(selectedOrder.customerPhone || '');
    setCustomerEmail(selectedOrder.customerEmail || ''); 
    setFolio(selectedOrder.folio);
    setPendingFiles([]); setRemovedAttachmentIds([]);
    setIsModalOpen(true);
  };

  const handleDeleteClick = () => {
    if (!selectedId) return;
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = () => runLocked(async () => {
    if (!selectedId) return;
    try {
      const orderToDelete = workOrders.find(wo => wo.id === selectedId);
      await workOrderRepository.delete(selectedId);
      // Planos de la orden: se borran del almacén (si falla, solo quedan archivos sin referencia)
      const orphanPaths = orderToDelete?.attachments.map(a => a.pathname) ?? [];
      if (orphanPaths.length) {
        deleteAttachmentFiles(orphanPaths).catch(err => console.warn('[adjuntos] no se borraron los planos', err));
      }
      await logSystemEvent(
        'KANBAN',
        'ELIMINAR TRABAJO',
        userName,
        `eliminó el trabajo: ${orderToDelete?.partName || selectedId}`
      );

      setSelectedId(null);
      setIsDeleteModalOpen(false);
      loadOrders();
      showToast(`Trabajo "${orderToDelete?.partName || selectedId}" eliminado.`, 'success');
    } catch (error: any) {
      showToast(`Error al eliminar: ${error.message}`, 'error');
    }
  });

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    return runLocked(async () => {
    try {
      let savedOrderId: string | null = null;
      let savedPartName = partName;
      if (editingId) {
        const existing = workOrders.find(wo => wo.id === editingId);
        if (existing) {
          existing.partName = partName;
          existing.client = client;
          existing.description = description;
          existing.dueDate = dueDate;
          existing.priority = priority;
          existing.assignedOperators = assignedOperators;
          existing.materialType = materialType;
          existing.quantity = Number(quantity);
          existing.customerPhone = customerPhone;
          existing.customerEmail = customerEmail; 
          
          await workOrderRepository.save(existing);
          savedOrderId = existing.id;
          await logSystemEvent(
            'KANBAN',
            'EDITAR TRABAJO',
            userName,
            `editó el trabajo ${existing.folio}: ${partName} (Cliente: ${client})`
          );
          showToast('Trabajo actualizado exitosamente.', 'success');
        }
      } else {
        const created = await createWorkOrderUseCase.execute({
          partName, 
          client, 
          description, 
          dueDate, 
          priority, 
          assignedOperators,
          materialType,
          quantity: Number(quantity),
          customerPhone,
          customerEmail,
          folio
        });
        savedOrderId = created.id;
        savedPartName = created.partName;
        await logSystemEvent(
          'KANBAN',
          'NUEVO TRABAJO',
          userName,
          `creó el trabajo ${created.folio}: ${partName} para el cliente ${client} (Prioridad: ${priority})`
        );
        showToast('Nuevo trabajo creado exitosamente.', 'success');
      }

      if (savedOrderId) {
        const attachmentProblem = await syncAttachments(savedOrderId, savedPartName);
        if (attachmentProblem) showToast(attachmentProblem, 'error');
      }
      
      setIsModalOpen(false);
      setEditingId(null);
      setPartName(''); setClient(''); setDescription(''); setDueDate(''); setPriority('Baja'); setAssignedOperators([]);
      setMaterialType(''); setQuantity(1); setCustomerPhone(''); setCustomerEmail(''); setFolio(''); setPendingFiles([]); setRemovedAttachmentIds([]);
      loadOrders();
    } catch (error: any) {
      showToast(`Error: ${error.message}`, 'error');
    }
    });
  };

  /**
   * Después de guardar la orden: sube los archivos nuevos y quita los marcados.
   * La orden ya quedó guardada aunque algo falle aquí; devuelve el aviso a mostrar.
   */
  const syncAttachments = async (orderId: string, title: string): Promise<string | null> => {
    const removed = removedAttachmentIds;
    const files = pendingFiles;
    if (!removed.length && !files.length) return null;
    const previous = workOrders.find(wo => wo.id === orderId)?.attachments ?? [];
    const uploaded: WorkOrderAttachment[] = [];
    const problems: string[] = [];
    for (const [i, file] of files.entries()) {
      const prefix = files.length > 1 ? `Subiendo plano ${i + 1} de ${files.length}` : 'Subiendo plano';
      setUploadStatus(`${prefix}…`);
      try {
        uploaded.push(await uploadAttachment(orderId, file, userName, p => setUploadStatus(`${prefix} · ${Math.round(p)}%`)));
      } catch (error) {
        problems.push(error instanceof Error ? error.message : `No se pudo subir "${file.name}".`);
      }
    }
    try {
      setUploadStatus('Guardando archivos en la orden…');
      await workOrderRepository.updateAttachments(orderId, { add: uploaded, removeIds: removed }, ATTACHMENT_MAX_PER_ORDER);
      const removedPaths = previous.filter(a => removed.includes(a.id)).map(a => a.pathname);
      if (removedPaths.length) {
        deleteAttachmentFiles(removedPaths).catch(err => console.warn('[adjuntos] no se borraron los planos', err));
      }
      const parts = [
        uploaded.length ? `adjuntó ${uploaded.map(a => a.name).join(', ')}` : '',
        removed.length ? `quitó ${removed.length} archivo(s)` : ''
      ].filter(Boolean);
      if (parts.length) {
        await logSystemEvent('KANBAN', 'ADJUNTAR PLANO', userName, `${parts.join(' y ')} en el trabajo: ${title}`);
      }
    } catch (error) {
      if (uploaded.length) deleteAttachmentFiles(uploaded.map(a => a.pathname)).catch(() => {});
      problems.push(error instanceof Error ? error.message : 'No se pudieron guardar los archivos en la orden.');
    } finally {
      setUploadStatus(null);
    }
    return problems.length
      ? `La orden se guardó, pero hubo un problema con los archivos: ${problems.join(' ')} Puedes reintentar desde "Planos".`
      : null;
  };

  const handleAddPendingFiles = (files: File[]) => {
    const existing = editingId ? workOrders.find(wo => wo.id === editingId)?.attachments ?? [] : [];
    const kept = existing.filter(a => !removedAttachmentIds.includes(a.id)).length;
    const { valid, errors } = pickValidFiles(files, ATTACHMENT_MAX_PER_ORDER - kept - pendingFiles.length);
    if (errors.length) showToast(errors.join(' '), 'error');
    if (valid.length) setPendingFiles(prev => [...prev, ...valid]);
  };

  const handleOpenAttachment = async (att: WorkOrderAttachment) => {
    try {
      await openAttachment(att);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudo abrir el archivo.', 'error');
    }
  };

  const filesOrder = filesOrderId ? workOrders.find(wo => wo.id === filesOrderId) ?? null : null;
  const editingAttachments = editingId ? workOrders.find(wo => wo.id === editingId)?.attachments ?? [] : [];
  const keptAttachmentCount = editingAttachments.filter(a => !removedAttachmentIds.includes(a.id)).length;

  const columns = ['Pendiente', 'Asignado', 'Trabajando', 'Inspección'];
  const todayStr = new Date().toISOString().split('T')[0];

  const activeOrders = useMemo(() => workOrders.filter(wo => wo.status !== 'Terminada'), [workOrders]);
  const filtersOn = hasActiveFilters(filters);
  const visibleOrders = useMemo(
    () => filterAndSortOrders(activeOrders, filters, todayStr),
    [activeOrders, filters, todayStr]
  );
  const filterOperators = useMemo(() => {
    const names = new Set(dbOperators);
    activeOrders.forEach(wo => wo.assignedOperators.forEach(op => names.add(op)));
    return [...names].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
  }, [dbOperators, activeOrders]);

  const changeFilters = (next: ProductionFilterState) => {
    if (next.sort !== filters.sort) {
      try { localStorage.setItem(SORT_STORAGE_KEY, next.sort); } catch { /* modo privado */ }
    }
    setFilters(next);
  };
  const clearFilters = () => setFilters(prev => ({ ...DEFAULT_PRODUCTION_FILTERS, sort: prev.sort }));

  // Si la orden seleccionada queda oculta por un filtro, se quita la selección
  // para no mover de etapa algo que no se ve en pantalla
  useEffect(() => {
    if (selectedId && !visibleOrders.some(wo => wo.id === selectedId)) setSelectedId(null);
  }, [visibleOrders, selectedId]);

  const openNewOrder = () => {
    setEditingId(null); 
    setPartName(''); setClient(''); setDescription(''); setDueDate(''); setPriority('Baja'); setAssignedOperators([]);
    setMaterialType(''); setQuantity(1); setCustomerPhone(''); setCustomerEmail(''); setFolio(''); setPendingFiles([]); setRemovedAttachmentIds([]);
    setIsModalOpen(true);
  };

  useEffect(() => {
    if (!isModalOpen) return;
    clientRepository.getAll()
      .then(setClients)
      .catch(err => console.warn('[clientes] no se pudo cargar el catálogo', err));
  }, [isModalOpen]);

  const handleSelectClient = (c: Client) => {
    setCustomerPhone(c.phone);
    setCustomerEmail(c.email);
  };

  const handleSaveNewClient = async () => {
    if (isSavingClient) return;
    setIsSavingClient(true);
    try {
      const created = await clientRepository.create({ name: client, phone: customerPhone, email: customerEmail });
      setClients(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })));
      setClient(created.name);
      await logSystemEvent('KANBAN', 'NUEVO CLIENTE', userName, `dio de alta al cliente: ${created.name}`);
      showToast(`Cliente "${created.name}" guardado.`, 'success');
    } catch (error) {
      if (error instanceof ClientExistsError) {
        clientRepository.getAll().then(setClients).catch(() => {});
      }
      showToast(error instanceof Error ? error.message : 'No se pudo guardar el cliente.', 'error');
    } finally {
      setIsSavingClient(false);
    }
  };

  const handleUpdateClientContact = async (c: Client) => {
    if (isSavingClient) return;
    setIsSavingClient(true);
    try {
      const contact = { phone: customerPhone.trim(), email: customerEmail.trim() };
      await clientRepository.updateContact(c.id, contact);
      setClients(prev => prev.map(x => (x.id === c.id ? { ...x, ...contact } : x)));
      await logSystemEvent('KANBAN', 'EDITAR CLIENTE', userName, `actualizó el contacto del cliente: ${c.name}`);
      showToast(`Contacto de "${c.name}" actualizado.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'No se pudo actualizar el cliente.', 'error');
    } finally {
      setIsSavingClient(false);
    }
  };

  // Ctrl + K → "Crear orden de trabajo"
  useCommandIntent('PRODUCCION', () => {
    if (userRole !== 'Administrador') {
      showToast('Solo el administrador puede crear órdenes de trabajo.', 'error');
      return;
    }
    openNewOrder();
  });

  const handleContextMenu = (e: React.MouseEvent, id?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(id || null);
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  const renderCard = (wo: WorkOrder, isOverlay = false) => {
    const isSelected = !isOverlay && selectedId === wo.id;
    const isDelayed = wo.dueDate && wo.dueDate < todayStr;

    let cardStyle = "bg-white border border-line shadow-[0_1px_2px_rgb(60_30_10/0.04),0_8px_24px_rgb(60_30_10/0.04)] hover:-translate-y-0.5 hover:shadow-md";
    if (isDelayed) {
      cardStyle = "bg-white border border-red-200 shadow-[0_1px_2px_rgb(60_30_10/0.04),0_8px_24px_rgb(60_30_10/0.04)] hover:-translate-y-0.5 hover:shadow-md";
    }
    if (isSelected) {
      cardStyle = "bg-orange-50 border-2 border-orange-500 shadow-[0_0_0_4px_rgb(238_106_31/0.12)] z-20";
    }

    const priorityBadge =
      wo.priority === 'Critica'
        ? 'bg-red-100 text-red-700 border-red-200'
        : wo.priority === 'Alta'
        ? 'bg-orange-100 text-orange-700 border-orange-200'
        : wo.priority === 'Media'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : 'bg-soft text-muted border-line';

    return (
      <div 
        onClick={(e) => {
          e.stopPropagation(); 
          setSelectedId(wo.id);
          setContextMenu(null);
        }}
        onContextMenu={(e) => {
          // En pantallas táctiles, mantener presionado sirve para arrastrar, no para el menú
          if ((e.nativeEvent as PointerEvent).pointerType === 'touch') {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          handleContextMenu(e, wo.id);
        }}
        className={`relative cursor-pointer overflow-hidden rounded-xl p-4 transition duration-200 ease-out-expo ${cardStyle}`}
      >
        {isDelayed && (
          <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full bg-red-600/10 px-2.5 py-1 text-xs font-extrabold text-red-700">
            <TriangleAlert className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
            Trabajo retrasado
          </div>
        )}

        <div className="flex justify-between items-start mb-1 gap-2">
          <h4 className="break-all text-base font-extrabold leading-tight text-ink">{wo.partName}</h4>
          <span className="mt-0.5 max-w-[55%] shrink-0 text-right font-mono text-xs text-muted [overflow-wrap:anywhere]">{wo.folio}</span>
        </div>

        <p className="mb-2.5 line-clamp-2 break-all text-[13px] leading-snug text-muted">{wo.description || 'Sin notas adicionales'}</p>
        <p className="mb-3 flex items-center gap-2 truncate text-sm font-bold text-ink">
          {wo.assignedOperators.some(op => photoForName(op)) ? (
            <span className="flex shrink-0 -space-x-1.5" aria-hidden="true">
              {wo.assignedOperators.slice(0, 3).map(op => (
                <Avatar key={op} name={op} photo={photoForName(op)} className="size-6 text-[10px] ring-2 ring-white" />
              ))}
            </span>
          ) : (
            <UserRound className="size-4 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
          )}
          <span className="truncate">{wo.assignedOperators.join(', ') || 'Sin operador'}</span>
        </p>
        
        <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${priorityBadge}`}>
              {wo.priority}
            </span>
            {wo.attachments.length > 0 && (
              <button
                type="button"
                onPointerDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation();
                  setSelectedId(wo.id);
                  setFilesOrderId(wo.id);
                }}
                title="Ver planos y notas"
                aria-label={`Ver ${wo.attachments.length} archivo(s) adjunto(s) de ${wo.partName}`}
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 text-xs font-extrabold text-sky-700 transition hover:bg-sky-100 cursor-pointer"
              >
                <Paperclip className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
                {wo.attachments.length}
              </button>
            )}
          </span>
          <span className={`inline-flex items-center gap-1.5 text-[13px] ${isDelayed ? 'text-red-700 font-bold' : 'text-muted font-medium'}`}>
            <CalendarDays className="size-3.5" strokeWidth={2} aria-hidden="true" />
            {formatDateToMexican(wo.dueDate)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div 
      className="flex flex-col relative select-none sm:h-[80vh]"
      onClick={() => {
        setSelectedId(null);
        setContextMenu(null);
      }}
    >
      {/* MENÚ CONTEXTUAL */}
      {contextMenu && (
        <ContextMenu
          key={`${contextMenu.x}-${contextMenu.y}`}
          x={contextMenu.x}
          y={contextMenu.y}
          className="z-[150]"
          onClick={(e) => e.stopPropagation()}
        >
          {userRole === 'Administrador' && (
            <button 
              className="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2 transition cursor-pointer" 
              onClick={() => { 
                setContextMenu(null); 
                setEditingId(null); 
                setPartName(''); setClient(''); setDescription(''); setDueDate(''); setPriority('Baja'); setAssignedOperators([]);
                setMaterialType(''); setQuantity(1); setCustomerPhone(''); setCustomerEmail(''); setFolio(''); setPendingFiles([]); setRemovedAttachmentIds([]);
                setIsModalOpen(true); 
              }}
            >
              Nuevo Trabajo
            </button>
          )}
          
          {selectedOrder && (
            <>
              {userRole === 'Administrador' && (
                <button 
                  className="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2 transition cursor-pointer" 
                  onClick={() => { setContextMenu(null); handleOpenEdit(); }}
                >
                  Editar Trabajo
                </button>
              )}

              <button 
                className="min-h-11 w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2 transition cursor-pointer" 
                onClick={() => { setContextMenu(null); setTravelerOrder(selectedOrder ?? null); }}
              >
                Hoja de ruta
              </button>

              <button 
                className="min-h-11 w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 flex items-center gap-2 transition cursor-pointer" 
                onClick={() => { setContextMenu(null); setFilesOrderId(selectedOrder.id); }}
              >
                Planos y notas
              </button>

              {selectedOrder.status === 'Inspección' && canActOnOrder && (
                <button 
                  className="w-full text-left px-4 py-2 text-sm text-emerald-700 font-semibold hover:bg-emerald-50 flex items-center gap-2 transition cursor-pointer" 
                  onClick={() => { setContextMenu(null); handleFinishClick(); }}
                >
                  Terminar Trabajo
                </button>
              )}

              {userRole === 'Administrador' && (
                <>
                  <div className="h-px bg-gray-100 my-1 mx-2"></div>
                  <button 
                    className="min-h-11 w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 hover:text-red-700 font-bold flex items-center gap-2 transition cursor-pointer" 
                    onClick={() => { setContextMenu(null); handleDeleteClick(); }}
                  >
                    Eliminar Trabajo
                  </button>
                </>
              )}
            </>
          )}
        </ContextMenu>
      )}
      
      {/* NOTIFICACIÓN TOAST */}
      <ToastBanner toast={toast} />

      {/* BARRA DE ACCIONES SUPERIOR */}
 {/* En teléfono se queda flotando arriba al bajar y se puede plegar */}
      <FloatingBarSlot open={actionsOpen} reserveOpen={false} className="mb-5 max-sm:sticky max-sm:top-2 max-sm:z-[25]">
      <div 
        className={`ui-card grid grid-cols-2 gap-2 p-3.5 max-sm:shadow-md sm:flex sm:flex-wrap sm:items-center sm:gap-2.5 sm:p-4 sm:px-5 transition-[margin,border-radius,padding] duration-500 ease-out-expo motion-reduce:transition-none ${actionsOpen ? '' : 'max-sm:mx-5 max-sm:gap-0 max-sm:rounded-[26px] max-sm:py-1.5'}`} 
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setActionsOpen(open => !open)}
          aria-expanded={actionsOpen}
          className="col-span-2 flex min-h-10 items-center gap-2 text-left text-sm sm:hidden"
        >
          <span className="shrink-0 font-extrabold text-muted">Acciones</span>
          <span className="min-w-0 flex-1 truncate font-extrabold text-ink">
            · {selectedOrder ? selectedOrder.partName : 'toca una orden'}
          </span>
          <ChevronDown className={`size-5 shrink-0 text-muted transition-transform ${actionsOpen ? 'rotate-180' : ''}`} strokeWidth={2} aria-hidden="true" />
        </button>
        <span className="mr-1 hidden text-sm font-extrabold text-muted sm:inline">Acciones</span>

        <MobileCollapse open={actionsOpen} outerClassName="col-span-2" className="ui-stagger-x grid grid-cols-2 gap-2 pt-1">
        
        <HoldToConfirmButton
          onConfirm={handleRevertPhase}
          disabled={!selectedOrder || selectedOrder.status === 'Pendiente' || !canActOnOrder || isSubmitting}
          progressClassName="bg-slate-400/30"
          className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border px-3 text-[15px] font-bold transition-all sm:px-4 ${
            selectedOrder && selectedOrder.status !== 'Pendiente' && canActOnOrder
              ? 'bg-white border-line text-ink hover:bg-soft cursor-pointer' 
              : 'bg-soft border-line text-muted/60 cursor-not-allowed'
          }`}
          title="Regresar a la etapa anterior (en tableta: mantén presionado)"
        >
          <ChevronLeft className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          {selectedOrder && PREV_STAGE[selectedOrder.status] ? `Regresar a ${PREV_STAGE[selectedOrder.status]}` : 'Anterior'}
        </HoldToConfirmButton>

        <HoldToConfirmButton
          onConfirm={handleAdvancePhase}
          disabled={!selectedOrder || selectedOrder.status === 'Inspección' || selectedOrder.status === 'Terminada' || !canActOnOrder || isSubmitting}
          progressClassName="bg-white/30"
          className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border px-3 text-[15px] font-bold transition-all sm:px-4 ${
            selectedOrder && selectedOrder.status !== 'Inspección' && selectedOrder.status !== 'Terminada' && canActOnOrder
              ? 'bg-ink border-ink text-white hover:brightness-125 cursor-pointer' 
              : 'bg-soft border-line text-muted/60 cursor-not-allowed'
          }`}
          title="Avanzar a la siguiente etapa (en tableta: mantén presionado)"
        >
          {isSubmitting ? 'Guardando…' : selectedOrder && NEXT_ACTION[selectedOrder.status] ? NEXT_ACTION[selectedOrder.status] : 'Siguiente'}
          <ChevronRight className="size-[18px]" strokeWidth={2} aria-hidden="true" />
        </HoldToConfirmButton>

        <button 
          onClick={handleFinishClick}
          disabled={!selectedOrder || selectedOrder.status !== 'Inspección' || !canActOnOrder || isSubmitting}
          className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border px-3 text-[15px] font-bold transition-all sm:px-4 ${
            selectedOrder && selectedOrder.status === 'Inspección' && canActOnOrder
              ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700 cursor-pointer' 
              : 'bg-soft border-line text-muted/60 cursor-not-allowed'
          }`}
        >
          <Check className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          Terminar trabajo
        </button>

        <button 
          onClick={() => setTravelerOrder(selectedOrder ?? null)}
          disabled={!selectedOrder}
          className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border px-3 text-[15px] font-bold transition-all sm:px-4 ${
            selectedOrder 
              ? 'bg-white border-line text-ink hover:bg-soft cursor-pointer' 
              : 'bg-soft border-line text-muted/60 cursor-not-allowed'
          }`}
          title="Ver e imprimir la hoja de ruta"
        >
          <Printer className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          Hoja de ruta
        </button>

        <button 
          onClick={() => setFilesOrderId(selectedOrder?.id ?? null)}
          disabled={!selectedOrder}
          className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border px-3 text-[15px] font-bold transition-all sm:px-4 ${
            selectedOrder 
              ? 'bg-white border-line text-ink hover:bg-soft cursor-pointer' 
              : 'bg-soft border-line text-muted/60 cursor-not-allowed'
          }`}
          title="Ver planos, archivos y notas de la orden"
        >
          <Paperclip className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          Planos{selectedOrder && selectedOrder.attachments.length > 0 ? ` (${selectedOrder.attachments.length})` : ''}
        </button>

        {userRole === 'Administrador' && (
          <>
            <div className="mx-1 hidden h-7 w-px bg-line sm:block" aria-hidden="true"></div>

            <button 
              onClick={handleOpenEdit}
              disabled={!selectedId}
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-[15px] font-bold transition-all sm:px-4 ${
                selectedId 
                  ? 'bg-white border-line text-ink hover:bg-soft cursor-pointer' 
                  : 'bg-soft border-line text-muted/60 cursor-not-allowed'
              }`}
            >
              <Pencil className="size-[18px]" strokeWidth={2} aria-hidden="true" />
              Editar
            </button>

            <button 
              onClick={handleDeleteClick}
              disabled={!selectedId}
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-[15px] font-bold transition-all sm:px-4 ${
                selectedId 
                  ? 'bg-white border-line text-red-700 hover:bg-red-50 cursor-pointer' 
                  : 'bg-soft border-line text-muted/60 cursor-not-allowed'
              }`}
            >
              <Trash2 className="size-[18px]" strokeWidth={2} aria-hidden="true" />
              Eliminar
            </button>
          </>
        )}

        </MobileCollapse>

        <div className="col-span-2 mt-1.5 hidden w-full items-center gap-2 overflow-hidden border-t border-line pt-3 text-sm sm:flex">
          <span className="shrink-0 font-semibold text-muted">Seleccionado:</span>
          <span className="break-all font-extrabold text-ink">
            {selectedOrder ? selectedOrder.partName : 'Ninguno'}
          </span>
          {selectedOrder && canActOnOrder && (
            <span className="ml-auto hidden shrink-0 text-xs font-semibold text-muted [@media(pointer:coarse)]:inline">
              Mantén presionado para mover de etapa, o arrastra la tarjeta
            </span>
          )}
        </div>
      </div>
      </FloatingBarSlot>

      {/* BUSCAR, FILTRAR Y ORDENAR (no flota: se va con la página al bajar) */}
      {!loadError && activeOrders.length > 0 && (
        <ProductionFilterBar
          filters={filters}
          onChange={changeFilters}
          onClear={clearFilters}
          operators={filterOperators}
          shownCount={visibleOrders.length}
          totalCount={activeOrders.length}
        />
      )}

      {/* ERROR DE CARGA */}
      {loadError && (
        <div className="ui-card mb-4" onClick={e => e.stopPropagation()}>
          <EmptyState
            icon={TriangleAlert}
            tone="error"
            compact
            title="No se pudieron cargar las órdenes"
            description={loadError}
            actions={[{ label: 'Reintentar', icon: RefreshCw, onClick: retryLoad }]}
          />
        </div>
      )}

      {/* SIN ÓRDENES ACTIVAS */}
      {!isLoading && !loadError && activeOrders.length === 0 && (
        <div className="ui-card mb-4" onClick={e => e.stopPropagation()}>
          <EmptyState
            icon={ClipboardList}
            title="No hay órdenes activas en producción"
            description={
              userRole === 'Administrador'
                ? 'Crea la primera orden de trabajo para empezar a darle seguimiento en el tablero.'
                : 'Cuando el administrador registre o te asigne un trabajo, aparecerá aquí.'
            }
            actions={userRole === 'Administrador' ? [{ label: 'Crear orden de trabajo', icon: Plus, onClick: openNewOrder }] : []}
          />
        </div>
      )}

      {/* NINGUNA ORDEN COINCIDE CON LA BÚSQUEDA */}
      {!isLoading && !loadError && activeOrders.length > 0 && visibleOrders.length === 0 && (
        <div className="ui-card mb-4" onClick={e => e.stopPropagation()}>
          <EmptyState
            icon={SearchX}
            compact
            title="Ninguna orden coincide con la búsqueda"
            description="Revisa lo que escribiste o quita algún filtro para ver más órdenes."
            actions={[{ label: 'Limpiar filtros', icon: X, onClick: clearFilters }]}
          />
        </div>
      )}

      {isLoading && <LoadingLabel text="Cargando órdenes de producción" />}

      {/* TABLERO KANBAN (arrastrar y soltar entre columnas) */}
      <DndContext sensors={sensors} collisionDetection={collisionDetection} autoScroll={{ threshold: { x: 0.1, y: 0.15 }, acceleration: 6 }} onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={() => setDraggingId(null)}>
      <div 
        className="flex flex-1 flex-col gap-4 pb-4 sm:snap-x sm:flex-row sm:overflow-x-auto"
        onContextMenu={(e) => handleContextMenu(e)}
      >
        {columns.map(col => {
          const columnOrders = visibleOrders.filter(wo => (optimisticStatus[wo.id] ?? wo.status) === col);
          const count = columnOrders.length;
          const columnTotal = filtersOn ? activeOrders.filter(wo => (optimisticStatus[wo.id] ?? wo.status) === col).length : count;
          const isCollapsed = !!collapsedColumns[col];

          return (
            <DroppableColumn
              key={col}
              id={col}
              className="flex flex-col sm:min-w-[260px] sm:flex-1 sm:snap-start overflow-hidden rounded-2xl bg-column/55 p-3.5 transition-[box-shadow,background-color] duration-150"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCollapsedColumns(prev => ({ ...prev, [col]: !prev[col] }));
                }}
                aria-expanded={!isCollapsed}
                className={`flex w-full items-center gap-2.5 px-1.5 py-1 text-left max-sm:min-h-10 sm:pointer-events-none ${isCollapsed ? 'max-sm:mb-0' : 'mb-3'}`}
                tabIndex={-1}
              >
                <span className={`size-2.5 shrink-0 rounded-full ${COLUMN_DOT[col]}`} aria-hidden="true"></span>
                <h3 className="flex-1 text-[17px] font-extrabold text-ink">{col}</h3>
                <span className="min-w-[30px] rounded-full bg-white px-2.5 py-0.5 text-center text-[13px] font-extrabold text-ink">
                  {filtersOn ? (
                    <span title={`${count} de ${columnTotal} órdenes coinciden`}>
                      {count}<span className="font-bold text-muted">/{columnTotal}</span>
                    </span>
                  ) : count}
                </span>
                <ChevronDown
                  className={`size-5 shrink-0 text-muted transition-transform sm:hidden ${isCollapsed ? '-rotate-90' : ''}`}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </button>
              
              {/* -mx/-my + px/py: margen interno para que el borde y el halo de la tarjeta seleccionada no se corten */}
              <div className={`-mx-1.5 -mb-1.5 flex-1 space-y-3 overflow-y-auto px-1.5 pb-1.5 pt-0.5 ${isCollapsed ? 'max-sm:hidden' : ''}`}>
                {isLoading && <SkeletonCards count={col === 'Pendiente' ? 3 : 2} />}
                {!isLoading && count === 0 && visibleOrders.length > 0 && (
                  <div className="flex flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-column-line px-3 py-6 text-center text-muted">
                    <Inbox className="size-5" strokeWidth={1.9} aria-hidden="true" />
                    <span className="text-[13px] font-semibold">
                      {draggingId ? 'Suelta aquí la orden' : filtersOn ? 'Ninguna coincide en esta etapa' : 'Sin órdenes en esta etapa'}
                    </span>
                  </div>
                )}
                {columnOrders.map((wo, index) => (
                  <div key={wo.id} className="ui-reveal" style={revealDelay(index)}>
                    <DraggableCard id={wo.id} disabled={!canActOn(wo) || isSubmitting}>
                      {renderCard(wo)}
                    </DraggableCard>
                  </div>
                ))}
              </div>
            </DroppableColumn>
          );
        })}
      </div>

      <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}>
        {draggingId && workOrders.find(wo => wo.id === draggingId) ? (
          <div className="rotate-[1.5deg] scale-[1.03] cursor-grabbing drop-shadow-xl">
            {renderCard(workOrders.find(wo => wo.id === draggingId)!, true)}
          </div>
        ) : null}
      </DragOverlay>
      </DndContext>

      {/* BOTÓN FLOTANTE NUEVO TRABAJO */}
      {userRole === 'Administrador' && (
        <button 
          onClick={openNewOrder}
          aria-label="Crear nuevo trabajo"
          className="fixed bottom-5 right-5 sm:bottom-8 sm:right-8 bg-orange-600 hover:bg-orange-700 text-white w-16 h-16 rounded-full shadow-[0_12px_28px_rgb(238_106_31/0.35)] transition-all duration-200 hover:scale-105 active:scale-95 z-50 cursor-pointer flex items-center justify-center group"
          title="Crear Nuevo Trabajo"
        >
          <svg className="w-6 h-6 text-white transition-transform duration-200 group-hover:rotate-90" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15"></path>
          </svg>
        </button>
      )}

      {isClientsManagerOpen && (
        <ClientsManager
          onClose={() => setIsClientsManagerOpen(false)}
          canEdit={userRole === 'Administrador'}
          canDelete={userRole === 'Administrador'}
          userName={userName}
          onChanged={setClients}
        />
      )}

      {/* MODAL FORMULARIO (Crear / Editar) */}
      {isModalOpen && (
        <div 
          className={`fixed inset-0 bg-[#1C1714]/45 flex items-center justify-center z-50 p-4 ${isClosingModal ? 'animate-fadeOut' : 'animate-fadeIn'}`} 
          onClick={closeModal}
        >
          <div 
            className={`relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92dvh] overflow-y-auto p-5 sm:p-7 ${isClosingModal ? 'animate-scaleDown' : 'animate-scaleUp'}`}
            onClick={e => e.stopPropagation()}
          >
            <ModalCloseButton />
            <h2 className="ui-modal-head [--modal-head-top:-1.25rem] sm:[--modal-head-top:-1.75rem] -mx-5 -mt-5 px-5 pt-5 sm:-mx-7 sm:-mt-7 sm:px-7 sm:pt-7 text-lg font-extrabold text-slate-900 mb-5 uppercase tracking-wide border-b border-gray-100 pb-3">
              {editingId ? 'Editar Trabajo Kanban' : 'Nuevo Trabajo Kanban'}
            </h2>
            
            <form onSubmit={handleSubmitForm} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="wo-folio" className="block text-xs font-bold text-slate-600 mb-1">
                    Folio de la orden{editingId ? ':' : ' (opcional):'}
                  </label>
                  {editingId ? (
                    <>
                      <input id="wo-folio" type="text" value={folio} readOnly className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition bg-gray-50 font-mono text-muted" />
                      <p className="mt-1.5 text-xs text-muted">El folio no se cambia después de crear la orden.</p>
                    </>
                  ) : (
                    <>
                      <input id="wo-folio" type="text" value={folio} maxLength={FOLIO_MAX_LENGTH} onChange={e => setFolio(e.target.value)} placeholder="Ej. Cotización 190" autoComplete="off" className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition" />
                      <p className="mt-1.5 text-xs text-muted">Si lo dejas vacío se genera solo (WO-1234).</p>
                    </>
                  )}
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-bold text-slate-600">Cliente:</label>
                    <button type="button" onClick={() => setIsClientsManagerOpen(true)} className="text-xs font-bold text-orange-700 hover:underline cursor-pointer">
                      Clientes guardados
                    </button>
                  </div>
                  <ClientPicker
                    value={client}
                    onChange={setClient}
                    clients={clients}
                    onSelect={handleSelectClient}
                    phone={customerPhone}
                    email={customerEmail}
                    canManage={userRole === 'Administrador' || userRole === 'Operador'}
                    busy={isSavingClient}
                    onSaveNew={handleSaveNewClient}
                    onUpdateContact={handleUpdateClientContact}
                    inputClassName="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Teléfono de Contacto:</label>
                  <input type="tel" placeholder="Ej. 4421234567" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Correo Electrónico:</label>
                  <input type="email" placeholder="cliente@correo.com" value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Título / Pieza:</label>
                <input type="text" value={partName} onChange={e => setPartName(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition" required />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Tipo de Material:</label>
                  <input type="text" placeholder="Ej. Acero 1045, Aluminio 6061" value={materialType} onChange={e => setMaterialType(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition" required />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Cantidad de Piezas:</label>
                  <NumberInput min={1} value={quantity} onValueChange={setQuantity} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition" required />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Notas e indicaciones de maquinado:</label>
                <textarea value={description} onChange={e => setDescription(e.target.value)} rows={4} placeholder="Ej. Tolerancias, acabado, tratamiento térmico, revisión del plano, instrucciones para el operador…" className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition" />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Fecha de Entrega:</label>
                  <DatePicker value={dueDate} onChange={setDueDate} aria-label="Fecha de entrega" minYear={new Date().getFullYear() - 2} maxYear={new Date().getFullYear() + 5} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm bg-white" required />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Prioridad:</label>
                  <Select value={priority} onChange={e => setPriority(e.target.value as Priority)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2 text-sm focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition bg-white">
                    <option value="Baja">Baja</option>
                    <option value="Media">Media</option>
                    <option value="Alta">Alta</option>
                    <option value="Critica">Crítica</option>
                  </Select>
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span id="wo-operators-label" className="block text-xs font-bold text-slate-600">Operadores asignados (toca para marcar uno o varios):</span>
                  {assignedOperators.length > 0 && (
                    <span className="shrink-0 whitespace-nowrap text-xs font-bold text-muted">{assignedOperators.length} {assignedOperators.length === 1 ? 'marcado' : 'marcados'}</span>
                  )}
                </div>
                {(() => {
                  // Incluye asignados que ya no están en la lista (ej. cuenta dada de baja) para poder quitarlos
                  const options = [...dbOperators, ...assignedOperators.filter(op => !dbOperators.includes(op))];
                  if (options.length === 0) {
                    return <p className="rounded-lg border border-dashed border-gray-300 p-3 text-sm text-muted">No hay operadores registrados. Dalos de alta en Control.</p>;
                  }
                  return (
                    <div role="group" aria-labelledby="wo-operators-label" className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:grid-cols-3">
                      {options.map(op => {
                        const checked = assignedOperators.includes(op);
                        return (
                          <label
                            key={op}
                            className={`flex min-h-11 cursor-pointer select-none items-center gap-2.5 rounded-lg border px-3 py-2 text-sm font-bold transition ${checked ? 'border-orange-500 bg-orange-50 text-ink' : 'border-gray-300 bg-white text-slate-700 hover:bg-soft'}`}
                          >
                            <input type="checkbox" checked={checked} onChange={() => toggleOperator(op)} className="sr-only peer" />
                            <span
                              aria-hidden="true"
                              className={`grid size-5 shrink-0 place-items-center rounded-[5px] border-2 transition peer-focus-visible:ring-2 peer-focus-visible:ring-orange-500/50 ${checked ? 'border-orange-600 bg-orange-600 text-white' : 'border-gray-300 bg-white'}`}
                            >
                              {checked && <Check className="size-3.5" strokeWidth={3} />}
                            </span>
                            <span className="min-w-0 truncate">{op}</span>
                          </label>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              <div>
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="block text-xs font-bold text-slate-600">Planos y archivos (PDF, Excel o foto):</span>
                  <span className="text-xs font-bold text-muted">{keptAttachmentCount + pendingFiles.length} de {ATTACHMENT_MAX_PER_ORDER}</span>
                </div>
                {(keptAttachmentCount > 0 || pendingFiles.length > 0) && (
                  <ul className="ui-stagger mb-2 space-y-2">
                    {editingAttachments.filter(a => !removedAttachmentIds.includes(a.id)).map(att => (
                      <FileRow
                        key={att.id}
                        name={att.name}
                        contentType={att.contentType}
                        detail={attachmentDetail(att)}
                        onOpen={() => handleOpenAttachment(att)}
                        onRemove={() => setRemovedAttachmentIds(prev => [...prev, att.id])}
                        disabled={isSubmitting}
                      />
                    ))}
                    {pendingFiles.map((file, i) => (
                      <FileRow
                        key={`${file.name}-${i}`}
                        name={file.name}
                        contentType={file.type}
                        detail={`${formatFileSize(file.size)} · se sube al guardar`}
                        onRemove={() => setPendingFiles(prev => prev.filter((_, j) => j !== i))}
                        disabled={isSubmitting}
                      />
                    ))}
                  </ul>
                )}
                {removedAttachmentIds.length > 0 && (
                  <p className="mb-2 text-xs font-bold text-red-700">
                    {removedAttachmentIds.length === 1 ? 'Se quitará 1 archivo' : `Se quitarán ${removedAttachmentIds.length} archivos`} al guardar.{' '}
                    <button type="button" onClick={() => setRemovedAttachmentIds([])} className="underline cursor-pointer">Deshacer</button>
                  </p>
                )}
                <FilePicker
                  onFiles={handleAddPendingFiles}
                  onBusyChange={setAttaching}
                  disabled={isSubmitting}
                  remaining={ATTACHMENT_MAX_PER_ORDER - keptAttachmentCount - pendingFiles.length}
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-4 mt-2 border-t border-gray-100">
                {uploadStatus && (
                  <span className="mr-auto text-sm font-bold text-orange-700" role="status">{uploadStatus}</span>
                )}
                <button type="button" onClick={closeModal} className="min-h-11 px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm rounded-lg transition cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={isSubmitting || attaching} className="min-h-11 px-6 py-2 bg-orange-600 hover:bg-orange-700 text-white font-bold text-sm rounded-lg shadow transition cursor-pointer disabled:opacity-60 disabled:cursor-wait">
                  {isSubmitting ? 'Guardando…' : editingId ? 'Actualizar Trabajo' : 'Guardar Trabajo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE CONFIRMACIÓN DE ELIMINACIÓN */}
      {isDeleteModalOpen && (
        <div 
          className={`fixed inset-0 bg-[#1C1714]/45 flex items-center justify-center z-50 p-4 ${isClosingDelete ? 'animate-fadeOut' : 'animate-fadeIn'}`} 
          onClick={closeDeleteModal}
        >
          <div 
            className={`relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[92dvh] overflow-y-auto p-7 text-center ${isClosingDelete ? 'animate-scaleDown' : 'animate-scaleUp'}`}
            onClick={e => e.stopPropagation()}
          >
            <ModalCloseButton />
            <h3 className="text-lg font-extrabold text-slate-900 mb-2">¿Eliminar Trabajo?</h3>
            <p className="text-sm text-slate-600 mb-6 font-medium leading-relaxed px-2">
              Estás a punto de eliminar el trabajo <span className="font-bold text-slate-900 break-all">"{selectedOrder?.partName}"</span>. Esta acción no se puede deshacer.
            </p>
            
            <div className="flex justify-center gap-3">
              <button 
                type="button" 
                onClick={closeDeleteModal} 
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition cursor-pointer text-xs"
              >
                Cancelar
              </button>
              <button 
                type="button" 
                onClick={async () => {
                  await confirmDelete();
                }} 
                disabled={isSubmitting}
                className="flex-1 min-h-11 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg shadow transition cursor-pointer text-sm disabled:opacity-60 disabled:cursor-wait"
              >
                {isSubmitting ? 'Eliminando…' : 'Sí, Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE ÉXITO */}
      {isSuccessModalOpen && (
        <div 
          className={`fixed inset-0 bg-[#1C1714]/45 flex items-center justify-center z-50 p-4 ${isClosingSuccess ? 'animate-fadeOut' : 'animate-fadeIn'}`} 
          onClick={closeSuccessModal}
        >
          <div 
            className={`relative bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[92dvh] overflow-y-auto p-7 text-center ${isClosingSuccess ? 'animate-scaleDown' : 'animate-scaleUp'}`}
            onClick={e => e.stopPropagation()}
          >
            <ModalCloseButton />
            <h3 className="text-lg font-extrabold text-slate-900 mb-2">Operación Exitosa</h3>
            <p className="text-sm text-slate-600 mb-6 font-medium leading-relaxed">
              {successMessage}
            </p>
            
            <button 
              type="button" 
              onClick={closeSuccessModal} 
              className="w-full py-2.5 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-lg shadow transition cursor-pointer text-xs"
            >
              Aceptar
            </button>
          </div>
        </div>
      )}

      {/* MODAL DE TERMINAR TRABAJO + DESGASTE DE HERRAMIENTAS */}
      {isFinishModalOpen && (
        <div 
          className={`fixed inset-0 bg-[#1C1714]/45 flex items-center justify-center z-50 p-4 ${isClosingFinish ? 'animate-fadeOut' : 'animate-fadeIn'}`} 
          onClick={closeFinishModal}
        >
          <div 
            className={`relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[92dvh] overflow-y-auto p-7 text-center ${isClosingFinish ? 'animate-scaleDown' : 'animate-scaleUp'}`}
            onClick={e => e.stopPropagation()}
          >
            <ModalCloseButton />
            <h3 className="text-lg font-extrabold text-slate-900 mb-2">Confirmar Finalización de Trabajo</h3>
            <p className="text-sm text-slate-600 mb-5 font-medium leading-relaxed px-2">
              Estás a punto de marcar <span className="font-bold text-slate-900 break-all">"{selectedOrder?.partName}"</span> como terminado. Pasará directamente al historial general.
            </p>

            <div className="bg-slate-50 border border-gray-200 rounded-lg p-4 mb-6 text-left">
              <div className="flex justify-between items-center mb-2">
                <div>
                  <span className="block text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                    Desgaste de Herramientas (Opcional)
                  </span>
                  <span className="text-xs text-slate-500">
                    Resta porcentaje de vida útil a los cortadores o insertos usados.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleAddToolWearRow}
                  className="px-2.5 py-1 bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold rounded transition cursor-pointer shrink-0"
                >
                  + Herramienta
                </button>
              </div>

              {toolWearEntries.length === 0 ? (
                <p className="text-xs text-slate-400 italic py-2">
                  Sin desgaste registrado para esta orden.
                </p>
              ) : (
                <div className="space-y-2 mt-3 max-h-40 overflow-y-auto pr-1">
                  {toolWearEntries.map((entry, idx) => {
                    const toolObj = availableTools.find(t => t.id === entry.toolId);
                    const currentLife = toolObj?.lifePercentage ?? 100;
                    const projectedLife = Math.max(0, currentLife - entry.wearPercent);

                    return (
                      <div key={idx} className="flex items-center gap-2 bg-white border border-gray-200 p-2 rounded">
                        <Select
                          value={entry.toolId}
                          onChange={e => handleUpdateToolWearRow(idx, 'toolId', e.target.value)}
                          className="flex-1 min-w-0 border border-gray-300 rounded px-2 py-1 text-xs font-semibold text-slate-800 bg-slate-50 outline-none"
                        >
                          {availableTools.map(t => (
                            <option key={t.id} value={t.id}>
                              {t.code} - {t.description} (Vida: {t.lifePercentage ?? 100}%)
                            </option>
                          ))}
                        </Select>

                        <div className="flex items-center gap-1 shrink-0" title={`Quedará en ${projectedLife}%`}>
                          <span className="text-xs font-bold text-red-600">-</span>
                          <NumberInput
                            min={1}
                            max={100}
                            value={entry.wearPercent}
                            aria-label="Desgaste en porcentaje"
                            onValueChange={v => handleUpdateToolWearRow(idx, 'wearPercent', v)}
                            className="w-14 border border-gray-300 rounded px-1.5 py-1 text-xs font-extrabold text-center text-slate-800"
                          />
                          <span className="text-xs font-bold text-slate-500">%</span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveToolWearRow(idx)}
                          className="px-2 py-1 rounded bg-red-50 hover:bg-red-100 text-red-600 font-bold text-xs cursor-pointer shrink-0"
                          title="Quitar"
                        >
                          Quitar
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            
            <div className="flex justify-center gap-3">
              <button 
                type="button" 
                onClick={closeFinishModal} 
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition cursor-pointer text-xs"
              >
                Cancelar
              </button>
              <button 
                type="button" 
                onClick={confirmFinishOrder} 
                disabled={isSubmitting}
                className="flex-1 min-h-11 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow transition cursor-pointer text-sm disabled:opacity-60 disabled:cursor-wait"
              >
                {isSubmitting ? 'Guardando…' : 'Sí, Terminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {filesOrder && (
        <WorkOrderFilesModal
          order={filesOrder}
          canEdit={userRole === 'Administrador'}
          userName={userName}
          onClose={() => setFilesOrderId(null)}
          onChanged={(orderId, attachments) =>
            setWorkOrders(prev => prev.map(wo => {
              if (wo.id === orderId) wo.attachments = attachments;
              return wo;
            }))
          }
          showToast={showToast}
        />
      )}

      {travelerOrder && (
        <WorkOrderTraveler
          order={travelerOrder}
          onClose={() => setTravelerOrder(null)}
          canEdit={userRole === 'Administrador' || userRole === 'Operador'}
          onRouteSaved={(orderId, route) =>
            setWorkOrders(prev => prev.map(wo => {
              if (wo.id === orderId) wo.route = route;
              return wo;
            }))
          }
        />
      )}

    </div>
  );
};