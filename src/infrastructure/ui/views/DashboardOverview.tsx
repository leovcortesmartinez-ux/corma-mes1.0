import { useState, useEffect, useMemo, useRef } from 'react';
import { CalendarClock, FileDown, OctagonX, PackageCheck, RefreshCw, TriangleAlert, Wrench } from 'lucide-react';
import { db } from '../../../infrastructure/database/firebase';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import { FirestoreLoanRepository } from '../../../adapters/repositories/FirestoreLoanRepository';
import { FirestoreUserRepository } from '../../../adapters/repositories/FirestoreUserRepository';
import type { WorkOrder } from '../../../domain/entities/WorkOrder';
import type { InventoryItem } from '../../../domain/entities/InventoryItem';
import type { ActiveLoan } from '../../../domain/entities/ActiveLoan';
import type { User } from '../../../domain/entities/User';
import type { SystemLogEntry } from '../../services/systemLogger';
import { isBelowMinimum } from '../../services/inventoryOperations';
import {
  METRICS_COLLECTION,
  monthEnd,
  monthKeyOf,
  monthStart,
  overlapMinutes,
  type MonthlyMetrics
} from '../../services/periodMetrics';

import { describeFirestoreError } from '../../services/firestoreErrors';
import { useCommandIntent } from '../commandIntents';
import { CountUp, revealDelay, useMountedFlag } from '../components/Motion';
import { ModalCloseButton } from '../components/ModalCloseButton';

const workOrderRepository = new FirestoreWorkOrderRepository();
const inventoryRepository = new FirestoreInventoryRepository();
const loanRepository = new FirestoreLoanRepository();
const userRepository = new FirestoreUserRepository();

const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const getInventoryLabel = (item: InventoryItem): string => {
  const raw = item as unknown as Record<string, unknown>;
  return String(
    raw.name ?? raw.itemName ?? raw.description ?? raw.title ?? raw.id ?? 'Elemento'
  );
};

// Paleta sobria para estados del Kanban
const KANBAN_STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  Pendiente: { label: 'PENDIENTE', color: '#94a3b8' },
  Asignado: { label: 'ASIGNADO', color: '#475569' },
  Trabajando: { label: 'TRABAJANDO', color: '#ea580c' },
  Inspección: { label: 'INSPECCION', color: '#0f172a' }
};

interface DashboardOverviewProps {
  onNavigateToHistorial?: () => void;
}

interface OperatorMetric {
  id: string;
  name: string;
  avanzados: number;
  terminados: number;
  herramientasOk: number;
  matReg: number;
  rotas: number;
  efficiency: number;
}

interface PdfConfigState {
  fromMonth: number;
  fromYear: number;
  toMonth: number;
  toYear: number;
  includeSummary: boolean;
  includeCharts: boolean;
  includeEfficiencyTable: boolean;
  includeLogs: boolean;
  logKanban: boolean;
  logInventoryTools: boolean;
  logOther: boolean;
}

const escapeHtml = (unsafe: string): string =>
  unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

// Circunferencia de la máscara que dibuja el pastel (r = 47)
const PIE_SWEEP_CIRC = 2 * Math.PI * 47;

const isFinishLog = (l: SystemLogEntry) => l.module === 'KANBAN' && l.action === 'TERMINAR TRABAJO';

/**
 * Orden a la que se refiere un registro "TERMINAR TRABAJO".
 * Los registros nuevos guardan el id; los anteriores solo traen el texto
 * "trabajo: <pieza> (Cliente: ...)", así que se busca el nombre exacto.
 */
const findFinishedOrder = (log: SystemLogEntry, orders: WorkOrder[]): WorkOrder | undefined => {
  if (log.workOrderId) return orders.find(wo => wo.id === log.workOrderId);
  const detail = log.detail.toLowerCase();
  return orders.find(
    wo => wo.status === 'Terminada' && detail.includes(`trabajo: ${wo.partName.toLowerCase()} (`)
  );
};

/** Piezas que entregó un registro de orden terminada. */
const piecesOfFinishLog = (log: SystemLogEntry, orders: WorkOrder[]): number => {
  if (typeof log.quantity === 'number') return log.quantity;
  const order = findFinishedOrder(log, orders);
  return order ? Number(order.quantity || 1) : 1;
};

const sumPieces = (logs: SystemLogEntry[], orders: WorkOrder[]) =>
  logs.filter(isFinishLog).reduce((sum, log) => sum + piecesOfFinishLog(log, orders), 0);

/**
 * Piezas de un mes: si los contadores del mes cubren todas las órdenes cerradas
 * (se guardan en la misma transacción que el cierre) se usan; si no, se suman los registros.
 */
const piecesForMonth = (
  monthlyDoc: MonthlyMetrics | null | undefined,
  monthLogs: SystemLogEntry[],
  orders: WorkOrder[]
): number => {
  const finishCount = monthLogs.filter(isFinishLog).length;
  if (
    monthlyDoc &&
    typeof monthlyDoc.piezasEntregadas === 'number' &&
    (monthlyDoc.ordenesTerminadas ?? 0) >= finishCount
  ) {
    return monthlyDoc.piezasEntregadas;
  }
  return sumPieces(monthLogs, orders);
};

const formatHours = (minutes: number): string => {
  if (minutes <= 0) return '0 h';
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`;
};

/** Suma los contadores de varios meses (para el PDF por rango). */
const mergeMonthly = (list: MonthlyMetrics[]): MonthlyMetrics => {
  const out: MonthlyMetrics = {
    year: 0, month: 0, piezasEntregadas: 0, ordenesTerminadas: 0, prestamos: 0, devoluciones: 0,
    herramientasRotas: 0, parosMaquina: 0, minutosParados: 0, alertasStock: 0,
    consumoPorArticulo: {}, alertasPorArticulo: {}, parosPorMaquina: {}, herramientasConsumidas: {}
  };
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  for (const m of list) {
    out.piezasEntregadas! += num(m.piezasEntregadas);
    out.ordenesTerminadas! += num(m.ordenesTerminadas);
    out.prestamos! += num(m.prestamos);
    out.devoluciones! += num(m.devoluciones);
    out.herramientasRotas! += num(m.herramientasRotas);
    out.parosMaquina! += num(m.parosMaquina);
    out.minutosParados! += num(m.minutosParados);
    out.alertasStock! += num(m.alertasStock);
    for (const [id, c] of Object.entries(m.consumoPorArticulo ?? {})) {
      const prev = out.consumoPorArticulo![id];
      out.consumoPorArticulo![id] = {
        ...c,
        cantidad: num(prev?.cantidad) + num(c.cantidad),
        movimientos: num(prev?.movimientos) + num(c.movimientos)
      };
    }
    for (const [id, c] of Object.entries(m.herramientasConsumidas ?? {})) {
      const prev = out.herramientasConsumidas![id];
      out.herramientasConsumidas![id] = {
        ...c,
        unidades: num(prev?.unidades) + num(c.unidades),
        desgaste: num(prev?.desgaste) + num(c.desgaste)
      };
    }
    for (const [id, c] of Object.entries(m.alertasPorArticulo ?? {})) {
      const prev = out.alertasPorArticulo![id];
      out.alertasPorArticulo![id] = { ...c, alertas: num(prev?.alertas) + num(c.alertas) };
    }
    for (const [id, c] of Object.entries(m.parosPorMaquina ?? {})) {
      const prev = out.parosPorMaquina![id];
      out.parosPorMaquina![id] = {
        ...c,
        paros: num(prev?.paros) + num(c.paros),
        minutos: num(prev?.minutos) + num(c.minutos)
      };
    }
  }
  return out;
};

interface MachineDowntimeRow {
  id: string;
  label: string;
  paros: number;
  minutos: number;
  ongoing: boolean;
}

/**
 * Paros por máquina en un periodo: lo guardado en los contadores del mes más,
 * para las máquinas que siguen paradas hoy, los minutos que van dentro del periodo.
 */
const machineDowntimeFor = (
  monthlyList: MonthlyMetrics[],
  inventory: InventoryItem[],
  from: number,
  to: number,
  months: { year: number; month: number }[]
): MachineDowntimeRow[] => {
  const merged = mergeMonthly(monthlyList);
  const rows = new Map<string, MachineDowntimeRow>();
  for (const [id, c] of Object.entries(merged.parosPorMaquina ?? {})) {
    rows.set(id, {
      id,
      label: `${c.code ?? ''} ${c.description ?? ''}`.trim() || id,
      paros: c.paros ?? 0,
      minutos: c.minutos ?? 0,
      ongoing: false
    });
  }
  const now = Date.now();
  for (const item of inventory) {
    const since = item.stoppedSince;
    if (item.category !== 'Máquinas' || item.status !== 'PARADA' || typeof since !== 'number') continue;
    if (since >= to) continue;
    const extra = months.reduce(
      (sum, m) => sum + overlapMinutes(since, Math.min(now, to), m.year, m.month),
      0
    );
    if (extra <= 0 && since < from) continue;
    const prev = rows.get(item.id);
    rows.set(item.id, {
      id: item.id,
      label: prev?.label ?? `${item.code} ${item.description}`.trim(),
      paros: prev?.paros ?? 0,
      minutos: (prev?.minutos ?? 0) + Math.max(0, extra),
      ongoing: true
    });
  }
  return [...rows.values()].sort((a, b) => b.minutos - a.minutos || b.paros - a.paros);
};

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({ onNavigateToHistorial }) => {
  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth());
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());

  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [loans, setLoans] = useState<ActiveLoan[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [periodLogs, setPeriodLogs] = useState<SystemLogEntry[]>([]);
  // Contadores del mes elegido (metrics_monthly/AAAA-MM); null si ese mes no tiene registro
  const [monthly, setMonthly] = useState<MonthlyMetrics | null>(null);
  const [isBaseLoading, setIsBaseLoading] = useState<boolean>(true);
  const [isPeriodLoading, setIsPeriodLoading] = useState<boolean>(true);
  const isLoading = isBaseLoading || isPeriodLoading;
  // Evita que una respuesta lenta de un mes anterior pise la del mes elegido
  const periodRequestRef = useRef(0);
  // Animaciones de entrada: se repiten solo cuando termina una carga
  const [revealKey, setRevealKey] = useState(0);
  useEffect(() => {
    if (!isLoading) setRevealKey(k => k + 1);
  }, [isLoading]);
  const barsReady = useMountedFlag(revealKey) && !isLoading;
  // Cada carga lleva su propio error para que una no borre el aviso de la otra
  const [baseError, setBaseError] = useState<string | null>(null);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const loadError = baseError ?? periodError;

  const [isPdfModalOpen, setIsPdfModalOpen] = useState<boolean>(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  // Reporte ya generado esperando que el usuario toque "Imprimir / Guardar PDF".
  // Safari (iPhone/Mac) solo deja imprimir si print() se llama directo desde un toque;
  // tras leer Firestore el toque original ya "caducó", y a la 2.ª vez Safari lo bloquea
  // con "Se impidió que este sitio imprima automáticamente".
  const [pdfReadyTitle, setPdfReadyTitle] = useState<string | null>(null);
  const pdfFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [pdfConfig, setPdfConfig] = useState<PdfConfigState>({
    fromMonth: now.getMonth(),
    fromYear: now.getFullYear(),
    toMonth: now.getMonth(),
    toYear: now.getFullYear(),
    includeSummary: true,
    includeCharts: true,
    includeEfficiencyTable: true,
    includeLogs: true,
    logKanban: true,
    logInventoryTools: true,
    logOther: true
  });

  // Tarjeta de consumo: material o herramientas
  const [consumptionTab, setConsumptionTab] = useState<'MATERIAL' | 'HERRAMIENTAS'>('MATERIAL');

  const [hoveredSlice, setHoveredSlice] = useState<{
    label: string;
    count: number;
    percentage: string;
    color: string;
  } | null>(null);

  // Solo periodos que ya ocurrieron: no hay métricas del futuro
  const availableYears = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const years: number[] = [];
    for (let y = currentYear - 2; y <= currentYear; y++) {
      years.push(y);
    }
    return years;
  }, []);

  const isCurrentPeriod =
    selectedMonth === now.getMonth() && selectedYear === now.getFullYear();
  const isFutureMonth = (year: number, month: number) =>
    year * 12 + month > now.getFullYear() * 12 + now.getMonth();

  // Estado general (órdenes, inventario, préstamos, usuarios): se lee una vez,
  // no depende del mes elegido.
  const loadBaseData = async () => {
    setIsBaseLoading(true);
    setBaseError(null);
    try {
      const [ordersData, inventoryData, loansData, usersData] = await Promise.all([
        workOrderRepository.getAll(),
        inventoryRepository.getAll(),
        loanRepository.getAll(),
        userRepository.getAll()
      ]);
      setWorkOrders(ordersData);
      setInventory(inventoryData);
      setLoans(loansData);
      setUsers(usersData);
    } catch (error) {
      console.error('Error al cargar métricas del panel:', error);
      setBaseError(describeFirestoreError(error));
    } finally {
      setIsBaseLoading(false);
    }
  };

  // Datos del periodo: movimientos del mes + contadores del mes (1 lectura)
  const loadPeriodData = async () => {
    const requestId = ++periodRequestRef.current;
    setIsPeriodLoading(true);
    setPeriodError(null);
    try {
      const logsQuery = query(
        collection(db, 'system_logs'),
        where('year', '==', selectedYear),
        where('month', '==', selectedMonth)
      );
      const [logsSnap, monthlySnap] = await Promise.all([
        getDocs(logsQuery),
        getDoc(doc(db, METRICS_COLLECTION, monthKeyOf(selectedYear, selectedMonth)))
      ]);
      if (requestId !== periodRequestRef.current) return;

      const logsData: SystemLogEntry[] = logsSnap.docs
        .map(d => ({
          id: d.id,
          ...(d.data() as Omit<SystemLogEntry, 'id'>)
        }))
        .sort((a, b) => b.timestamp - a.timestamp);

      setPeriodLogs(logsData);
      setMonthly(monthlySnap.exists() ? (monthlySnap.data() as MonthlyMetrics) : null);
    } catch (error) {
      if (requestId !== periodRequestRef.current) return;
      console.error('Error al cargar métricas del periodo:', error);
      setPeriodError(describeFirestoreError(error));
    } finally {
      if (requestId === periodRequestRef.current) setIsPeriodLoading(false);
    }
  };

  const loadDashboardData = () => Promise.all([loadBaseData(), loadPeriodData()]);

  useEffect(() => {
    loadBaseData();
  }, []);

  useEffect(() => {
    loadPeriodData();
  }, [selectedMonth, selectedYear]);

  const handleResetCurrentMonth = () => {
    const today = new Date();
    setSelectedMonth(today.getMonth());
    setSelectedYear(today.getFullYear());
  };

  const handleOpenPdfModal = () => {
    setPdfError(null);
    setPdfConfig(prev => ({
      ...prev,
      fromMonth: selectedMonth,
      fromYear: selectedYear,
      toMonth: selectedMonth,
      toYear: selectedYear
    }));
    setPdfReadyTitle(null);
    setPdfError(null);
    setIsPdfModalOpen(true);
  };

  // El iframe del reporte se conserva hasta el siguiente reporte (en iPhone la
  // impresión es asíncrona y quitarlo antes la cancela) y se limpia al salir del Panel.
  const discardPdfFrame = () => {
    pdfFrameRef.current?.remove();
    pdfFrameRef.current = null;
  };
  useEffect(() => discardPdfFrame, []);

  const printPdfFrame = (title: string) => {
    const frameWindow = pdfFrameRef.current?.contentWindow;
    if (!frameWindow) {
      setPdfReadyTitle(null);
      setPdfError('El reporte ya no está disponible. Vuelve a generarlo.');
      return;
    }
    const previousTitle = document.title;
    document.title = title; // nombre sugerido del archivo PDF
    frameWindow.focus();
    frameWindow.print();
    setTimeout(() => {
      document.title = previousTitle;
    }, 1000);
    setPdfReadyTitle(null);
    setIsPdfModalOpen(false);
  };

  // Cambiar la configuración invalida el reporte ya generado
  useEffect(() => {
    setPdfReadyTitle(null);
  }, [pdfConfig]);

  // Ctrl + K → "Exportar reporte PDF"
  useCommandIntent('DASHBOARD', handleOpenPdfModal);

  const computeOperatorMetrics = (logsSource: SystemLogEntry[]): OperatorMetric[] => {
    const operatorsList = users.filter(u => u.role === 'Operador');

    return operatorsList
      .map(op => {
        const nameLower = op.name.trim().toLowerCase();

        const avanzados = logsSource.filter(
          l =>
            l.module === 'KANBAN' &&
            l.action === 'AVANZAR' &&
            l.operator.trim().toLowerCase() === nameLower
        ).length;

        // Cuenta para quien la cerró y para los operadores asignados a ESA orden
        const terminados = logsSource.filter(l => {
          if (!isFinishLog(l)) return false;
          if (l.operator.trim().toLowerCase() === nameLower) return true;
          const assigned = l.operators ?? findFinishedOrder(l, workOrders)?.assignedOperators ?? [];
          return assigned.some(a => a.trim().toLowerCase() === nameLower);
        }).length;

        const herramientasOk = logsSource.filter(
          l =>
            l.module === 'HERRAMIENTAS' &&
            l.action.includes('CHECK-IN') &&
            l.operator.trim().toLowerCase() === nameLower &&
            l.detail.toLowerCase().includes('estado: ok')
        ).length;

        const rotas = logsSource.filter(
          l =>
            l.module === 'HERRAMIENTAS' &&
            l.action.includes('CHECK-IN') &&
            l.operator.trim().toLowerCase() === nameLower &&
            l.detail.toLowerCase().includes('estado: rota')
        ).length;

        const matReg = logsSource.filter(
          l =>
            l.module === 'INVENTARIO' &&
            l.action === 'CONSUMO MATERIAL' &&
            (l.detail.trim().toLowerCase().startsWith(nameLower) ||
              l.operator.trim().toLowerCase() === nameLower)
        ).length;

        const rawEfficiency =
          avanzados * 1 +
          terminados * 5 +
          herramientasOk * 1 +
          matReg * 1 -
          rotas * 5;

        const efficiency = Math.min(100, Math.max(0, rawEfficiency));

        return {
          id: op.id,
          name: op.name,
          avanzados,
          terminados,
          herramientasOk,
          matReg,
          rotas,
          efficiency
        };
      })
      .sort(
        (a, b) =>
          b.efficiency - a.efficiency ||
          b.terminados - a.terminados ||
          b.avanzados - a.avanzados
      );
  };

  const loanedCountByCode = (code: string) =>
    loans.filter(l => l.code.toLowerCase() === code.toLowerCase()).length;

  // Alerta real: en herramientas, las unidades prestadas cuentan como stock
  const liveLowStock = useMemo(
    () =>
      inventory.filter(item =>
        isBelowMinimum({
          category: item.category,
          quantity: item.quantity,
          minStock: item.minStock,
          loanedUnits: loanedCountByCode(item.code)
        })
      ),
    [inventory, loans]
  );

  const liveStoppedMachines = useMemo(
    () => inventory.filter(item => item.category === 'Máquinas' && item.status === 'PARADA'),
    [inventory]
  );

  const kpis = useMemo(() => {
    const piecesDelivered = piecesForMonth(monthly, periodLogs, workOrders);

    return {
      piecesDelivered,
      loanedTools: loans.reduce((sum, loan) => sum + Number(loan.quantity || 1), 0),
      stoppedMachines: liveStoppedMachines.length,
      lowStockAlerts: liveLowStock.length,
      prestamos: monthly?.prestamos ?? 0,
      devoluciones: monthly?.devoluciones ?? 0,
      rotas: monthly?.herramientasRotas ?? 0,
      paros: monthly?.parosMaquina ?? 0,
      alertasMes: monthly?.alertasStock ?? 0
    };
  }, [periodLogs, workOrders, loans, monthly, liveStoppedMachines, liveLowStock]);

  // Detalle del periodo: paros por máquina, alertas por artículo y consumo por artículo
  const periodDetail = useMemo(() => {
    const from = monthStart(selectedYear, selectedMonth);
    const to = monthEnd(selectedYear, selectedMonth);
    const machines = machineDowntimeFor(
      monthly ? [monthly] : [],
      inventory,
      from,
      to,
      [{ year: selectedYear, month: selectedMonth }]
    );
    const alerts = Object.entries(monthly?.alertasPorArticulo ?? {})
      .map(([id, c]) => ({ id, label: `${c.code ?? ''} ${c.description ?? ''}`.trim(), count: c.alertas ?? 0 }))
      .sort((a, b) => b.count - a.count);
    const consumption = Object.entries(monthly?.consumoPorArticulo ?? {})
      .map(([id, c]) => ({
        id,
        label: `${c.code ?? ''} ${c.description ?? ''}`.trim(),
        cantidad: c.cantidad ?? 0,
        unit: c.unit ?? '',
        movimientos: c.movimientos ?? 0
      }))
      .sort((a, b) => b.cantidad - a.cantidad);
    const toolConsumption = Object.entries(monthly?.herramientasConsumidas ?? {})
      .map(([id, c]) => ({
        id,
        label: `${c.code ?? ''} ${c.description ?? ''}`.trim(),
        unidades: c.unidades ?? 0,
        desgaste: c.desgaste ?? 0
      }))
      .sort((a, b) => b.unidades - a.unidades || b.desgaste - a.desgaste);
    const downtimeMinutes = machines.reduce((sum, m) => sum + m.minutos, 0);
    return { machines, alerts, consumption, toolConsumption, downtimeMinutes };
  }, [monthly, inventory, selectedMonth, selectedYear]);

  // Piezas entregadas por semana del mes (gráfica para periodos cerrados)
  const weeklyPieces = useMemo(() => {
    const lastDay = new Date(selectedYear, selectedMonth + 1, 0).getDate();
    const weeks = [1, 8, 15, 22, 29]
      .filter(d => d <= lastDay)
      .map(d => ({ label: `${d}–${Math.min(d + 6, lastDay)}`, from: d, value: 0 }));
    periodLogs.filter(isFinishLog).forEach(log => {
      const day = new Date(log.timestamp).getDate();
      const week = [...weeks].reverse().find(w => day >= w.from);
      if (week) week.value += piecesOfFinishLog(log, workOrders);
    });
    const max = Math.max(1, ...weeks.map(w => w.value));
    return { weeks, max };
  }, [periodLogs, workOrders, selectedMonth, selectedYear]);

  const kanbanDistribution = useMemo(() => {
    const activeOrders = workOrders.filter(wo => wo.status !== 'Terminada');
    const total = activeOrders.length;

    const slices = Object.entries(KANBAN_STATUS_CONFIG)
      .map(([statusKey, cfg]) => {
        const count = activeOrders.filter(wo => wo.status === statusKey).length;
        const percentage = total > 0 ? (count / total) * 100 : 0;
        return {
          statusKey,
          label: cfg.label,
          color: cfg.color,
          count,
          percentage
        };
      })
      .filter(s => s.count > 0);

    return { total, slices };
  }, [workOrders]);

  const operatorMetrics: OperatorMetric[] = useMemo(
    () => computeOperatorMetrics(periodLogs),
    [users, periodLogs, workOrders]
  );

  const top5Operators = useMemo(() => operatorMetrics.slice(0, 5), [operatorMetrics]);

  const handleGenerateAndDownloadPdf = async () => {
    const startSerial = pdfConfig.fromYear * 12 + pdfConfig.fromMonth;
    const endSerial = pdfConfig.toYear * 12 + pdfConfig.toMonth;

    if (startSerial > endSerial) {
      setPdfError('El mes/año inicial ("Desde") no puede ser posterior al final ("Hasta").');
      return;
    }

    const hasAnySection =
      pdfConfig.includeSummary ||
      pdfConfig.includeCharts ||
      pdfConfig.includeEfficiencyTable ||
      (pdfConfig.includeLogs &&
        (pdfConfig.logKanban || pdfConfig.logInventoryTools || pdfConfig.logOther));

    if (!hasAnySection) {
      setPdfError('Selecciona al menos una sección para incluir en el reporte.');
      return;
    }

    setPdfError(null);
    setIsGeneratingPdf(true);

    try {
      let rangeLogs: SystemLogEntry[] = [];
      if (
        pdfConfig.fromYear === selectedYear &&
        pdfConfig.fromMonth === selectedMonth &&
        pdfConfig.toYear === selectedYear &&
        pdfConfig.toMonth === selectedMonth
      ) {
        rangeLogs = [...periodLogs];
      } else {
        const rangeQuery = query(
          collection(db, 'system_logs'),
          where('year', '>=', pdfConfig.fromYear),
          where('year', '<=', pdfConfig.toYear)
        );
        const snap = await getDocs(rangeQuery);
        rangeLogs = snap.docs
          .map(d => ({
            id: d.id,
            ...(d.data() as Omit<SystemLogEntry, 'id'>)
          }))
          .filter(item => {
            const serial = Number(item.year) * 12 + Number(item.month);
            return serial >= startSerial && serial <= endSerial;
          })
          .sort((a, b) => b.timestamp - a.timestamp);
      }

      // Contadores de cada mes del rango (1 lectura por mes)
      const rangeMonths: { year: number; month: number }[] = [];
      for (let serial = startSerial; serial <= endSerial; serial++) {
        rangeMonths.push({ year: Math.floor(serial / 12), month: serial % 12 });
      }
      const monthlySnaps = await Promise.all(
        rangeMonths.map(m => getDoc(doc(db, METRICS_COLLECTION, monthKeyOf(m.year, m.month))))
      );
      const rangeMonthly = monthlySnaps
        .filter(snap => snap.exists())
        .map(snap => snap.data() as MonthlyMetrics);
      const logsOfMonth = (m: { year: number; month: number }) =>
        rangeLogs.filter(l => Number(l.year) === m.year && Number(l.month) === m.month);
      const piecesByMonth = rangeMonths.map((m, idx) =>
        piecesForMonth(
          monthlySnaps[idx].exists() ? (monthlySnaps[idx].data() as MonthlyMetrics) : null,
          logsOfMonth(m),
          workOrders
        )
      );
      const pdfPiecesDelivered = piecesByMonth.reduce((sum, n) => sum + n, 0);
      const rangeTotals = mergeMonthly(rangeMonthly);
      const hasRangeData = rangeMonthly.length > 0;

      const rangeFrom = monthStart(pdfConfig.fromYear, pdfConfig.fromMonth);
      const rangeTo = monthEnd(pdfConfig.toYear, pdfConfig.toMonth);
      const today = new Date();
      const currentSerial = today.getFullYear() * 12 + today.getMonth();
      const includesToday = currentSerial >= startSerial && currentSerial <= endSerial;

      const pdfMachines = machineDowntimeFor(rangeMonthly, inventory, rangeFrom, rangeTo, rangeMonths);
      const pdfAlertItems = Object.values(rangeTotals.alertasPorArticulo ?? {})
        .sort((a, b) => (b.alertas ?? 0) - (a.alertas ?? 0));
      const pdfConsumption = Object.values(rangeTotals.consumoPorArticulo ?? {})
        .sort((a, b) => (b.cantidad ?? 0) - (a.cantidad ?? 0));
      const pdfDowntime = pdfMachines.reduce((sum, m) => sum + m.minutos, 0);
      const pdfToolConsumption = Object.values(rangeTotals.herramientasConsumidas ?? {})
        .sort((a, b) => (b.unidades ?? 0) - (a.unidades ?? 0) || (b.desgaste ?? 0) - (a.desgaste ?? 0));
      const noData = '<span class="kpi-unit">sin datos</span>';

      const pdfOperatorMetrics = computeOperatorMetrics(rangeLogs);
      const pdfTop5 = pdfOperatorMetrics.slice(0, 5);

      const filteredLogs = rangeLogs.filter(log => {
        const mod = (log.module || '').toUpperCase();
        if (mod === 'KANBAN') return pdfConfig.logKanban;
        if (mod === 'INVENTARIO' || mod === 'HERRAMIENTAS' || mod === 'CATALOGO') {
          return pdfConfig.logInventoryTools;
        }
        return pdfConfig.logOther;
      });

      const buildPieSvg = () => {
        const { total, slices } = kanbanDistribution;
        const cx = 90;
        const cy = 90;
        const r = 74;

        if (total === 0) {
          return `<svg width="180" height="180" viewBox="0 0 180 180">
            <circle cx="${cx}" cy="${cy}" r="${r}" fill="#e2e8f0"/>
            <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" fill="#64748b" font-weight="700">Sin órdenes</text>
          </svg>`;
        }

        if (slices.length === 1) {
          const s = slices[0];
          return `<svg width="180" height="180" viewBox="0 0 180 180">
            <circle cx="${cx}" cy="${cy}" r="${r}" fill="${s.color}"/>
            <text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="14" fill="#ffffff" font-weight="800">${s.count} (100%)</text>
          </svg>`;
        }

        let angle = -Math.PI / 2;
        const paths = slices
          .map(s => {
            const sliceAngle = (s.count / total) * 2 * Math.PI;
            const start = angle;
            const end = angle + sliceAngle;
            angle = end;

            const x1 = cx + r * Math.cos(start);
            const y1 = cy + r * Math.sin(start);
            const x2 = cx + r * Math.cos(end);
            const y2 = cy + r * Math.sin(end);
            const largeArc = sliceAngle > Math.PI ? 1 : 0;

            const mid = start + sliceAngle / 2;
            const lx = cx + r * 0.56 * Math.cos(mid);
            const ly = cy + r * 0.56 * Math.sin(mid);

            return `
              <path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${s.color}" stroke="#ffffff" stroke-width="1.5"/>
              <text x="${lx.toFixed(2)}" y="${(ly + 4).toFixed(2)}" text-anchor="middle" font-size="11" fill="#ffffff" font-weight="800">${s.count}</text>
            `;
          })
          .join('');

        return `<svg width="180" height="180" viewBox="0 0 180 180">${paths}</svg>`;
      };

      const buildBarSvg = () => {
        if (pdfTop5.length === 0) {
          return `<div style="padding:40px 0;text-align:center;color:#94a3b8;font-size:12px;">Sin operadores registrados</div>`;
        }

        const width = 340;
        const height = 185;
        const padLeft = 28;
        const padBottom = 26;
        const padTop = 18;
        const chartW = width - padLeft - 12;
        const chartH = height - padTop - padBottom;

        const gridLines = [100, 80, 60, 40, 20, 0]
          .map(val => {
            const y = padTop + chartH - (val / 100) * chartH;
            return `
              <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - 8}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${padLeft - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#94a3b8">${val}</text>
            `;
          })
          .join('');

        const slotW = chartW / pdfTop5.length;
        const barW = Math.min(34, slotW * 0.52);

        const bars = pdfTop5
          .map((op, idx) => {
            const centerX = padLeft + slotW * idx + slotW / 2;
            const barH = op.efficiency > 0 ? Math.max(3, (op.efficiency / 100) * chartH) : 2;
            const y = padTop + chartH - barH;
            const safeName = escapeHtml(op.name.length > 11 ? op.name.slice(0, 10) + '…' : op.name);

            return `
              <rect x="${(centerX - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="#0f172a"/>
              <text x="${centerX.toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="800" fill="#1e293b">${op.efficiency}%</text>
              <text x="${centerX.toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#475569">${safeName}</text>
            `;
          })
          .join('');

        return `<svg width="100%" height="${height}" viewBox="0 0 ${width} ${height}">${gridLines}${bars}</svg>`;
      };

      // Barras horizontales de piezas por mes (rangos que no incluyen el mes actual)
      const buildMonthlyPiecesHtml = () => {
        const rows = rangeMonths.map((m, idx) => ({
          label: `${MONTHS[m.month].slice(0, 3)} ${m.year}`,
          value: piecesByMonth[idx]
        }));
        const max = Math.max(1, ...rows.map(r => r.value));
        return rows
          .map(
            r => `<div style="display:flex;align-items:center;gap:8px;margin:4px 0;font-size:10.5px;">
              <span style="width:64px;color:#475569;font-weight:700;">${escapeHtml(r.label)}</span>
              <div style="flex:1;height:10px;background:#f1f5f9;border-radius:99px;overflow:hidden;">
                <div style="width:${(r.value / max) * 100}%;height:100%;background:#059669;"></div>
              </div>
              <strong style="width:34px;text-align:right;">${r.value}</strong>
            </div>`
          )
          .join('');
      };

      const rangeLabel =
        startSerial === endSerial
          ? `${MONTHS[pdfConfig.fromMonth]} ${pdfConfig.fromYear}`
          : `${MONTHS[pdfConfig.fromMonth]} ${pdfConfig.fromYear} – ${MONTHS[pdfConfig.toMonth]} ${pdfConfig.toYear}`;

      const generatedAt = new Date().toLocaleString('es-MX', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });

      const pieLegendHtml =
        kanbanDistribution.slices.length === 0
          ? `<span style="font-size:11px;color:#94a3b8;">Sin órdenes activas</span>`
          : kanbanDistribution.slices
              .map(
                s => `
                <div style="display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;color:#334155;">
                  <span style="width:10px;height:10px;border-radius:50%;background:${s.color};display:inline-block;"></span>
                  <span>${escapeHtml(s.label)}: ${s.count} (${s.percentage.toFixed(1)}%)</span>
                </div>`
              )
              .join('');

      const htmlReport = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Reporte_CORMA_${escapeHtml(rangeLabel.replace(/\s+/g, '_'))}</title>
  <style>
    @page {
      size: letter portrait;
      margin: 14mm 14mm 16mm 14mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      background: #ffffff;
      font-size: 12px;
      line-height: 1.4;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 3px solid #0f172a;
      padding-bottom: 12px;
      margin-bottom: 18px;
    }
    .brand-title {
      font-size: 20px;
      font-weight: 900;
      letter-spacing: -0.02em;
      color: #0f172a;
      margin: 0;
    }
    .brand-sub {
      font-size: 11px;
      font-weight: 700;
      color: #ea580c;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-top: 2px;
    }
    .meta-box {
      text-align: right;
      font-size: 11px;
      color: #475569;
    }
    .meta-box strong {
      color: #0f172a;
    }
    .section {
      margin-bottom: 20px;
    }
    .section-title {
      font-size: 13px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #0f172a;
      border-left: 4px solid #ea580c;
      padding-left: 8px;
      margin: 0 0 10px 0;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
    }
    .kpi-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .kpi-label {
      font-size: 9.5px;
      font-weight: 800;
      color: #64748b;
      text-transform: uppercase;
      margin-bottom: 4px;
    }
    .kpi-value {
      font-size: 20px;
      font-weight: 900;
    }
    .kpi-unit {
      font-size: 11px;
      color: #64748b;
      font-weight: 600;
    }
    .alert-strip {
      margin-top: 8px;
      padding: 8px 12px;
      border-radius: 6px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      font-size: 11px;
      color: #991b1b;
    }
    .charts-grid {
      display: grid;
      grid-template-columns: 1fr 1.25fr;
      gap: 12px;
      break-inside: avoid;
    }
    .chart-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px;
      background: #ffffff;
    }
    .chart-card h4 {
      margin: 0 0 8px 0;
      font-size: 12px;
      font-weight: 800;
      color: #1e293b;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 800;
      text-transform: uppercase;
      font-size: 9.5px;
      letter-spacing: 0.03em;
      padding: 7px 8px;
      border-bottom: 2px solid #cbd5e1;
      text-align: left;
    }
    td {
      padding: 6px 8px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: middle;
    }
    tr {
      break-inside: avoid;
    }
    tr:nth-child(even) td {
      background: #f8fafc;
    }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 9px;
      font-weight: 800;
      text-transform: uppercase;
      background: #e2e8f0;
      color: #1e293b;
    }
    .footer {
      margin-top: 24px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 9.5px;
      color: #94a3b8;
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="brand-title">CORMA · REPORTE OPERATIVO MES</h1>
      <div class="brand-sub">Mecanizados Metálicos Industriales CORMA S.A. de C.V.</div>
    </div>
    <div class="meta-box">
      <div>Período evaluado: <strong>${escapeHtml(rangeLabel)}</strong></div>
      <div>Fecha de emisión: <strong>${escapeHtml(generatedAt)}</strong></div>
    </div>
  </div>

  ${
    pdfConfig.includeSummary
      ? `
  <div class="section">
    <h2 class="section-title">1. Resumen General de Operaciones</h2>
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Piezas Entregadas</div>
        <div><span class="kpi-value" style="color:#059669;">${pdfPiecesDelivered}</span> <span class="kpi-unit">unid.</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Préstamos de Herramienta</div>
        <div>${hasRangeData ? `<span class="kpi-value" style="color:#0f172a;">${rangeTotals.prestamos}</span> <span class="kpi-unit">en el período</span>` : noData}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Paros de Máquina</div>
        <div>${hasRangeData || pdfMachines.length > 0 ? `<span class="kpi-value" style="color:#dc2626;">${rangeTotals.parosMaquina}</span> <span class="kpi-unit">${escapeHtml(formatHours(pdfDowntime))} paradas</span>` : noData}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Alertas de Stock</div>
        <div>${hasRangeData ? `<span class="kpi-value" style="color:#d97706;">${rangeTotals.alertasStock}</span> <span class="kpi-unit">generadas</span>` : noData}</div>
      </div>
    </div>
    ${
  hasRangeData
    ? `<div style="font-size:10.5px;color:#475569;margin-top:6px;">Devoluciones: <strong>${rangeTotals.devoluciones}</strong> · Herramientas rotas: <strong>${rangeTotals.herramientasRotas}</strong> · Órdenes terminadas: <strong>${rangeTotals.ordenesTerminadas}</strong></div>`
    : `<div style="font-size:10.5px;color:#64748b;margin-top:6px;">Este período no tiene contadores registrados (se empezaron a guardar a partir de la actualización de métricas por período).</div>`
}
    ${
  pdfMachines.length > 0 || pdfAlertItems.length > 0 || pdfConsumption.length > 0 || pdfToolConsumption.length > 0
    ? `<div class="alert-strip">
        ${
          pdfMachines.length > 0
            ? `<div><strong>Paros por máquina:</strong> ${pdfMachines.map(m => `${escapeHtml(m.label)} (${m.paros} paro${m.paros === 1 ? '' : 's'}, ${escapeHtml(formatHours(m.minutos))}${m.ongoing ? ', sigue parada' : ''})`).join(', ')}</div>`
            : ''
        }
        ${
          pdfAlertItems.length > 0
            ? `<div><strong>Alertas de stock por artículo:</strong> ${pdfAlertItems.map(a => `${escapeHtml(`${a.code} ${a.description}`.trim())} (${a.alertas})`).join(', ')}</div>`
            : ''
        }
        ${
          pdfConsumption.length > 0
            ? `<div><strong>Consumo de material:</strong> ${pdfConsumption.slice(0, 10).map(c => `${escapeHtml(`${c.code} ${c.description}`.trim())}: ${c.cantidad} ${escapeHtml(c.unit ?? '')}`).join(', ')}</div>`
            : ''
        }
        ${
          pdfToolConsumption.length > 0
            ? `<div><strong>Herramientas consumidas:</strong> ${pdfToolConsumption.slice(0, 10).map(t => `${escapeHtml(`${t.code} ${t.description}`.trim())}: ${t.unidades} baja(s), ${t.desgaste}% desgaste`).join(', ')}</div>`
            : ''
        }
      </div>`
    : ''
}
    ${
  includesToday
    ? `<div style="font-size:10.5px;color:#475569;margin-top:6px;"><strong>Estado al día de hoy:</strong> ${kpis.loanedTools} herramienta(s) en préstamo · ${liveStoppedMachines.length} máquina(s) parada(s)${liveStoppedMachines.length > 0 ? ` (${liveStoppedMachines.map(m => escapeHtml(getInventoryLabel(m))).join(', ')})` : ''} · ${liveLowStock.length} artículo(s) bajo mínimo${liveLowStock.length > 0 ? ` (${liveLowStock.map(i => `${escapeHtml(getInventoryLabel(i))} ${i.quantity}/${i.minStock}`).join(', ')})` : ''}</div>`
    : ''
}
  </div>`
      : ''
  }

  ${
    pdfConfig.includeCharts
      ? `
  <div class="section">
    <h2 class="section-title">2. Gráficas Visuales de Producción y Rendimiento</h2>
    <div class="charts-grid">
      ${
        includesToday
          ? `<div class="chart-card">
        <h4>Distribución del Kanban (hoy)</h4>
        <div style="display:flex;align-items:center;gap:14px;">
          ${buildPieSvg()}
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${pieLegendHtml}
          </div>
        </div>
      </div>`
          : `<div class="chart-card">
        <h4>Piezas Entregadas por Mes</h4>
        ${buildMonthlyPiecesHtml()}
      </div>`
      }
      <div class="chart-card">
        <h4>Top 5 Operadores (Eficiencia %)</h4>
        ${buildBarSvg()}
      </div>
    </div>
  </div>`
      : ''
  }

  ${
    pdfConfig.includeEfficiencyTable
      ? `
  <div class="section">
    <h2 class="section-title">3. Tabla de Eficiencia de Operadores</h2>
    <table>
      <thead>
        <tr>
          <th style="width:36px;">Pos.</th>
          <th>Operador</th>
          <th style="text-align:center;">Avanzados (+1%)</th>
          <th style="text-align:center;">Terminados (+5%)</th>
          <th style="text-align:center;">Herr. OK (+1%)</th>
          <th style="text-align:center;">Mat. Reg. (+1%)</th>
          <th style="text-align:center;">Rotas (-5%)</th>
          <th style="text-align:right;width:130px;">Eficiencia</th>
        </tr>
      </thead>
      <tbody>
        ${
          pdfOperatorMetrics.length === 0
            ? `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:16px;">No hay operadores registrados.</td></tr>`
            : pdfOperatorMetrics
                .map(
                  (op, idx) => `
              <tr>
                <td style="font-weight:800;color:#64748b;">#${idx + 1}</td>
                <td style="font-weight:800;color:#0f172a;">${escapeHtml(op.name)}</td>
                <td style="text-align:center;">${op.avanzados}</td>
                <td style="text-align:center;">${op.terminados}</td>
                <td style="text-align:center;">${op.herramientasOk}</td>
                <td style="text-align:center;">${op.matReg}</td>
                <td style="text-align:center;color:${op.rotas > 0 ? '#dc2626' : '#64748b'};font-weight:${op.rotas > 0 ? '800' : '400'};">${op.rotas}</td>
                <td style="text-align:right;">
                  <div style="display:inline-flex;align-items:center;gap:6px;">
                    <div style="width:55px;height:6px;background:#e2e8f0;border-radius:99px;overflow:hidden;">
                      <div style="width:${op.efficiency}%;height:100%;background:#0f172a;"></div>
                    </div>
                    <strong style="color:#0f172a;font-size:12px;">${op.efficiency}%</strong>
                  </div>
                </td>
              </tr>`
                )
                .join('')
        }
      </tbody>
    </table>
    <div style="font-size:9.5px;color:#64748b;margin-top:5px;">
      * Cálculo de eficiencia: +1% por etapa avanzada en Kanban, +5% por orden terminada, +1% por herramienta devuelta en buen estado, +1% por registro de material y -5% por herramienta dañada (rango 0% a 100%).
    </div>
  </div>`
      : ''
  }

  ${
    pdfConfig.includeLogs && (pdfConfig.logKanban || pdfConfig.logInventoryTools || pdfConfig.logOther)
      ? `
  <div class="section">
    <h2 class="section-title">4. Bitácora de Movimientos (${filteredLogs.length} registros)</h2>
    <table>
      <thead>
        <tr>
          <th style="width:110px;">Fecha / Hora</th>
          <th style="width:95px;">Módulo</th>
          <th style="width:125px;">Acción</th>
          <th>Detalle del Evento</th>
          <th style="width:120px;">Responsable</th>
        </tr>
      </thead>
      <tbody>
        ${
          filteredLogs.length === 0
            ? `<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:16px;">No se registraron movimientos en los módulos seleccionados para este período.</td></tr>`
            : filteredLogs
                .map(log => {
                  const mod = (log.module || 'SISTEMA').toUpperCase();
                  const dateStr = log.timestamp
                    ? new Date(log.timestamp).toLocaleString('es-MX', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })
                    : '-';

                  return `
                  <tr>
                    <td style="font-family:monospace;font-size:10px;color:#475569;">${escapeHtml(dateStr)}</td>
                    <td><span class="badge">${escapeHtml(mod)}</span></td>
                    <td style="font-weight:700;color:#1e293b;">${escapeHtml(log.action || '')}</td>
                    <td style="color:#334155;">${escapeHtml(log.detail || '')}</td>
                    <td style="font-weight:600;color:#0f172a;">${escapeHtml(log.operator || 'Sistema')}</td>
                  </tr>`;
                })
                .join('')
        }
      </tbody>
    </table>
  </div>`
      : ''
  }

  <div class="footer">
    <span>CORMA MES · Sistema Integral de Control de Planta</span>
    <span>Reporte confidencial de uso interno</span>
  </div>
</body>
</html>`;

      discardPdfFrame();
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
      pdfFrameRef.current = iframe;

      const frameDoc = iframe.contentWindow?.document;
      if (!frameDoc) throw new Error('El navegador no permitió preparar el reporte');
      frameDoc.open();
      frameDoc.write(htmlReport);
      frameDoc.close();

      const reportTitle = `Reporte_CORMA_${rangeLabel.replace(/\s+/g, '_')}`;
      // Si el toque del usuario sigue vigente (Chrome/escritorio), se imprime de una vez.
      // Si no (Safari tras leer datos), se deja listo el botón "Imprimir / Guardar PDF".
      const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
      if (activation?.isActive) {
        printPdfFrame(reportTitle);
      } else {
        setPdfReadyTitle(reportTitle);
      }
    } catch (error: any) {
      console.error('Error al generar reporte PDF:', error);
      setPdfError(`No se pudo generar el reporte: ${error.message || 'Error desconocido'}`);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const renderPieSlices = () => {
    const { total, slices } = kanbanDistribution;
    const cx = 110;
    const cy = 110;
    const r = 92;

    if (total === 0) {
      return (
        <g>
          <circle cx={cx} cy={cy} r={r} fill="#e2e8f0" />
          <text x={cx} y={cy + 4} textAnchor="middle" className="text-xs fill-slate-500 font-bold">
            Sin órdenes activas
          </text>
        </g>
      );
    }

    if (slices.length === 1) {
      const only = slices[0];
      return (
        <g
          className="cursor-pointer transition-opacity hover:opacity-95"
          onMouseEnter={() =>
            setHoveredSlice({
              label: only.label,
              count: only.count,
              percentage: '100.00%',
              color: only.color
            })
          }
          onMouseLeave={() => setHoveredSlice(null)}
        >
          <circle cx={cx} cy={cy} r={r} fill={only.color} />
          <line x1={cx} y1={cy} x2={cx + r * 0.7} y2={cy - r * 0.7} stroke="#ffffff" strokeWidth="1.5" />
          <text
            x={cx - 26}
            y={cy + 26}
            textAnchor="middle"
            fill="#ffffff"
            className="text-xs font-extrabold select-none"
          >
            {only.count}
          </text>
        </g>
      );
    }

    let cumulativeAngle = -Math.PI / 4;
    return slices.map(slice => {
      const sliceAngle = (slice.count / total) * 2 * Math.PI;
      const startAngle = cumulativeAngle;
      const endAngle = cumulativeAngle + sliceAngle;
      cumulativeAngle = endAngle;

      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const largeArcFlag = sliceAngle > Math.PI ? 1 : 0;

      const midAngle = startAngle + sliceAngle / 2;
      const labelX = cx + r * 0.55 * Math.cos(midAngle);
      const labelY = cy + r * 0.55 * Math.sin(midAngle);

      const pathData = [
        `M ${cx} ${cy}`,
        `L ${x1} ${y1}`,
        `A ${r} ${r} 0 ${largeArcFlag} 1 ${x2} ${y2}`,
        'Z'
      ].join(' ');

      return (
        <g
          key={slice.statusKey}
          className="cursor-pointer transition-opacity hover:opacity-90"
          onMouseEnter={() =>
            setHoveredSlice({
              label: slice.label,
              count: slice.count,
              percentage: `${slice.percentage.toFixed(2)}%`,
              color: slice.color
            })
          }
          onMouseLeave={() => setHoveredSlice(null)}
        >
          <path d={pathData} fill={slice.color} stroke="#ffffff" strokeWidth="1.5" />
          <text
            x={labelX}
            y={labelY + 4}
            textAnchor="middle"
            fill="#ffffff"
            className="text-xs font-extrabold select-none pointer-events-none"
          >
            {slice.count}
          </text>
        </g>
      );
    });
  };

  return (
    <div className="flex flex-col gap-4 select-none pb-4">
      {/* ENCABEZADO SUPERIOR Y CONTROLES DE PERÍODO */}
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight text-ink">
            Resumen operativo
          </h2>
          <p className="mt-0.5 text-sm font-medium text-muted">
            Mostrando métricas de {MONTHS[selectedMonth]} {selectedYear}
            {isLoading && (
              <span className="ml-2 inline-flex items-center gap-1.5 align-middle text-xs font-bold text-muted" role="status">
                <RefreshCw className="size-3.5 animate-spin" strokeWidth={2.2} aria-hidden="true" />
                Actualizando
              </span>
            )}
          </p>
          {loadError && !isLoading && (
            <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800">
              <TriangleAlert className="size-[18px] shrink-0 text-red-600" strokeWidth={2.2} aria-hidden="true" />
              <span className="flex-1">{loadError} Las cifras pueden estar incompletas.</span>
              <button type="button" onClick={loadDashboardData} className="ui-btn-ghost min-h-10 border-red-200 text-red-800">
                <RefreshCw className="size-4" strokeWidth={2.2} aria-hidden="true" />
                Reintentar
              </button>
            </div>
          )}
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto print:hidden">
          <select
            value={selectedMonth}
            onChange={e => setSelectedMonth(Number(e.target.value))}
            className="min-h-11 rounded-lg border border-line bg-white px-3.5 py-2 text-[15px] font-semibold text-ink outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 cursor-pointer"
          >
            {MONTHS.map((m, idx) => (
              <option key={m} value={idx} disabled={isFutureMonth(selectedYear, idx)}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={selectedYear}
            onChange={e => {
              const year = Number(e.target.value);
              setSelectedYear(year);
              // Si el mes elegido aún no ocurre en ese año, se pasa al mes actual
              if (isFutureMonth(year, selectedMonth)) setSelectedMonth(now.getMonth());
            }}
            className="min-h-11 rounded-lg border border-line bg-white px-3.5 py-2 text-[15px] font-semibold text-ink outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 cursor-pointer"
          >
            {availableYears.map(yr => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleResetCurrentMonth}
            className="min-h-11 rounded-lg border border-line bg-white px-4 py-2 text-[15px] font-bold text-ink hover:bg-soft transition cursor-pointer"
          >
            Mes Actual
          </button>

          <button
            type="button"
            onClick={handleOpenPdfModal}
            className="min-h-11 inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-[15px] font-bold text-white hover:bg-orange-700 transition cursor-pointer shadow-xs"
          >
            <FileDown className="size-[18px]" strokeWidth={2} aria-hidden="true" />
            Exportar PDF
          </button>
        </div>
      </div>

      {/* Aviso de periodo cerrado: las tarjetas y gráficas muestran lo que pasó en ese mes */}
      {!isCurrentPeriod && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2.5 text-sm font-semibold text-orange-900">
          <CalendarClock className="size-[18px] shrink-0 text-orange-700" strokeWidth={2.2} aria-hidden="true" />
          <span className="flex-1">
            <strong>Periodo cerrado: {MONTHS[selectedMonth]} {selectedYear}.</strong>
            <span className="hidden sm:inline"> Las cifras muestran lo que pasó en ese mes, no el estado de hoy.</span>
          </span>
          <button type="button" onClick={handleResetCurrentMonth} className="ui-btn-ghost min-h-10 border-orange-200 text-orange-900">
            Volver al mes actual
          </button>
        </div>
      )}

      {/* FILA 1: 4 TARJETAS KPI */}
      {/* Indicadores: cuadrícula 2x2 compacta en teléfono, tarjetas completas desde tableta */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
        {(() => {
          // Mes actual: estado en vivo + acumulado del mes. Mes pasado: lo que pasó en ese mes.
          const sinDatos = !monthly;
          const paroText = `${formatHours(periodDetail.downtimeMinutes)} paradas`;
          const finishedCount = monthly?.ordenesTerminadas ?? periodLogs.filter(isFinishLog).length;
          const ordersText = `${finishedCount} ${finishedCount === 1 ? 'orden terminada' : 'órdenes terminadas'}`;
          return isCurrentPeriod
            ? [
                { label: 'Piezas entregadas en el período', short: 'Entregadas', value: kpis.piecesDelivered as number | null, unit: 'unid.', sub: ordersText, icon: PackageCheck, iconTone: 'bg-emerald-600/10 text-emerald-700', valueTone: 'text-emerald-700' },
                { label: 'Herramientas prestadas', short: 'Prestadas', value: kpis.loanedTools as number | null, unit: 'en mano', sub: `${kpis.prestamos} préstamo${kpis.prestamos === 1 ? '' : 's'} este mes`, icon: Wrench, iconTone: 'bg-orange-500/12 text-orange-700', valueTone: 'text-ink' },
                { label: 'Máquinas paradas', short: 'Máq. paradas', value: kpis.stoppedMachines as number | null, unit: 'inactivas', sub: `${kpis.paros} paro${kpis.paros === 1 ? '' : 's'} este mes · ${paroText}`, icon: OctagonX, iconTone: 'bg-red-600/10 text-red-700', valueTone: 'text-red-600' },
                { label: 'Alertas de inventario', short: 'Alertas', value: kpis.lowStockAlerts as number | null, unit: 'bajo mínimo', sub: `${kpis.alertasMes} alerta${kpis.alertasMes === 1 ? '' : 's'} generada${kpis.alertasMes === 1 ? '' : 's'} este mes`, icon: TriangleAlert, iconTone: 'bg-amber-500/15 text-amber-700', valueTone: 'text-amber-600' }
              ]
            : [
                { label: 'Piezas entregadas en el período', short: 'Entregadas', value: kpis.piecesDelivered as number | null, unit: 'unid.', sub: ordersText, icon: PackageCheck, iconTone: 'bg-emerald-600/10 text-emerald-700', valueTone: 'text-emerald-700' },
                { label: 'Préstamos en el mes', short: 'Préstamos', value: sinDatos ? null : kpis.prestamos, unit: 'préstamos', sub: sinDatos ? 'Sin datos de este periodo' : `${kpis.devoluciones} devueltas · ${kpis.rotas} rotas`, icon: Wrench, iconTone: 'bg-orange-500/12 text-orange-700', valueTone: 'text-ink' },
                { label: 'Paros de máquina', short: 'Paros', value: sinDatos && periodDetail.machines.length === 0 ? null : kpis.paros, unit: 'paros', sub: sinDatos && periodDetail.machines.length === 0 ? 'Sin datos de este periodo' : paroText, icon: OctagonX, iconTone: 'bg-red-600/10 text-red-700', valueTone: 'text-red-600' },
                { label: 'Alertas de stock en el mes', short: 'Alertas', value: sinDatos ? null : kpis.alertasMes, unit: 'alertas', sub: sinDatos ? 'Sin datos de este periodo' : `en ${periodDetail.alerts.length} artículo${periodDetail.alerts.length === 1 ? '' : 's'}`, icon: TriangleAlert, iconTone: 'bg-amber-500/15 text-amber-700', valueTone: 'text-amber-600' }
              ];
        })().map((kpi, index) => {
          const KpiIcon = kpi.icon;
          return (
            <div
              key={kpi.label}
              style={revealDelay(index, 60)}
              className="ui-reveal rounded-xl border border-line bg-white p-3 shadow-sm sm:rounded-2xl sm:p-5"
              title={`${kpi.label}: ${kpi.value ?? 'sin datos'} ${kpi.value === null ? '' : kpi.unit} · ${kpi.sub}`}
            >
              <div className="flex items-center justify-between gap-2 sm:mb-3 sm:gap-3">
                <span className="hidden text-sm font-bold text-muted sm:inline">{kpi.label}</span>
                <span className={`grid size-9 shrink-0 place-items-center rounded-full sm:size-10 ${kpi.iconTone}`} aria-hidden="true">
                  <KpiIcon className="size-[18px] sm:size-5" strokeWidth={2} />
                </span>
                <span className={`text-[28px] font-extrabold leading-none tracking-tight sm:hidden ${kpi.value === null ? 'text-muted' : kpi.valueTone}`}>
                  {kpi.value === null ? '—' : <CountUp value={kpi.value} />}
                </span>
              </div>
              <div className="mt-1.5 truncate text-xs font-bold text-muted sm:hidden">{kpi.short}</div>
              <div className="hidden items-baseline gap-2 sm:flex">
                <span className={`text-4xl font-extrabold tracking-tight ${kpi.value === null ? 'text-muted' : kpi.valueTone}`}>
                  {kpi.value === null ? '—' : <CountUp value={kpi.value} />}
                </span>
                {kpi.value !== null && <span className="text-sm font-medium text-muted">{kpi.unit}</span>}
              </div>
              <div className="mt-1 truncate text-xs font-medium text-muted sm:mt-1.5 sm:text-[13px]">{kpi.sub}</div>
            </div>
          );
        })}
      </div>

      {/* FILA 2: DISTRIBUCIÓN DEL KANBAN + TOP 5 OPERADORES */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
{isCurrentPeriod ? (
        <div style={revealDelay(2, 60)} className="ui-reveal lg:col-span-5 rounded-2xl border border-line bg-white p-5 shadow-sm flex flex-col justify-between relative">
          <h2 className="text-base font-extrabold text-ink mb-2">Distribución del Kanban</h2>

          <div className="flex-1 flex flex-col items-center justify-center relative my-1">
            {/* Se dibuja en sentido del reloj con una máscara que barre el círculo */}
            <svg key={revealKey} viewBox="0 0 220 220" className="w-52 h-52 overflow-visible">
              <defs>
                <mask id="kanban-pie-sweep">
                  <circle
                    cx={110}
                    cy={110}
                    r={47}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={96}
                    strokeDasharray={PIE_SWEEP_CIRC}
                    transform="rotate(-45 110 110)"
                    className="ui-pie-sweep"
                    style={{ '--pie-circ': PIE_SWEEP_CIRC } as React.CSSProperties}
                  />
                </mask>
              </defs>
              <g mask="url(#kanban-pie-sweep)">{renderPieSlices()}</g>
            </svg>

            {(hoveredSlice || kanbanDistribution.slices.length === 1) && (
              <div className="absolute right-4 top-1/2 -translate-y-1/2 bg-white/95 border border-gray-200 shadow-md rounded px-3 py-1.5 flex items-center gap-2 text-xs pointer-events-none">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                  style={{
                    backgroundColor: (hoveredSlice || kanbanDistribution.slices[0]).color
                  }}
                />
                <span className="font-bold text-slate-700">
                  {(hoveredSlice || kanbanDistribution.slices[0]).label}
                </span>
                <span className="font-semibold text-slate-600">
                  {(hoveredSlice || kanbanDistribution.slices[0]).count}
                </span>
                <span className="font-extrabold text-slate-900">
                  {hoveredSlice
                    ? hoveredSlice.percentage
                    : `${kanbanDistribution.slices[0].percentage.toFixed(2)}%`}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            {kanbanDistribution.slices.length === 0 ? (
              <span className="text-xs text-slate-400 font-medium">Sin tareas activas en tablero</span>
            ) : (
              kanbanDistribution.slices.map(slice => (
                <div key={slice.statusKey} className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <span
                    className="w-2.5 h-2.5 rounded-full inline-block"
                    style={{ backgroundColor: slice.color }}
                  />
                  <span>{slice.label}</span>
                </div>
              ))
            )}
          </div>
        </div>
        ) : (
        <div style={revealDelay(2, 60)} className="ui-reveal lg:col-span-5 rounded-2xl border border-line bg-white p-5 shadow-sm flex flex-col">
          <h2 className="text-base font-extrabold text-ink mb-1">Piezas entregadas por semana</h2>
          <p className="text-xs font-medium text-muted mb-4">
            El tablero Kanban solo existe en vivo; para {MONTHS[selectedMonth]} se muestra lo que se entregó.
          </p>
          <div className="flex-1 flex items-end gap-3 h-[180px] border-b border-gray-200 px-2">
            {weeklyPieces.weeks.map((w, index) => (
              <div key={w.label} className="flex-1 h-full flex flex-col justify-end items-center">
                <span className="text-xs font-extrabold text-slate-800 mb-1">{w.value}</span>
                <div
                  className="ui-grow w-full max-w-12 rounded-t bg-emerald-600"
                  style={{
                    ...revealDelay(index, 80),
                    height: !barsReady ? '0%' : w.value > 0 ? `${(w.value / weeklyPieces.max) * 100}%` : '2px'
                  }}
                  title={`Días ${w.label}: ${w.value} piezas`}
                />
              </div>
            ))}
          </div>
          <div className="flex gap-3 px-2 pt-1.5">
            {weeklyPieces.weeks.map(w => (
              <span key={w.label} className="flex-1 text-center text-xs font-medium text-slate-500">{w.label}</span>
            ))}
          </div>
        </div>
        )}

        <div style={revealDelay(3, 60)} className="ui-reveal lg:col-span-7 rounded-2xl border border-line bg-white p-5 shadow-sm flex flex-col">
          <h2 className="text-base font-extrabold text-ink mb-4">Top 5 Operadores (Eficiencia %)</h2>

          <div className="flex-1 flex flex-col justify-end pt-4">
            <div className="relative h-[180px] ml-8 mr-4 mb-6 border-b border-gray-200 flex items-end">
              {[100, 80, 60, 40, 20, 0].map(tick => (
                <div
                  key={tick}
                  className="absolute -left-8 right-0 flex items-center pointer-events-none"
                  style={{ bottom: `${tick}%`, transform: 'translateY(50%)' }}
                >
                  <span className="w-7 text-right pr-2 text-xs font-medium text-slate-400">
                    {tick}
                  </span>
                  <div className="flex-1 border-t border-gray-100" />
                </div>
              ))}

              {top5Operators.length === 0 ? (
                <div className="w-full text-center text-xs text-slate-400 italic py-12 z-10">
                  No hay operadores registrados.
                </div>
              ) : (
                <div className="w-full h-full grid grid-flow-col auto-cols-fr gap-4 items-end z-10 px-4">
                  {top5Operators.map((op, index) => (
                    <div key={op.id} className="h-full flex flex-col justify-end items-center relative group">
                      <div className="absolute inset-y-0 w-px bg-gray-100 -z-10" />

                      <span className="text-xs font-extrabold text-slate-800 mb-1">
                        <CountUp value={op.efficiency} suffix="%" />
                      </span>

                      <div
                        className="ui-grow w-12 max-w-[70%] bg-slate-800 group-hover:bg-orange-600 rounded-t"
                        style={{
                          ...revealDelay(index, 80),
                          height: !barsReady ? '0%' : op.efficiency > 0 ? `${op.efficiency}%` : '2px'
                        }}
                        title={`${op.name}: ${op.efficiency}% eficiencia`}
                      />

                      <span className="absolute -bottom-6 text-xs font-medium text-slate-500 truncate max-w-[90px] text-center">
                        {op.name}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* FILA DETALLE: paros por máquina, alertas por artículo y consumo de material del periodo */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div style={revealDelay(4, 60)} className="ui-reveal rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="text-base font-extrabold text-ink mb-1">Horas paradas por máquina</h2>
          <p className="text-xs font-medium text-muted mb-3">
            {kpis.paros} paro{kpis.paros === 1 ? '' : 's'} · {formatHours(periodDetail.downtimeMinutes)} en total
          </p>
          {periodDetail.machines.length === 0 ? (
            <p className="text-xs text-slate-400 italic py-6 text-center">
              {monthly || isCurrentPeriod ? 'Sin paros de máquina en este periodo.' : 'Sin datos de este periodo.'}
            </p>
          ) : (
            <ul className="space-y-2.5">
              {periodDetail.machines.slice(0, 6).map(m => {
                const max = Math.max(1, periodDetail.machines[0].minutos);
                return (
                  <li key={m.id}>
                    <div className="flex justify-between gap-2 text-xs font-bold text-slate-700">
                      <span className="truncate" title={m.label}>{m.label}</span>
                      <span className="shrink-0">
                        {formatHours(m.minutos)}
                        {m.ongoing && <span className="ml-1 text-red-600">· sigue parada</span>}
                      </span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full rounded-full bg-red-600" style={{ width: `${Math.max(2, (m.minutos / max) * 100)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div style={revealDelay(5, 60)} className="ui-reveal rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="text-base font-extrabold text-ink mb-1">Alertas de stock por artículo</h2>
          <p className="text-xs font-medium text-muted mb-3">Veces que cada artículo cayó a su mínimo (sin contar prestadas)</p>
          {periodDetail.alerts.length === 0 ? (
            <p className="text-xs text-slate-400 italic py-6 text-center">
              {monthly || isCurrentPeriod ? 'Ningún artículo cayó bajo su mínimo.' : 'Sin datos de este periodo.'}
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {periodDetail.alerts.slice(0, 8).map(a => (
                <li key={a.id} className="flex justify-between gap-2 py-1.5 text-xs font-bold text-slate-700">
                  <span className="truncate" title={a.label}>{a.label}</span>
                  <span className="shrink-0 text-amber-700">{a.count} alerta{a.count === 1 ? '' : 's'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div style={revealDelay(6, 60)} className="ui-reveal rounded-2xl border border-line bg-white p-5 shadow-sm">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-ink">Consumo</h2>
            {/* Material y herramientas se miden distinto (unidades de material vs. piezas dadas de baja),
                por eso se ven por separado con un selector y no lado a lado */}
            <div role="tablist" aria-label="Tipo de consumo" className="inline-flex rounded-lg border border-line bg-soft p-0.5">
              {([
                ['MATERIAL', 'Material', periodDetail.consumption.length],
                ['HERRAMIENTAS', 'Herramientas', periodDetail.toolConsumption.length]
              ] as const).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={consumptionTab === key}
                  onClick={() => setConsumptionTab(key)}
                  className={`min-h-9 rounded-md px-3 text-xs font-bold transition ${
                    consumptionTab === key ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink'
                  }`}
                >
                  {label}
                  <span className={`ml-1.5 rounded-full px-1.5 text-[11px] ${consumptionTab === key ? 'bg-orange-100 text-orange-800' : 'bg-white/70 text-muted'}`}>
                    {count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {consumptionTab === 'MATERIAL' ? (
            <>
              <p className="text-xs font-medium text-muted mb-3">Lo más consumido en el periodo</p>
              {periodDetail.consumption.length === 0 ? (
                <p className="text-xs text-slate-400 italic py-6 text-center">
                  {monthly || isCurrentPeriod ? 'Sin consumos registrados.' : 'Sin datos de este periodo.'}
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {periodDetail.consumption.slice(0, 6).map(c => {
                    const max = Math.max(1, periodDetail.consumption[0].cantidad);
                    return (
                      <li key={c.id}>
                        <div className="flex justify-between gap-2 text-xs font-bold text-slate-700">
                          <span className="truncate" title={c.label}>{c.label}</span>
                          <span className="shrink-0">{c.cantidad} {c.unit}</span>
                        </div>
                        <div className="mt-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full rounded-full bg-slate-800" style={{ width: `${Math.max(2, (c.cantidad / max) * 100)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : (
            <>
              <p className="text-xs font-medium text-muted mb-3">Unidades dadas de baja (rotas o al llegar a 0%) y desgaste acumulado</p>
              {periodDetail.toolConsumption.length === 0 ? (
                <p className="text-xs text-slate-400 italic py-6 text-center">
                  {monthly || isCurrentPeriod ? 'Sin herramientas consumidas.' : 'Sin datos de este periodo.'}
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {periodDetail.toolConsumption.slice(0, 6).map(t => {
                    const max = Math.max(1, ...periodDetail.toolConsumption.map(x => x.desgaste));
                    return (
                      <li key={t.id}>
                        <div className="flex justify-between gap-2 text-xs font-bold text-slate-700">
                          <span className="truncate" title={t.label}>{t.label}</span>
                          <span className="shrink-0">
                            {t.unidades} {t.unidades === 1 ? 'baja' : 'bajas'}
                            <span className="ml-1 font-medium text-muted">· {t.desgaste}% desgaste</span>
                          </span>
                        </div>
                        <div className="mt-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full rounded-full bg-orange-600" style={{ width: `${Math.max(2, (t.desgaste / max) * 100)}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </div>

      {/* FILA 3: TABLA DE POSICIONES + MOVIMIENTOS DEL PERÍODO */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div style={revealDelay(4, 60)} className="ui-reveal lg:col-span-8 rounded-2xl border border-line bg-white p-5 shadow-sm flex flex-col">
          <h2 className="text-base font-extrabold text-ink mb-4">Tabla de posiciones del Período</h2>

          <div className="space-y-2.5 flex-1">
            {operatorMetrics.length === 0 ? (
              <p className="text-xs text-slate-400 italic py-8 text-center">
                No hay operadores registrados para evaluar en este período.
              </p>
            ) : (
              operatorMetrics.map((op, index) => (
                <div
                  key={`${op.id}-${revealKey}`}
                  style={revealDelay(index)}
                  className="ui-reveal border border-gray-200 rounded-lg px-5 py-3.5 bg-white hover:bg-slate-50 transition flex justify-between items-center gap-4"
                >
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900 truncate">{op.name}</h3>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">
                      Avanzados: {op.avanzados} | Terminados: {op.terminados} | Herr. OK: {op.herramientasOk} | Mat. Reg: {op.matReg} | Rotas: {op.rotas}
                    </p>
                  </div>

                  <span className="text-lg font-extrabold text-slate-900 shrink-0">
                    <CountUp value={op.efficiency} suffix="%" />
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div style={revealDelay(5, 60)} className="ui-reveal lg:col-span-4 rounded-2xl border border-line bg-white p-5 shadow-sm flex flex-col justify-between">
          <div>
            <h2 className="text-base font-extrabold text-ink mb-3">Movimientos del Período</h2>

            <div className="space-y-2.5 max-h-[330px] overflow-y-auto pr-1">
              {periodLogs.length === 0 ? (
                <p className="text-xs text-slate-400 italic py-10 text-center">
                  Sin movimientos registrados en {MONTHS[selectedMonth]} {selectedYear}.
                </p>
              ) : (
                periodLogs.slice(0, 20).map((log, index) => (
                  <div
                    key={`${log.id}-${revealKey}`}
                    style={revealDelay(index, 30)}
                    className="ui-reveal border border-gray-200 rounded-md p-2.5 bg-slate-50/60 hover:bg-slate-50 transition"
                  >
                    <span className="block text-xs font-extrabold text-slate-700 uppercase tracking-wide">
                      {log.action}
                    </span>
                    <p
                      className="text-xs font-medium text-slate-800 truncate my-0.5"
                      title={log.detail}
                    >
                      {log.detail}
                    </p>
                    <span className="block text-xs text-slate-500 font-medium">
                      Op: {log.operator}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onNavigateToHistorial}
            className="w-full mt-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded border border-gray-300 transition cursor-pointer print:hidden"
          >
            Ver Historial Completo
          </button>
        </div>
      </div>

      {/* MODAL: CONFIGURACIÓN DE REPORTE PDF */}
      {isPdfModalOpen && (
        <div
          className="fixed inset-0 bg-[#1C1714]/45 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-fadeIn"
          onClick={() => !isGeneratingPdf && setIsPdfModalOpen(false)}
        >
          <div
            className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-scaleUp p-6 max-h-[92dvh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <ModalCloseButton />
            <div className="ui-modal-head [--modal-head-top:-1.5rem] -mx-6 -mt-6 px-6 pt-6 mb-5 border-b border-gray-100 pb-3">
              <h3 className="text-base font-extrabold text-slate-900 tracking-tight uppercase">
                Configuración de Reporte PDF
              </h3>
            </div>

            {/* 1. RANGO DEL REPORTE */}
            <div className="mb-5">
              <h4 className="text-xs font-extrabold text-slate-700 uppercase tracking-wide mb-2">
                1. Rango del Reporte
              </h4>
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <span className="block text-xs text-slate-500 font-semibold mb-1">Desde:</span>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={pdfConfig.fromMonth}
                      onChange={e =>
                        setPdfConfig(prev => ({ ...prev, fromMonth: Number(e.target.value) }))
                      }
                      className="border border-gray-300 rounded min-h-11 px-3 py-2 text-sm font-medium text-slate-800 bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 cursor-pointer"
                    >
                      {MONTHS.map((m, idx) => (
                        <option key={m} value={idx}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <select
                      value={pdfConfig.fromYear}
                      onChange={e =>
                        setPdfConfig(prev => ({ ...prev, fromYear: Number(e.target.value) }))
                      }
                      className="border border-gray-300 rounded min-h-11 px-3 py-2 text-sm font-medium text-slate-800 bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 cursor-pointer"
                    >
                      {availableYears.map(yr => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <span className="text-slate-400 font-bold mt-4">-</span>

                <div>
                  <span className="block text-xs text-slate-500 font-semibold mb-1">Hasta:</span>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={pdfConfig.toMonth}
                      onChange={e =>
                        setPdfConfig(prev => ({ ...prev, toMonth: Number(e.target.value) }))
                      }
                      className="border border-gray-300 rounded min-h-11 px-3 py-2 text-sm font-medium text-slate-800 bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 cursor-pointer"
                    >
                      {MONTHS.map((m, idx) => (
                        <option key={m} value={idx}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <select
                      value={pdfConfig.toYear}
                      onChange={e =>
                        setPdfConfig(prev => ({ ...prev, toYear: Number(e.target.value) }))
                      }
                      className="border border-gray-300 rounded min-h-11 px-3 py-2 text-sm font-medium text-slate-800 bg-white outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500 cursor-pointer"
                    >
                      {availableYears.map(yr => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* 2. CONTENIDO A INCLUIR */}
            <div className="mb-5">
              <h4 className="text-xs font-extrabold text-slate-700 uppercase tracking-wide mb-2">
                2. Contenido a Incluir
              </h4>

              <div className="bg-slate-50 border border-gray-200 rounded-lg p-4 space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer text-xs font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={pdfConfig.includeSummary}
                    onChange={e =>
                      setPdfConfig(prev => ({ ...prev, includeSummary: e.target.checked }))
                    }
                    className="w-4 h-4 rounded accent-orange-600 cursor-pointer"
                  />
                  <span>Resumen General (Piezas, Inventario, Máquinas)</span>
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer text-xs font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={pdfConfig.includeCharts}
                    onChange={e =>
                      setPdfConfig(prev => ({ ...prev, includeCharts: e.target.checked }))
                    }
                    className="w-4 h-4 rounded accent-orange-600 cursor-pointer"
                  />
                  <span>Gráficas Visuales (Pastel y Barras de Rendimiento)</span>
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer text-xs font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={pdfConfig.includeEfficiencyTable}
                    onChange={e =>
                      setPdfConfig(prev => ({ ...prev, includeEfficiencyTable: e.target.checked }))
                    }
                    className="w-4 h-4 rounded accent-orange-600 cursor-pointer"
                  />
                  <span>Tabla de Eficiencia de Operadores</span>
                </label>

                <div className="pt-0.5">
                  <label className="flex items-center gap-2.5 cursor-pointer text-xs font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={pdfConfig.includeLogs}
                      onChange={e => {
                        const checked = e.target.checked;
                        setPdfConfig(prev => ({
                          ...prev,
                          includeLogs: checked,
                          logKanban: checked,
                          logInventoryTools: checked,
                          logOther: checked
                        }));
                      }}
                      className="w-4 h-4 rounded accent-orange-600 cursor-pointer"
                    />
                    <span>Bitácora de Movimientos (Selecciona los módulos):</span>
                  </label>

                  <div className="pl-6 mt-2 space-y-2">
                    <label className="flex items-center gap-2.5 cursor-pointer text-xs font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={pdfConfig.logKanban}
                        onChange={e => {
                          const checked = e.target.checked;
                          setPdfConfig(prev => {
                            const next = { ...prev, logKanban: checked };
                            next.includeLogs =
                              next.logKanban || next.logInventoryTools || next.logOther;
                            return next;
                          });
                        }}
                        className="w-3.5 h-3.5 rounded accent-slate-800 cursor-pointer"
                      />
                      <span>Solo Trabajos y Avances (Kanban)</span>
                    </label>

                    <label className="flex items-center gap-2.5 cursor-pointer text-xs font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={pdfConfig.logInventoryTools}
                        onChange={e => {
                          const checked = e.target.checked;
                          setPdfConfig(prev => {
                            const next = { ...prev, logInventoryTools: checked };
                            next.includeLogs =
                              next.logKanban || next.logInventoryTools || next.logOther;
                            return next;
                          });
                        }}
                        className="w-3.5 h-3.5 rounded accent-slate-800 cursor-pointer"
                      />
                      <span>Consumos de Inventario, Catálogo y Herramientas</span>
                    </label>

                    <label className="flex items-center gap-2.5 cursor-pointer text-xs font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={pdfConfig.logOther}
                        onChange={e => {
                          const checked = e.target.checked;
                          setPdfConfig(prev => {
                            const next = { ...prev, logOther: checked };
                            next.includeLogs =
                              next.logKanban || next.logInventoryTools || next.logOther;
                            return next;
                          });
                        }}
                        className="w-3.5 h-3.5 rounded accent-slate-800 cursor-pointer"
                      />
                      <span>Otros Eventos (Sistema, RH, Auditoría)</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {pdfReadyTitle && !pdfError && (
              <div role="status" className="mb-4 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700">
                Reporte listo. Toca "Imprimir / Guardar PDF" para abrirlo.
              </div>
            )}
            {pdfError && (
              <div className="mb-4 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs font-bold text-red-700">
                {pdfError}
              </div>
            )}

            <div className="flex justify-end items-center gap-2.5 pt-2">
              <button
                type="button"
                disabled={isGeneratingPdf}
                onClick={() => setIsPdfModalOpen(false)}
                className="min-h-11 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-bold rounded-lg border border-gray-300 transition cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isGeneratingPdf}
                onClick={() => (pdfReadyTitle ? printPdfFrame(pdfReadyTitle) : handleGenerateAndDownloadPdf())}
                className="min-h-11 px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold rounded-lg shadow-xs transition cursor-pointer disabled:opacity-60"
              >
                {isGeneratingPdf ? 'Generando...' : pdfReadyTitle ? 'Imprimir / Guardar PDF' : 'Generar y Descargar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};