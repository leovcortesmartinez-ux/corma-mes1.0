import { useState, useEffect, useRef } from 'react';
import { InventoryItem, type ItemCategory } from '../../../domain/entities/InventoryItem';
import { ActiveLoan } from '../../../domain/entities/ActiveLoan';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import { FirestoreLoanRepository } from '../../../adapters/repositories/FirestoreLoanRepository';
import { FirestoreUserRepository } from '../../../adapters/repositories/FirestoreUserRepository';
import { logSystemEvent } from '../../services/systemLogger';
import { countInventoryAlerts } from '../badgeCounts';
import {
  checkinTool,
  checkoutTool,
  consumeMaterial,
  createInventoryItem,
  deleteInventoryItem,
  isBelowMinimum,
  updateInventoryItem
} from '../../services/inventoryOperations';
import { ArrowLeftRight, ChevronDown, PackagePlus, PackageSearch, RefreshCw, TriangleAlert } from 'lucide-react';
import { ToastBanner } from '../components/ToastBanner';
import { SkeletonRows, LoadingLabel } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { useSubmitLock } from '../hooks/useSubmitLock';
import { describeFirestoreError } from '../../services/firestoreErrors';
import { useCommandIntent } from '../commandIntents';
import { FloatingBarSlot, GrowBar, MobileCollapse, revealDelay } from '../components/Motion';
import { ModalCloseButton } from '../components/ModalCloseButton';
import { Select } from '../components/Select';
import { ContextMenu } from '../components/ContextMenu';

const inventoryRepository = new FirestoreInventoryRepository();
const loanRepository = new FirestoreLoanRepository();
const userRepository = new FirestoreUserRepository();

interface InventarioViewProps {
  onAlertsLoaded?: (count: number) => void;
  userName?: string;
  /** Texto de búsqueda inicial (desde la búsqueda rápida Ctrl + K). */
  initialSearch?: string;
}

const generateNextCode = (category: ItemCategory, currentInventory: InventoryItem[]) => {
  const prefix = category === 'Herramientas' ? 'h-' : category === 'Materiales' ? 'm-' : 'MAQ-';
  const categoryItems = currentInventory.filter(item => item.category === category);
  
  let maxNumber = 0;
  categoryItems.forEach(item => {
    const match = item.code.match(/\d+$/);
    if (match) {
      const num = parseInt(match[0], 10);
      if (num > maxNumber) maxNumber = num;
    }
  });
  
  return `${prefix}${(maxNumber + 1).toString().padStart(3, '0')}`;
};

export const InventarioView = ({ onAlertsLoaded, userName = '', initialSearch = '' }: InventarioViewProps) => {
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [loans, setLoans] = useState<ActiveLoan[]>([]);
  const [loanLifeMap, setLoanLifeMap] = useState<Record<string, number>>({});
  const [operators, setOperators] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { isSubmitting, runLocked } = useSubmitLock();
  // Teléfono y tableta vertical: barra de controles flotante/plegable y secciones plegables
  const [controlsOpen, setControlsOpen] = useState(true);
  const [inventoryCollapsed, setInventoryCollapsed] = useState(false);
  const [loansCollapsed, setLoansCollapsed] = useState(false);

  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [filterCategory, setFilterCategory] = useState('Todos');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [loanContextMenu, setLoanContextMenu] = useState<{ x: number; y: number } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isLoanModalOpen, setIsLoanModalOpen] = useState(false);
  const [isConsumeModalOpen, setIsConsumeModalOpen] = useState(false);
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' } | null>(null);

  const showToast = (message: string, type: 'error' | 'success' = 'error') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  const [formCategory, setFormCategory] = useState<ItemCategory>('Herramientas');
  const [formCode, setFormCode] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formQuantity, setFormQuantity] = useState(1);
  const [formUnit, setFormUnit] = useState('pza');
  const [formMinStock, setFormMinStock] = useState(1);
  const [formUnitLives, setFormUnitLives] = useState<number[]>([100]);
  const [formMachineStatus, setFormMachineStatus] = useState<'OPERATIVA' | 'PARADA'>('OPERATIVA');

  const [loanOperator, setLoanOperator] = useState('');
  const [selectedUnitIndex, setSelectedUnitIndex] = useState<number>(0);
  const [loanNotes, setLoanNotes] = useState('');
  const [consumeOperator, setConsumeOperator] = useState('');
  const [consumeQuantity, setConsumeQuantity] = useState(1);
  const [consumeProject, setConsumeProject] = useState('');
  const [returnStatus, setReturnStatus] = useState<'ok' | 'rota'>('ok');
  const [returnWear, setReturnWear] = useState<number>(1);
  const [returnComments, setReturnComments] = useState('');

  const selectedItem = inventory.find(item => item.id === selectedItemId);
  const selectedLoan = loans.find(loan => loan.id === selectedLoanId);

  useEffect(() => {
    if (selectedItemId) setControlsOpen(true);
  }, [selectedItemId]);

  // En teléfono la barra se encoge al bajar por la lista y vuelve a salir al subir
  // (sigue flotando arriba). Tras cada cambio se ignoran unos instantes los
  // eventos de scroll que provoca la propia animación, para que no rebote.
  useEffect(() => {
    if (selectedItemId) return;
    let lastTop: number | null = null;
    let lockedUntil = 0;
    const onScroll = (e: Event) => {
      if (!window.matchMedia('(max-width: 639.98px)').matches) return;
      const el = e.target as HTMLElement | Document;
      const top = el instanceof HTMLElement ? el.scrollTop : window.scrollY;
      const now = performance.now();
      if (lastTop === null || now < lockedUntil) {
        lastTop = top;
        return;
      }
      const delta = top - lastTop;
      if (delta > 8 && top > 160) {
        setControlsOpen(open => {
          if (open) lockedUntil = now + 650;
          return false;
        });
        lastTop = top;
      } else if (delta < -40 || top < 40) {
        setControlsOpen(open => {
          if (!open) lockedUntil = now + 650;
          return true;
        });
        lastTop = top;
      } else if (Math.abs(delta) > 40) {
        lastTop = top;
      }
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, [selectedItemId]);

  // Unidades prestadas por código: siguen siendo de la planta, no cuentan como faltante
  const loanedCountByCode = (code: string) =>
    loans.filter(l => l.code.toLowerCase() === code.toLowerCase()).length;
  const isLowStockItem = (item: InventoryItem) =>
    isBelowMinimum({
      category: item.category,
      quantity: item.quantity,
      minStock: item.minStock,
      loanedUnits: loanedCountByCode(item.code)
    });

  // Mismo cálculo que el número rojo del menú (badgeCounts.ts)
  const alertCount = countInventoryAlerts(inventory, loans);

  useEffect(() => {
    if (onAlertsLoaded) {
      onAlertsLoaded(alertCount);
    }
  }, [alertCount, onAlertsLoaded]);

  const loadData = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [inventoryData, loansResult, usersData] = await Promise.all([
        inventoryRepository.getAll(),
        loanRepository.getAllWithLife(),
        userRepository.getAll()
      ]);

      setInventory(inventoryData);
      setLoans(loansResult.loans);
      setLoanLifeMap(loansResult.lifeMap);

      const activeOperators = usersData.filter(u => u.role === 'Operador').map(u => u.name);
      setOperators(activeOperators);

      if (activeOperators.length > 0) {
        setLoanOperator(prev => prev || activeOperators[0]);
        setConsumeOperator(prev => prev || activeOperators[0]);
      }
    } catch (error) {
      console.error("Error al cargar datos:", error);
      setLoadError(describeFirestoreError(error));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('tr')) return;
      if (
        target.closest('button') ||
        target.closest('input') ||
        target.closest('select') ||
        target.closest('.fixed')
      ) {
        return;
      }
      setSelectedItemId(null);
      setSelectedLoanId(null);
      setContextMenu(null);
      setLoanContextMenu(null);
    };

    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  useEffect(() => {
    if (isAddModalOpen) {
      const nextCode = generateNextCode(formCategory, inventory);
      setFormCode(nextCode);
    }
  }, [formCategory, isAddModalOpen, inventory]);

  const handleQuantityChange = (newQtyRaw: number) => {
    const safeQty = Math.max(0, Math.floor(newQtyRaw) || 0);
    setFormQuantity(safeQty);
    if (formCategory === 'Herramientas') {
      setFormUnitLives(prev => {
        if (safeQty === prev.length) return prev;
        if (safeQty > prev.length) {
          return [...prev, ...Array.from({ length: safeQty - prev.length }, () => 100)];
        }
        return prev.slice(0, safeQty);
      });
    }
  };

  const handleContextMenu = (e: React.MouseEvent, itemId?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedItemId(itemId || null);
    setSelectedLoanId(null);
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  const handleLoanContextMenu = (e: React.MouseEvent, loanId?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedLoanId(loanId || null);
    setSelectedItemId(null);
    setContextMenu(null);
    
    if (loanId) {
      setLoanContextMenu({ x: e.clientX, y: e.clientY });
    } else {
      setLoanContextMenu(null);
    }
  };

  const handleAddItemImpl = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const initialUnitLives =
        formCategory === 'Herramientas'
          ? Array.from({ length: Math.max(0, formQuantity) }, () => 100)
          : undefined;

      const newId = `INV-${Math.floor(Math.random() * 100000)}`;
      const newItem = new InventoryItem(
        newId,
        formCategory,
        formCode,
        formDesc,
        formQuantity,
        formUnit,
        formCategory === 'Máquinas' ? formMachineStatus : 'OK',
        formMinStock,
        100,
        initialUnitLives
      );
      await createInventoryItem(newItem, userName);

      const extraInfo = formCategory === 'Máquinas'
        ? `Estado: ${formMachineStatus}`
        : formCategory === 'Herramientas'
        ? `Cantidad: ${formQuantity} ${formUnit} | Vida útil: 100% c/u`
        : `Cantidad: ${formQuantity} ${formUnit}`;

      await logSystemEvent(
        'INVENTARIO',
        'NUEVO REGISTRO',
        userName,
        `Se registró en ${formCategory}: ${formCode} - ${formDesc} (${extraInfo})`
      );

      setIsAddModalOpen(false);
      resetForm();
      await loadData();
      showToast('Registro creado exitosamente.', 'success');
    } catch (error: any) { showToast(`Error al registrar: ${error.message}`, 'error'); }
  };

  const handleOpenEdit = () => {
    if (!selectedItem) return;
    setFormCategory(selectedItem.category);
    setFormCode(selectedItem.code);
    setFormDesc(selectedItem.description);
    setFormQuantity(selectedItem.quantity);
    setFormUnit(selectedItem.unit);
    setFormMinStock(selectedItem.minStock);
    setFormUnitLives(
      selectedItem.category === 'Herramientas'
        ? [...selectedItem.unitLives]
        : [100]
    );
    if (selectedItem.category === 'Máquinas') {
      setFormMachineStatus(selectedItem.status as 'OPERATIVA' | 'PARADA');
    }
    setIsEditModalOpen(true);
  };

  const handleUpdateItemImpl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    try {
      const cleanedUnitLives =
        formCategory === 'Herramientas'
          ? formUnitLives
              .slice(0, formQuantity)
              .map(v => Math.max(1, Math.min(100, Math.round(Number(v) || 1))))
          : undefined;

      const updatedItem = new InventoryItem(
        selectedItem.id,
        formCategory,
        formCode,
        formDesc,
        formQuantity,
        formUnit,
        formCategory === 'Máquinas' ? formMachineStatus : 'OK',
        formMinStock,
        cleanedUnitLives && cleanedUnitLives.length > 0 ? Math.max(...cleanedUnitLives) : 100,
        cleanedUnitLives
      );
      await updateInventoryItem(updatedItem, userName, loanedCountByCode(selectedItem.code));

      const extraInfo = formCategory === 'Máquinas'
        ? `Estado: ${formMachineStatus}`
        : formCategory === 'Herramientas'
        ? `Stock: ${updatedItem.quantity} ${formUnit} | Vidas: [${updatedItem.unitLives.map(v => `${v}%`).join(', ')}]`
        : `Stock: ${formQuantity} ${formUnit}`;

      await logSystemEvent(
        'INVENTARIO',
        'EDITAR REGISTRO',
        userName,
        `Se actualizó ${formCategory}: ${formCode} - ${formDesc} (${extraInfo})`
      );

      setIsEditModalOpen(false);
      resetForm();
      await loadData();
      showToast('Registro actualizado exitosamente.', 'success');
    } catch (error: any) { showToast(`Error al actualizar: ${error.message}`, 'error'); }
  };

  const handleConfirmDeleteImpl = async () => {
    if (!selectedItem) return;
    try {
      const deletedCode = selectedItem.code;
      const deletedDesc = selectedItem.description;
      const deletedCategory = selectedItem.category;

      await deleteInventoryItem(selectedItem.id);
      await logSystemEvent(
        'INVENTARIO',
        'ELIMINAR REGISTRO',
        userName,
        `Se eliminó de ${deletedCategory}: ${deletedCode} - ${deletedDesc}`
      );

      setIsDeleteModalOpen(false);
      setSelectedItemId(null);
      await loadData();
      showToast('Registro eliminado.', 'success');
    } catch (error: any) { showToast(`Error al eliminar: ${error.message}`, 'error'); }
  };

  const resetForm = () => {
    setFormCategory('Herramientas');
    setFormDesc(''); setFormQuantity(1); setFormUnit('pza'); setFormMinStock(1);
    setFormUnitLives([100]);
    setFormMachineStatus('OPERATIVA');
  };

  const handleOpenLoan = () => openLoanFor(selectedItem);

  const openLoanFor = (item: InventoryItem | undefined) => {
    if (!item) { showToast('Selecciona una herramienta.', 'error'); return; }
    if (item.category !== 'Herramientas') { showToast('Solo las herramientas se pueden prestar.', 'error'); return; }
    if (item.quantity <= 0 || item.unitLives.length === 0) {
      showToast('No hay unidades disponibles en stock.', 'error');
      return;
    }
    setSelectedUnitIndex(0);
    setLoanNotes('');
    setIsLoanModalOpen(true);
  };

  const handleConfirmLoanImpl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    try {
      // Transacción: saca la unidad del stock fresco y crea el préstamo a la vez
      const { loanedLife } = await checkoutTool({
        itemId: selectedItem.id,
        preferredLife: selectedItem.unitLives[selectedUnitIndex] ?? selectedItem.unitLives[0],
        loanId: `loan-${Date.now()}`,
        operator: loanOperator,
        notes: loanNotes,
        loanedUnitsHint: loanedCountByCode(selectedItem.code)
      });

      await logSystemEvent(
        'HERRAMIENTAS',
        'CHECK-OUT',
        loanOperator || userName,
        `${selectedItem.code} - ${selectedItem.description.toLowerCase()} | Vida entregada: ${loanedLife}%${loanNotes ? ` | Notas: ${loanNotes}` : ''}`
      );

      setIsLoanModalOpen(false);
      await loadData();
      showToast(`Préstamo registrado (Unidad con ${loanedLife}% de vida).`, 'success');
    } catch (error: any) { showToast(`Error: ${error.message}`, 'error'); }
  };

  const handleOpenConsume = () => openConsumeFor(selectedItem);

  const openConsumeFor = (item: InventoryItem | undefined) => {
    if (!item) { showToast('Selecciona un material.', 'error'); return; }
    if (item.category !== 'Materiales') { showToast('Solo los materiales se pueden consumir.', 'error'); return; }
    if (item.quantity <= 0) { showToast('No hay stock disponible.', 'error'); return; }
    setConsumeQuantity(1); setConsumeProject(''); setIsConsumeModalOpen(true);
  };

  const handleConfirmConsumeImpl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    if (consumeQuantity > selectedItem.quantity) { showToast('La cantidad excede el stock actual.', 'error'); return; }
    try {
      // Transacción: valida contra el stock del servidor (sin negativos ni dobles descuentos)
      await consumeMaterial({
        itemId: selectedItem.id,
        quantity: consumeQuantity,
        operator: consumeOperator || userName,
        workOrder: consumeProject || undefined
      });

      await logSystemEvent(
        'INVENTARIO',
        'CONSUMO MATERIAL',
        userName || consumeOperator,
        `${consumeOperator} consumió ${consumeQuantity} de ${selectedItem.description.toLowerCase()} (${selectedItem.code})${consumeProject ? ` | O.T.: ${consumeProject}` : ''}.`
      );

      setIsConsumeModalOpen(false);
      await loadData();
      showToast('Consumo registrado.', 'success');
    } catch (error: any) { showToast(`Error: ${error.message}`, 'error'); }
  };

  const handleOpenReturn = () => openReturnFor(selectedLoanId);

  const openReturnFor = (loanId: string | null) => {
    if (loans.length === 0) { showToast('No hay préstamos activos.', 'error'); return; }
    setSelectedLoanId(loanId && loans.some(l => l.id === loanId) ? loanId : loans[0].id);
    setReturnStatus('ok');
    setReturnWear(1);
    setReturnComments('');
    setIsReturnModalOpen(true);
  };

  const handleConfirmReturnImpl = async (e: React.FormEvent) => {
    e.preventDefault();
    const loanToReturn = loans.find(l => l.id === selectedLoanId);
    if (!loanToReturn) return;
    try {
      const originalItem = inventory.find(item => item.code.toLowerCase() === loanToReturn.code.toLowerCase());
      const clampedWear = Math.max(0, Math.min(100, Number(returnWear) || 0));
      let wearLogText = '';
      let wasDiscarded = false;

      // Transacción: borra el préstamo y regresa la unidad al stock a la vez.
      // Si el préstamo ya se devolvió (doble clic u otro equipo), no se duplica.
      const result = await checkinTool({
        loanId: loanToReturn.id,
        itemIdHint: originalItem?.id,
        isBroken: returnStatus === 'rota',
        wearPercent: clampedWear,
        operator: loanToReturn.operator || userName,
        loanedUnitsHint: loanedCountByCode(loanToReturn.code)
      });

      if (result.found) {
        wasDiscarded = result.discarded;

        if (result.discarded) {
          wearLogText =
            returnStatus === 'rota'
              ? ' | Unidad rota (0% vida): dada de baja del stock'
              : ` | Desgaste: -${clampedWear}% (0% vida): unidad dada de baja del stock`;
        } else {
          wearLogText = ` | Desgaste: -${clampedWear}% (Reingresa con ${result.remainingLife}% de vida)`;
        }
      }


      await logSystemEvent(
        'HERRAMIENTAS',
        'CHECK-IN',
        loanToReturn.operator || userName,
        `${loanToReturn.code} - ${loanToReturn.toolName.toLowerCase()} | Estado: ${returnStatus}${wearLogText}${returnComments ? ` | Notas: ${returnComments}` : ''}`
      );

      setIsReturnModalOpen(false);
      setSelectedLoanId(null);
      await loadData();
      showToast(
        wasDiscarded
          ? 'Devolución registrada: la unidad llegó a 0% y se descontó del stock.'
          : 'Devolución completada y stock actualizado.',
        'success'
      );
    } catch (error: any) { showToast(`Error: ${error.message}`, 'error'); }
  };

  // Bloqueo de doble envío: un doble toque no puede registrar dos veces
  // Ctrl + K → prestar, consumir, devolver o registrar. Solo abre el modal de
  // siempre; el guardado (stock, vida útil y bitácora) sigue siendo el mismo.
  useCommandIntent(
    'INVENTARIO',
    intent => {
      setContextMenu(null);
      setLoanContextMenu(null);
      if (intent.action === 'addItem') {
        resetForm();
        setIsAddModalOpen(true);
        return;
      }
      if (intent.action === 'return') {
        if (!loans.some(l => l.id === intent.loanId)) {
          showToast('Ese préstamo ya no está activo.', 'error');
          return;
        }
        openReturnFor(intent.loanId);
        return;
      }
      const item = inventory.find(i => i.id === intent.itemId);
      if (!item) {
        showToast('No se encontró ese artículo en el inventario.', 'error');
        return;
      }
      setSelectedItemId(item.id);
      setFilterCategory('Todos');
      setSearchTerm(item.code);
      if (intent.action === 'loan') openLoanFor(item);
      else openConsumeFor(item);
    },
    !isLoading
  );

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    return runLocked(() => handleAddItemImpl(e));
  };
  const handleUpdateItem = (e: React.FormEvent) => {
    e.preventDefault();
    return runLocked(() => handleUpdateItemImpl(e));
  };
  const handleConfirmDelete = () => runLocked(() => handleConfirmDeleteImpl());
  const handleConfirmLoan = (e: React.FormEvent) => {
    e.preventDefault();
    return runLocked(() => handleConfirmLoanImpl(e));
  };
  const handleConfirmConsume = (e: React.FormEvent) => {
    e.preventDefault();
    return runLocked(() => handleConfirmConsumeImpl(e));
  };
  const handleConfirmReturn = (e: React.FormEvent) => {
    e.preventDefault();
    return runLocked(() => handleConfirmReturnImpl(e));
  };

  const filteredInventory = inventory
    .filter(item => {
      const matchesSearch = item.description.toLowerCase().includes(searchTerm.toLowerCase()) || item.code.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesCategory = filterCategory === 'Todos' || item.category === filterCategory;
      return matchesSearch && matchesCategory;
    })
    .sort((a, b) => {
      if (a.category < b.category) return -1;
      if (a.category > b.category) return 1;
      return a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' });
    });

  return (
    <div ref={containerRef} className="flex flex-col gap-3 relative select-none lg:h-[calc(100vh-150px)] lg:max-h-[calc(100vh-150px)] lg:overflow-hidden pb-1">
      
      {/* NOTIFICACIÓN TOAST */}
      <ToastBanner toast={toast} />

      {/* BARRA SUPERIOR DE CONTROLES */}
      <FloatingBarSlot open={controlsOpen} reserveOpen className="shrink-0 max-lg:sticky max-lg:top-2 max-lg:z-[25]">
      <div className={`rounded-2xl border border-line bg-white p-4 shadow-sm flex-wrap gap-3 flex flex-wrap justify-between items-center gap-4 max-lg:shadow-md max-sm:gap-0 max-sm:p-3 transition-[margin,border-radius,padding] duration-500 ease-out-expo motion-reduce:transition-none ${controlsOpen ? '' : 'max-sm:mx-5 max-sm:rounded-[26px] max-sm:py-1.5'}`}>
        <button
          type="button"
          onClick={() => setControlsOpen(open => !open)}
          aria-expanded={controlsOpen}
          className="flex min-h-10 w-full items-center gap-2 text-left text-sm sm:hidden"
        >
          <span className="shrink-0 font-extrabold text-muted">Buscar y acciones</span>
          <span className="min-w-0 flex-1 truncate font-extrabold text-ink">
            {selectedItem ? `· ${selectedItem.code}` : searchTerm ? `· “${searchTerm}”` : ''}
          </span>
          <ChevronDown className={`size-5 shrink-0 text-muted transition-transform ${controlsOpen ? 'rotate-180' : ''}`} strokeWidth={2} aria-hidden="true" />
        </button>
        <MobileCollapse open={controlsOpen} className="flex flex-col gap-4 pt-3">
        <div className="flex w-full flex-1 flex-wrap items-center gap-3 sm:w-auto sm:min-w-[300px]">
          <div className="flex items-center gap-2 flex-1 max-w-md">
            <label className="text-xs font-bold text-slate-700 uppercase">Buscar:</label>
            <input type="text" placeholder="Código o descripción" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="flex-1 border border-gray-300 rounded-md min-h-11 px-3 py-2 focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition text-sm bg-white" />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-slate-700 uppercase">Categoría:</label>
            <Select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className="border border-gray-300 rounded-md min-h-11 px-3 py-2 focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 focus:outline-none transition text-sm font-semibold text-slate-700 bg-white">
              <option value="Todos">Todos</option>
              <option value="Herramientas">Herramientas</option>
              <option value="Materiales">Materiales</option>
              <option value="Máquinas">Máquinas</option>
            </Select>
          </div>
        </div>

        <div className="ui-stagger-x grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <button onClick={handleOpenEdit} disabled={!selectedItem} className={`min-h-11 px-3.5 py-1.5 rounded-lg text-sm font-bold transition justify-center inline-flex items-center ${selectedItem ? 'bg-white border border-line text-ink hover:bg-soft cursor-pointer' : 'bg-soft text-muted/60 cursor-not-allowed'}`}>
            Editar
          </button>
          <button onClick={() => setIsDeleteModalOpen(true)} disabled={!selectedItem} className={`min-h-11 px-3.5 py-1.5 rounded-lg text-sm font-bold transition justify-center inline-flex items-center ${selectedItem ? 'bg-red-600 hover:bg-red-700 text-white cursor-pointer' : 'bg-soft text-muted/60 cursor-not-allowed'}`}>
            Eliminar
          </button>

          <div className="mx-1 hidden h-7 w-px bg-line sm:block" aria-hidden="true"></div>
          
          <button 
            onClick={handleOpenLoan} 
            disabled={selectedItem?.category !== 'Herramientas'} 
            className={`min-h-11 px-3.5 py-1.5 rounded-lg text-sm font-bold transition justify-center inline-flex items-center ${selectedItem?.category === 'Herramientas' ? 'bg-orange-600 hover:bg-orange-700 text-white cursor-pointer' : 'bg-soft text-muted/60 cursor-not-allowed'}`}
          >
            Prestar
          </button>
          
          <button 
            onClick={handleOpenConsume} 
            disabled={selectedItem?.category !== 'Materiales'} 
            className={`min-h-11 px-3.5 py-1.5 rounded-lg text-sm font-bold transition justify-center inline-flex items-center ${selectedItem?.category === 'Materiales' ? 'bg-orange-600 hover:bg-orange-700 text-white cursor-pointer' : 'bg-soft text-muted/60 cursor-not-allowed'}`}
          >
            Consumir
          </button>
        </div>
        </MobileCollapse>
      </div>
      </FloatingBarSlot>

      {/* TABLA PRINCIPAL DE INVENTARIO */}
      <div className={`rounded-2xl border border-line bg-white shadow-sm min-h-0 flex flex-col overflow-hidden ${inventoryCollapsed ? 'max-lg:flex-none lg:flex-[3]' : 'flex-[3]'}`}>
        <div className="p-2.5 border-b border-gray-200 bg-slate-50 flex justify-between items-center shrink-0 min-h-[42px]">
          <button
            type="button"
            onClick={() => setInventoryCollapsed(c => !c)}
            aria-expanded={!inventoryCollapsed}
            className="flex items-center gap-3 w-full text-left max-lg:min-h-9 lg:pointer-events-none"
            tabIndex={-1}
          >
            <ChevronDown className={`size-4 shrink-0 text-muted transition-transform lg:hidden ${inventoryCollapsed ? '-rotate-90' : ''}`} strokeWidth={2.4} aria-hidden="true" />
            <h2 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider whitespace-nowrap">
              Vista General de Inventario
            </h2>
            <span className="text-xs font-bold text-muted lg:hidden">({filteredInventory.length})</span>
            {alertCount > 0 && (
              <span className="bg-red-600 text-white text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap">
                {alertCount} {alertCount === 1 ? 'alerta' : 'alertas'}
              </span>
            )}
          </button>
          {isLoading && <LoadingLabel text="Cargando inventario" />}
          {isLoading && inventory.length > 0 && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted font-bold whitespace-nowrap">
              <RefreshCw className="size-3.5 animate-spin" strokeWidth={2.2} aria-hidden="true" />
              Actualizando
            </span>
          )}
        </div>
        
        <div className={`flex-1 overflow-auto min-h-0 ${inventoryCollapsed ? 'max-lg:hidden' : ''}`} onContextMenu={(e) => handleContextMenu(e)}>
          <table className="ui-rtable w-full text-left border-collapse sm:min-w-[760px] sm:table-fixed">
            <thead className="bg-slate-100 sticky top-0 z-10 border-b border-gray-200">
              {/* Mismo borde izquierdo de 4px que las filas: alinea los títulos con las columnas */}
              <tr className="border-l-4 border-l-slate-100">
                <th className="p-2.5 text-xs font-extrabold text-slate-600 uppercase w-[13%]">Código / Ref</th>
                <th className="p-2.5 text-xs font-extrabold text-slate-600 uppercase w-[30%]">Descripción</th>
                <th className="p-2.5 text-xs font-extrabold text-slate-600 uppercase w-[13%]">Categoría</th>
                <th className="p-2.5 text-xs font-extrabold text-slate-600 uppercase w-[14%]">Cantidad / Estado</th>
                <th className="p-2.5 text-xs font-extrabold text-slate-600 uppercase w-[30%]">Detalle Extra / Vida Útil</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && inventory.length === 0 ? (
                <SkeletonRows rows={6} cols={5} />
              ) : loadError && inventory.length === 0 ? (
                <tr><td colSpan={5}>
                  <EmptyState
                    icon={TriangleAlert}
                    tone="error"
                    compact
                    title="No se pudo cargar el inventario"
                    description={loadError}
                    actions={[{ label: 'Reintentar', icon: RefreshCw, onClick: loadData }]}
                  />
                </td></tr>
              ) : filteredInventory.length === 0 ? (
                <tr><td colSpan={5}>
                  {inventory.length === 0 ? (
                    <EmptyState
                      icon={PackagePlus}
                      compact
                      title="El inventario está vacío"
                      description="Registra herramientas, materiales y máquinas para controlar existencias y préstamos."
                      actions={[{ label: 'Registrar artículo', icon: PackagePlus, onClick: () => { resetForm(); setIsAddModalOpen(true); } }]}
                    />
                  ) : (
                    <EmptyState
                      icon={PackageSearch}
                      compact
                      title="Sin coincidencias"
                      description={searchTerm ? <>No hay artículos que coincidan con “{searchTerm}”{filterCategory !== 'Todos' ? ` en ${filterCategory}` : ''}.</> : `No hay artículos en ${filterCategory}.`}
                      actions={[{ label: 'Limpiar filtros', variant: 'ghost', onClick: () => { setSearchTerm(''); setFilterCategory('Todos'); } }]}
                    />
                  )}
                </td></tr>
              ) : (
                filteredInventory.map((item, index) => {
                  const units = item.unitLives ?? [];
                  const isLowStock = isLowStockItem(item);
                  const isLowLife = item.category === 'Herramientas' && units.some(v => v <= 20);
                  const isMachineStopped = item.category === 'Máquinas' && item.status === 'PARADA';
                  const hasAlert = isLowStock || isLowLife || isMachineStopped;

                  let rowClass = "ui-reveal border-b cursor-pointer transition-colors ";
                  if (selectedItemId === item.id) rowClass += "bg-orange-50 border-orange-200 sm:[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-orange-500)] max-sm:border-l-4 max-sm:border-l-orange-500";
                  else if (hasAlert) rowClass += "bg-red-50/70 hover:bg-red-50 border-red-100 sm:[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-red-600)] max-sm:border-l-4 max-sm:border-l-red-600";
                  else rowClass += "hover:bg-slate-50 border-gray-100";

                  return (
                    <tr 
                      key={item.id} 
                      style={revealDelay(index)}
                      onClick={() => { 
                        setSelectedItemId(item.id); 
                        setSelectedLoanId(null);
                        setContextMenu(null); 
                      }}
                      onContextMenu={(e) => handleContextMenu(e, item.id)}
                      className={rowClass}
                    >
                      <td data-label="Código" className="p-2.5 text-xs font-bold text-slate-900 truncate" title={item.code}>{item.code}</td>
                      <td data-label="Descripción" data-wide className="p-2.5 text-xs text-slate-700 uppercase font-medium truncate" title={item.description}>{item.description}</td>
                      <td data-label="Categoría" className="p-2.5 text-xs text-slate-600 truncate">{item.category}</td>
                      <td data-label="Cantidad / estado" className={`p-2.5 text-xs font-bold truncate ${hasAlert ? 'text-red-700' : 'text-slate-800'}`}>{item.displayQuantity}</td>
                      <td data-label="Detalle / vida útil" data-wide className="p-2.5 text-xs text-slate-500">
                        <div className="flex items-center gap-2 flex-wrap">
                          {item.category !== 'Máquinas' && (
                            <span className="text-xs font-medium text-slate-500">Mín: {item.minStock}</span>
                          )}

                          {item.category === 'Herramientas' && (() => {
                            if (units.length === 0) {
                              return <span className="text-xs font-extrabold text-red-600">Sin stock (0%)</span>;
                            }
                            const avgLife = Math.round(
                              units.reduce((acc, val) => acc + val, 0) / units.length
                            );
                            const avgBarColor =
                              avgLife > 50 ? 'bg-emerald-600' : avgLife > 20 ? 'bg-amber-500' : 'bg-red-600';

                            return (
                              <div
                                className="flex items-center gap-1.5"
                                title={`Promedio de ${units.length} ${units.length === 1 ? 'unidad' : 'unidades'}: ${avgLife}%`}
                              >
                                <div className="w-16 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                                  <GrowBar percent={avgLife} className={avgBarColor} />
                                </div>
                                <span
                                  className={`text-xs font-extrabold ${
                                    avgLife <= 20 ? 'text-red-600' : 'text-slate-700'
                                  }`}
                                >
                                  {avgLife}%
                                </span>
                              </div>
                            );
                          })()}

                          {hasAlert && (
                            <span className="inline-flex items-center text-xs font-extrabold text-red-700 bg-red-100 px-2 py-0.5 rounded border border-red-200 uppercase">
                              {isMachineStopped
                                ? 'MÁQUINA PARADA'
                                : isLowLife
                                ? 'VIDA CRÍTICA'
                                : 'BAJO STOCK'}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MENÚ CONTEXTUAL INVENTARIO */}
      {contextMenu && (
        <ContextMenu key={`${contextMenu.x}-${contextMenu.y}`} x={contextMenu.x} y={contextMenu.y} className="z-50" onClick={(e) => e.stopPropagation()}>
          <button className="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 transition cursor-pointer" onClick={() => { setContextMenu(null); resetForm(); setIsAddModalOpen(true); }}>Nuevo Registro</button>
          
          {selectedItem && (
            <>
              <button className="w-full text-left px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 transition cursor-pointer" onClick={() => { setContextMenu(null); handleOpenEdit(); }}>Editar Artículo</button>
              <div className="h-px bg-gray-100 my-1 mx-2"></div>
              
              {selectedItem.category === 'Herramientas' && (
                <button className="w-full text-left px-4 py-2 text-sm text-slate-800 font-semibold hover:bg-slate-100 transition cursor-pointer" onClick={() => { setContextMenu(null); handleOpenLoan(); }}>Prestar Herramienta</button>
              )}
              
              {selectedItem.category === 'Materiales' && (
                <button className="w-full text-left px-4 py-2 text-sm text-orange-700 font-semibold hover:bg-orange-50 transition cursor-pointer" onClick={() => { setContextMenu(null); handleOpenConsume(); }}>Consumir Material</button>
              )}
              
              <div className="h-px bg-gray-100 my-1 mx-2"></div>
              <button className="min-h-11 w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 font-bold transition cursor-pointer" onClick={() => { setContextMenu(null); setIsDeleteModalOpen(true); }}>Eliminar Registro</button>
            </>
          )}
        </ContextMenu>
      )}

      {/* MENÚ CONTEXTUAL PRÉSTAMOS */}
      {loanContextMenu && selectedLoanId && (
        <div className="fixed bg-white border border-gray-200 shadow-xl rounded-md py-1 z-50 w-56 animate-fadeIn" style={{ top: loanContextMenu.y, left: loanContextMenu.x }} onClick={(e) => e.stopPropagation()}>
          <button 
            className="min-h-11 w-full text-left px-4 py-2 text-sm text-emerald-700 hover:bg-emerald-50 font-bold transition cursor-pointer" 
            onClick={() => { 
              setLoanContextMenu(null); 
              handleOpenReturn(); 
            }}
          >
            Devolver Herramienta
          </button>
        </div>
      )}

      {/* SECCIÓN PRÉSTAMOS ACTIVOS */}
      <div className={`rounded-2xl border border-line bg-white shadow-sm min-h-0 flex flex-col overflow-hidden ${loansCollapsed ? 'max-lg:flex-none lg:flex-[2]' : 'flex-[2]'}`}>
        <div className="p-2.5 border-b border-gray-200 bg-slate-50 flex justify-between items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLoansCollapsed(c => !c)}
            aria-expanded={!loansCollapsed}
            className="flex min-w-0 items-center gap-2 text-left max-lg:min-h-9 lg:pointer-events-none"
            tabIndex={-1}
          >
            <ChevronDown className={`size-4 shrink-0 text-muted transition-transform lg:hidden ${loansCollapsed ? '-rotate-90' : ''}`} strokeWidth={2.4} aria-hidden="true" />
            <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
              Préstamos Activos <span className="text-slate-500 font-semibold ml-1">(Total: {loans.length} en piso)</span>
            </h3>
          </button>
          <button 
            onClick={handleOpenReturn} 
            disabled={loans.length === 0 || !selectedLoanId}
            className={`min-h-9 shrink-0 px-3.5 py-1 rounded-lg text-xs font-bold transition ${loans.length > 0 && selectedLoanId ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer' : 'bg-soft text-muted/60 cursor-not-allowed'}`}
          >
            Devolver
          </button>
        </div>
        <div className={`flex-1 overflow-auto min-h-0 ${loansCollapsed ? 'max-lg:hidden' : ''}`} onContextMenu={(e) => handleLoanContextMenu(e)}>
          <table className="ui-rtable w-full text-left border-collapse sm:min-w-[640px]">
            {/* z-10 para que nada de la tabla pase por encima al desplazar; la línea inferior va como
                sombra porque los bordes de border-collapse no se quedan pegados con sticky */}
            <thead className="bg-slate-100 sticky top-0 z-10 shadow-[inset_0_-1px_0_var(--color-gray-200)]">
              <tr>
                <th className="p-2 px-4 text-xs font-extrabold text-slate-600 uppercase">Código</th>
                <th className="p-2 px-4 text-xs font-extrabold text-slate-600 uppercase">Descripción</th>
                <th className="p-2 px-4 text-xs font-extrabold text-slate-600 uppercase">Operador</th>
                <th className="p-2 px-4 text-xs font-extrabold text-slate-600 uppercase">Vida al Salir</th>
                <th className="p-2 px-4 text-xs font-extrabold text-slate-600 uppercase text-right">Cantidad</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && inventory.length === 0 ? (
                <SkeletonRows rows={3} cols={5} />
              ) : loans.length === 0 ? (
                <tr><td colSpan={5}>
                  <EmptyState
                    icon={ArrowLeftRight}
                    compact
                    layout="tight"
                    title="No hay herramientas prestadas"
                    description="Todo el herramental está en almacén. Para prestar, selecciona una herramienta en la tabla de arriba y toca Prestar."
                    actions={inventory.some(i => i.category === 'Herramientas' && i.quantity > 0) ? [{
                      label: 'Ver herramientas',
                      variant: 'ghost',
                      onClick: () => { setFilterCategory('Herramientas'); setSearchTerm(''); }
                    }] : []}
                  />
                </td></tr>
              ) : (
                loans.map((loan, index) => {
                  const isLoanSelected = selectedLoanId === loan.id;
                  const outLife = loanLifeMap[loan.id] ?? 100;
                  let loanRowClass = "ui-reveal border-b border-gray-100 cursor-pointer transition-colors ";
                  if (isLoanSelected) loanRowClass += "bg-orange-50 sm:[&>td:first-child]:shadow-[inset_4px_0_0_var(--color-orange-500)] max-sm:border-l-4 max-sm:border-l-orange-500";
                  else loanRowClass += "hover:bg-slate-50";

                  return (
                    <tr 
                      key={loan.id} 
                      style={revealDelay(index)}
                      onClick={() => {
                        setSelectedLoanId(loan.id);
                        setSelectedItemId(null);
                        setLoanContextMenu(null);
                      }}
                      onContextMenu={(e) => handleLoanContextMenu(e, loan.id)}
                      className={loanRowClass}
                    >
                      <td data-label="Código" className="p-2 px-4 text-xs font-bold text-slate-900">{loan.code}</td>
                      <td data-label="Descripción" data-wide className="p-2 px-4 text-xs text-slate-700 uppercase">{loan.toolName}</td>
                      <td data-label="Operador" className="p-2 px-4 text-xs text-slate-800 font-bold">{loan.operator}</td>
                      <td data-label="Vida al salir" className="p-2 px-4 text-xs font-extrabold text-slate-700">{outLife}%</td>
                      <td data-label="Cantidad" className="p-2 px-4 text-xs text-slate-700 font-medium text-right">{loan.quantity}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL: REGISTRO / EDICIÓN */}
      {(isAddModalOpen || isEditModalOpen) && (
        <div className="fixed inset-0 bg-[#1C1714]/45 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn" onClick={() => { setIsAddModalOpen(false); setIsEditModalOpen(false); }}>
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-scaleUp max-h-[92dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <ModalCloseButton />
            <div className="ui-modal-head p-5 border-b border-gray-100"><h3 className="text-lg font-extrabold text-ink">{isEditModalOpen ? 'Editar Artículo' : 'Registrar en Inventario'}</h3></div>
            <form onSubmit={isEditModalOpen ? handleUpdateItem : handleAddItem} className="p-6 flex flex-col gap-4">
              <div className="flex gap-4">
                <div className="flex-1">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Categoría</label>
                  <Select value={formCategory} onChange={e => setFormCategory(e.target.value as ItemCategory)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-medium">
                    <option value="Herramientas">Herramientas</option><option value="Materiales">Materiales</option><option value="Máquinas">Máquinas</option>
                  </Select>
                </div>
                <div className="flex-1">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Código / Ref (Auto)</label>
                  <input type="text" required disabled value={formCode} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-gray-100 text-slate-600 outline-none font-bold cursor-not-allowed" />
                </div>
              </div>
              <div><label className="block text-xs font-bold text-slate-700 mb-1">Descripción</label><input type="text" required value={formDesc} onChange={e => setFormDesc(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500" /></div>
              
              {formCategory === 'Máquinas' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Estado de la Máquina</label>
                  <Select 
                    value={formMachineStatus} 
                    onChange={e => setFormMachineStatus(e.target.value as 'OPERATIVA' | 'PARADA')} 
                    className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-medium"
                  >
                    <option value="OPERATIVA">OPERATIVA</option>
                    <option value="PARADA">PARADA</option>
                  </Select>
                </div>
              ) : (
                <>
                  <div className="flex gap-4">
                    <div className="flex-1">
                      <label className="block text-xs font-bold text-slate-700 mb-1">Cantidad</label>
                      <input
                        type="number"
                        required
                        min="0"
                        value={formQuantity}
                        onChange={e => handleQuantityChange(Number(e.target.value))}
                        className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500"
                      />
                    </div>
                    <div className="flex-1">
                      <label className="block text-xs font-bold text-slate-700 mb-1">Unidad</label>
                      <input type="text" required value={formUnit} onChange={e => setFormUnit(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500" />
                    </div>
                    <div className="flex-1">
                      <label className="block text-xs font-bold text-slate-700 mb-1">Mínimo</label>
                      <input type="number" required min="0" value={formMinStock} onChange={e => setFormMinStock(Number(e.target.value))} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500" />
                    </div>
                  </div>

                  {formCategory === 'Herramientas' && (
                    <div className="bg-slate-50 border border-gray-200 rounded-lg p-3">
                      <span className="block text-xs font-bold text-slate-700 mb-1.5">
                        {isAddModalOpen
                          ? `Vida Útil: Cada una de las ${formQuantity} pieza(s) se inicializará al 100%`
                          : 'Vida Útil Individual por Pieza (1% - 100%):'}
                      </span>

                      {isEditModalOpen && formUnitLives.length > 0 && (
                        <div className="grid grid-cols-2 gap-2 max-h-32 overflow-y-auto pr-1 mt-2">
                          {formUnitLives.map((uLife, idx) => (
                            <div key={idx} className="flex items-center justify-between bg-white border border-gray-200 rounded px-2.5 py-1.5">
                              <span className="text-xs font-bold text-slate-600">Pieza #{idx + 1}:</span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min="1"
                                  max="100"
                                  value={uLife}
                                  onChange={e => {
                                    const val = Math.max(1, Math.min(100, Number(e.target.value) || 1));
                                    setFormUnitLives(prev => prev.map((v, i) => (i === idx ? val : v)));
                                  }}
                                  className="w-16 border border-gray-300 rounded px-1.5 py-0.5 text-xs font-extrabold text-center"
                                />
                                <span className="text-xs font-bold text-slate-500">%</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              <div className="flex justify-end gap-3 mt-4 pt-4 border-t border-gray-100">
                <button type="button" onClick={() => { setIsAddModalOpen(false); setIsEditModalOpen(false); }} className="min-h-11 px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-lg hover:bg-slate-200 transition text-sm cursor-pointer">Cancelar</button>
                <button type="submit" disabled={isSubmitting} className="disabled:opacity-60 disabled:cursor-wait min-h-11 px-5 py-2 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-lg transition shadow-xs text-sm cursor-pointer">{isEditModalOpen ? 'Guardar Cambios' : 'Guardar Registro'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE ELIMINACIÓN */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 bg-[#1C1714]/45 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn" onClick={() => setIsDeleteModalOpen(false)}>
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-7 text-center overflow-hidden animate-scaleUp max-h-[92dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <ModalCloseButton />
            <h3 className="text-lg font-extrabold text-slate-900 mb-2">¿Eliminar Registro?</h3>
            <p className="text-sm text-slate-600 mb-6 font-medium leading-relaxed px-2">
              Estás a punto de eliminar <span className="font-bold text-slate-900 break-all">"{selectedItem?.description}"</span>. Esta acción no se puede deshacer.
            </p>
            
            <div className="flex justify-center gap-3">
              <button type="button" onClick={() => setIsDeleteModalOpen(false)} className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition cursor-pointer text-xs">
                Cancelar
              </button>
              <button type="button" onClick={handleConfirmDelete} disabled={isSubmitting} className="disabled:opacity-60 disabled:cursor-wait flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg shadow transition cursor-pointer text-xs">
                Sí, Eliminar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: PRESTAR */}
      {isLoanModalOpen && selectedItem && (
        <div className="fixed inset-0 bg-[#1C1714]/45 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn" onClick={() => setIsLoanModalOpen(false)}>
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-scaleUp max-h-[92dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <ModalCloseButton />
            <div className="ui-modal-head p-5 border-b border-gray-100"><h3 className="text-lg font-extrabold text-ink">Check-Out de Herramienta</h3></div>
            <form onSubmit={handleConfirmLoan} className="p-6 flex flex-col gap-4">
              <div className="bg-slate-50 border border-gray-200 p-4 rounded-lg">
                <span className="block text-xs font-extrabold text-slate-500 uppercase tracking-wide">Recurso:</span>
                <span className="text-sm font-bold text-slate-900 uppercase">{selectedItem.description} ({selectedItem.code})</span>
                <span className="block text-xs font-semibold text-slate-600 mt-1">
                  Unidades disponibles en stock: {selectedItem.unitLives.length}
                </span>
              </div>

              {selectedItem.unitLives.length > 1 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Seleccionar Unidad a Prestar:</label>
                  <Select
                    value={selectedUnitIndex}
                    onChange={e => setSelectedUnitIndex(Number(e.target.value))}
                    className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-bold"
                  >
                    {selectedItem.unitLives.map((uLife, idx) => (
                      <option key={idx} value={idx}>
                        Unidad #{idx + 1} — Vida útil: {uLife}%
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Operador Responsable</label>
                <Select value={loanOperator} onChange={e => setLoanOperator(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-medium">
                  {operators.map(op => <option key={op} value={op}>{op}</option>)}
                </Select>
              </div>
              <div><label className="block text-xs font-bold text-slate-700 mb-1">Notas / O.T.</label><textarea rows={3} value={loanNotes} onChange={e => setLoanNotes(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500" /></div>
              <div className="flex justify-end gap-3 mt-4 pt-4 border-t border-gray-100">
                <button type="button" onClick={() => setIsLoanModalOpen(false)} className="min-h-11 px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-lg hover:bg-slate-200 transition text-sm cursor-pointer">Cancelar</button>
                <button type="submit" disabled={isSubmitting} className="disabled:opacity-60 disabled:cursor-wait min-h-11 px-5 py-2 bg-orange-600 text-white font-bold rounded-lg hover:bg-orange-700 transition shadow-xs text-sm cursor-pointer">Registrar Préstamo</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CONSUMIR */}
      {isConsumeModalOpen && selectedItem && (
        <div className="fixed inset-0 bg-[#1C1714]/45 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn" onClick={() => setIsConsumeModalOpen(false)}>
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-scaleUp max-h-[92dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <ModalCloseButton />
            <div className="ui-modal-head p-5 border-b border-gray-100"><h3 className="text-lg font-extrabold text-ink">Consumir Material</h3></div>
            <form onSubmit={handleConfirmConsume} className="p-6 flex flex-col gap-4">
              <div className="bg-slate-50 border border-gray-200 p-4 rounded-lg">
                <span className="block text-xs font-extrabold text-slate-500 uppercase tracking-wide">Material:</span>
                <span className="text-sm font-bold text-slate-900 uppercase">{selectedItem.description} ({selectedItem.code})</span>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Operador:</label>
                <Select value={consumeOperator} onChange={e => setConsumeOperator(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-medium">
                  {operators.map(op => <option key={op} value={op}>{op}</option>)}
                </Select>
              </div>
              <div><label className="block text-xs font-bold text-slate-700 mb-1">Cantidad a descontar:</label><input type="number" min="1" max={selectedItem.quantity} required value={consumeQuantity} onChange={e => setConsumeQuantity(Number(e.target.value))} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-bold" /></div>
              <div><label className="block text-xs font-bold text-slate-700 mb-1">Proyecto / O.T.:</label><input type="text" value={consumeProject} onChange={e => setConsumeProject(e.target.value)} className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500" /></div>
              <div className="flex justify-end gap-3 mt-4 pt-4 border-t border-gray-100">
                <button type="button" onClick={() => setIsConsumeModalOpen(false)} className="min-h-11 px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-lg hover:bg-slate-200 transition text-sm cursor-pointer">Cancelar</button>
                <button type="submit" disabled={isSubmitting} className="disabled:opacity-60 disabled:cursor-wait min-h-11 px-5 py-2 bg-orange-600 text-white font-bold rounded-lg hover:bg-orange-700 transition shadow-xs text-sm cursor-pointer">Registrar Consumo</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DEVOLVER */}
      {isReturnModalOpen && selectedLoan && (() => {
        const currentUnitLife = loanLifeMap[selectedLoan.id] ?? 100;
        const clampedWear = Math.max(0, Math.min(100, Number(returnWear) || 0));
        const projectedLife = returnStatus === 'rota' ? 0 : Math.max(0, currentUnitLife - clampedWear);

        return (
          <div className="fixed inset-0 bg-[#1C1714]/45 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn" onClick={() => setIsReturnModalOpen(false)}>
            <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-scaleUp max-h-[92dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <ModalCloseButton />
              <div className="ui-modal-head p-5 border-b border-gray-100">
                <h3 className="text-lg font-extrabold text-ink">Check-In de Herramienta</h3>
              </div>
              <form onSubmit={handleConfirmReturn} className="p-6 flex flex-col gap-4">
                <div className="bg-slate-50 border border-gray-200 p-4 rounded-lg">
                  <span className="block text-xs font-extrabold text-slate-500 uppercase tracking-wide">Préstamo seleccionado:</span>
                  <span className="text-sm font-bold text-slate-900 uppercase">{selectedLoan.operator} - {selectedLoan.toolName} ({selectedLoan.code})</span>
                  <span className="block text-xs font-bold text-slate-700 mt-1">
                    Vida útil de esta unidad: {currentUnitLife}% →{' '}
                    {projectedLife <= 0 ? (
                      <strong className="text-red-600">0% (Se dará de baja del stock)</strong>
                    ) : (
                      <strong className={projectedLife <= 20 ? 'text-amber-700' : 'text-emerald-700'}>
                        Reingresa con {projectedLife}%
                      </strong>
                    )}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Estado</label>
                  <Select
                    value={returnStatus}
                    onChange={e => setReturnStatus(e.target.value as 'ok' | 'rota')}
                    className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 font-medium"
                  >
                    <option value="ok">ok (Reintegrar a Stock si vida &gt; 0%)</option>
                    <option value="rota">rota (Dar de baja esta unidad)</option>
                  </Select>
                </div>

                {returnStatus === 'ok' && (
                  <div className="bg-slate-50 border border-gray-200 rounded-lg p-3.5 space-y-2.5">
                    <div className="flex justify-between items-center">
                      <label className="text-xs font-bold text-slate-700">Desgaste en este uso (%):</label>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-extrabold text-red-600">-</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={returnWear}
                          onChange={e => setReturnWear(Math.max(0, Math.min(100, Number(e.target.value))))}
                          className="w-20 border border-gray-300 rounded-lg p-1.5 text-sm text-center font-extrabold bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500"
                        />
                        <span className="text-xs font-bold text-slate-500">%</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[
                        { label: '0% (Sin desgaste)', value: 0 },
                        { label: '1% (Normal)', value: 1 },
                        { label: '5%', value: 5 },
                        { label: '10%', value: 10 },
                        { label: '25%', value: 25 }
                      ].map(preset => (
                        <button
                          key={preset.value}
                          type="button"
                          onClick={() => setReturnWear(preset.value)}
                          className={`px-2.5 py-1 rounded text-xs font-bold border transition cursor-pointer ${
                            clampedWear === preset.value
                              ? 'bg-orange-600 text-white border-orange-600'
                              : 'bg-white text-slate-700 border-gray-300 hover:bg-slate-100'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Comentarios:</label>
                  <textarea
                    rows={3}
                    value={returnComments}
                    onChange={e => setReturnComments(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg min-h-11 px-3 py-2.5 text-sm bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500"
                  />
                </div>

                <div className="flex justify-end gap-3 mt-4 pt-4 border-t border-gray-100">
                  <button type="button" onClick={() => setIsReturnModalOpen(false)} className="min-h-11 px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-lg hover:bg-slate-200 transition text-sm cursor-pointer">
                    Cancelar
                  </button>
                  <button type="submit" disabled={isSubmitting} className="disabled:opacity-60 disabled:cursor-wait min-h-11 px-5 py-2 bg-emerald-600 text-white font-bold rounded-lg hover:bg-emerald-700 transition shadow-xs text-sm cursor-pointer">
                    Confirmar Retorno
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* BOTÓN FLOTANTE NUEVO REGISTRO */}
      <button 
        onClick={(e) => { e.stopPropagation(); resetForm(); setIsAddModalOpen(true); }}
        className="fixed bottom-5 right-5 sm:bottom-8 sm:right-8 bg-orange-600 hover:bg-orange-700 text-white w-16 h-16 rounded-full shadow-[0_12px_28px_rgb(238_106_31/0.35)] transition-all duration-200 hover:scale-105 active:scale-95 z-40 cursor-pointer flex items-center justify-center group"
        title="Crear Nuevo Registro"
      >
        <svg className="w-6 h-6 text-white transition-transform duration-200 group-hover:rotate-90" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15"></path>
        </svg>
      </button>

    </div>
  );
};