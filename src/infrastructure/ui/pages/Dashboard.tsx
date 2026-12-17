import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType, type CSSProperties } from 'react';
import {
  LayoutDashboard,
  SquareKanban,
  Package,
  History,
  ShieldCheck,
  Users,
  LogOut,
  Menu,
  X,
  Search,
  Settings,
  type LucideProps
} from 'lucide-react';
import { User } from '../../../domain/entities/User';
import { CormaMark } from '../components/CormaLogo';
import { prefersReducedMotion, revealFromPoint, useDockMagnify, useSlidingIndicator } from '../components/Motion';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import { FirestoreLoanRepository } from '../../../adapters/repositories/FirestoreLoanRepository';
import { countInventoryAlerts, countUrgentOrders } from '../badgeCounts';
import type { WorkOrder } from '../../../domain/entities/WorkOrder';
import { CommandPalette } from '../components/CommandPalette';
import { WorkOrderTraveler } from '../components/WorkOrderTraveler';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { ViewErrorBoundary } from '../components/ViewErrorBoundary';
import { ToastBanner, type ToastData } from '../components/ToastBanner';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useEscapeClosesModals } from '../hooks/useEscapeClosesModals';
import { dispatchCommandIntent, type CommandIntent } from '../commandIntents';
import { SettingsPanel } from '../components/SettingsPanel';
import { usePreferences } from '../hooks/usePreferences';
import { ACTION_SHORTCUTS, VIEW_SHORTCUTS, digitFromEvent, isMacPlatform, isTypingOrModalOpen, viewShortcutLabel } from '../shortcuts';

// Cada pestaña se descarga solo cuando el usuario la abre (code splitting).
const DashboardOverview = lazy(() =>
  import('../views/DashboardOverview').then(m => ({ default: m.DashboardOverview }))
);
const KanbanBoard = lazy(() => import('../views/KanbanBoard').then(m => ({ default: m.KanbanBoard })));
const InventarioView = lazy(() =>
  import('../views/InventarioView').then(m => ({ default: m.InventarioView }))
);
const HistorialView = lazy(() =>
  import('../views/HistorialView').then(m => ({ default: m.HistorialView }))
);
const ControlView = lazy(() => import('../views/ControlView').then(m => ({ default: m.ControlView })));
const RHView = lazy(() => import('../views/RHView').then(m => ({ default: m.RHView })));

const inventoryRepository = new FirestoreInventoryRepository();
const workOrderRepository = new FirestoreWorkOrderRepository();
const loanRepository = new FirestoreLoanRepository();

type TabId = 'DASHBOARD' | 'PRODUCCION' | 'INVENTARIO' | 'HISTORIAL' | 'CONTROL' | 'RH';

interface MenuItem {
  id: TabId;
  label: string;
  title: string;
  subtitle?: string;
  icon: ComponentType<LucideProps>;
  roles: string[];
  badge?: number;
}

interface DashboardProps {
  user: User;
  onLogout: () => void;
}

const centerOf = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

const ViewSkeleton = () => (
  <div className="flex flex-col gap-4" aria-busy="true" aria-label="Cargando vista">
    <div className="ui-skeleton h-24 w-full" />
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {[0, 1, 2, 3].map(i => (
        <div key={i} className="ui-skeleton h-28" />
      ))}
    </div>
    <div className="ui-skeleton h-80 w-full" />
  </div>
);

export const Dashboard = ({ user, onLogout }: DashboardProps) => {
  const [activeTab, setActiveTab] = useState<TabId>('DASHBOARD');
  const [menuOpen, setMenuOpen] = useState(false);

  const [activeOrdersCount, setActiveOrdersCount] = useState(0);
  const [inventoryAlertsCount, setInventoryAlertsCount] = useState(0);

  // Paleta de comandos, hoja de ruta y recarga de vistas
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Centro del botón de buscar que abrió la búsqueda (la ventana sale desde ahí) */
  const [paletteOrigin, setPaletteOrigin] = useState<{ x: number; y: number } | null>(null);
  const [paletteQuery, setPaletteQuery] = useState<{ text: string; n: number }>({ text: '', n: 0 });
  const [travelerOrder, setTravelerOrder] = useState<WorkOrder | null>(null);
  const [inventorySearch, setInventorySearch] = useState('');
  const [viewKey, setViewKey] = useState(0);
  const [shellToast, setShellToast] = useState<ToastData | null>(null);
  const isOnline = useOnlineStatus();
  useEscapeClosesModals();

  // Ajustes de apariencia y accesibilidad de esta persona en este equipo
  const { prefs, update: updatePrefs, reset: resetPrefs } = usePreferences(user.id);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Barra lateral colapsable en escritorio (se recuerda en este equipo)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('corma.sidebarCollapsed') === '1';
    } catch {
      return false;
    }
  });
  // Mientras el menú cambia de ancho, el contenido conserva el ancho final desde
  // el primer cuadro y solo se desliza: así las tarjetas no se reacomodan en
  // cada cuadro de la animación (eso se veía como brincos).
  const contentColumnRef = useRef<HTMLDivElement>(null);
  const contentFreezeTimer = useRef<number | undefined>(undefined);
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    const column = contentColumnRef.current;
    if (column && !prefersReducedMotion()) {
      const finalWidth = window.innerWidth - (next ? 84 : 256);
      column.style.flex = 'none';
      column.style.width = `${finalWidth}px`;
      window.clearTimeout(contentFreezeTimer.current);
      contentFreezeTimer.current = window.setTimeout(() => {
        column.style.flex = '';
        column.style.width = '';
      }, 340);
    }
    setSidebarCollapsed(next);
    try {
      localStorage.setItem('corma.sidebarCollapsed', next ? '1' : '0');
    } catch {
      /* almacenamiento no disponible: solo se pierde la preferencia */
    }
  };
  useEffect(() => () => window.clearTimeout(contentFreezeTimer.current), []);

  // Ctrl + K (o Cmd + K) abre la búsqueda rápida desde cualquier pantalla
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteQuery(q => ({ text: '', n: q.n + 1 }));
        setPaletteOrigin(null);
        setPaletteOpen(open => !open);
      }
      // Ctrl + , (o Cmd + ,) abre Ajustes, como en la mayoría de los programas
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setPaletteOpen(false);
        setSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Enlace del código QR de la hoja de ruta: ?ot=<id> abre la orden
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get('ot');
    if (!orderId) return;
    params.delete('ot');
    const rest = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
    workOrderRepository
      .findById(orderId)
      .then(order => {
        if (order) setTravelerOrder(order);
        else {
          setShellToast({ message: `No se encontró la orden ${orderId}.`, type: 'error' });
          window.setTimeout(() => setShellToast(null), 4000);
        }
      })
      .catch(() => {
        setShellToast({ message: `No se pudo abrir la orden ${orderId}. Revisa la conexión.`, type: 'error' });
        window.setTimeout(() => setShellToast(null), 4000);
      });
  }, []);

  const reloadView = useCallback(() => setViewKey(k => k + 1), []);

  // Acción elegida en Ctrl + K: abre la pestaña y la vista abre su modal
  const runIntent = useCallback((intent: CommandIntent) => {
    setActiveTab(intent.view);
    dispatchCommandIntent(intent);
  }, []);

  // Atajos de escritorio: Alt + número = sección; una letra = acción
  useEffect(() => {
    const visibleTabs = menuItems.filter(item => item.roles.includes(user.role)).map(item => item.id);
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey) return;

      // Letra sola (sin teclas modificadoras), fuera de campos de texto y ventanas
      if (!e.altKey && !e.ctrlKey && !e.shiftKey && e.key.length === 1) {
        const shortcut = ACTION_SHORTCUTS.find(a => a.letter === e.key.toLowerCase());
        if (!shortcut || isTypingOrModalOpen(e)) return;
        if (!visibleTabs.includes(shortcut.view)) return;
        if (shortcut.adminOnly && user.role !== 'Administrador') return;
        e.preventDefault();
        if (shortcut.intent) runIntent(shortcut.intent);
        else if (shortcut.refine) {
          setPaletteQuery(q => ({ text: shortcut.refine ?? '', n: q.n + 1 }));
          setPaletteOrigin(null);
          setPaletteOpen(true);
        }
        return;
      }

      const digit = digitFromEvent(e);
      if (!digit) return;

      // Alt sin Ctrl (AltGr = Ctrl + Alt se usa para escribir @, # y otros símbolos)
      if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        const tab = (Object.keys(VIEW_SHORTCUTS) as TabId[]).find(id => VIEW_SHORTCUTS[id] === digit);
        if (!tab || !visibleTabs.includes(tab)) return;
        e.preventDefault();
        setPaletteOpen(false);
        setMenuOpen(false);
        setActiveTab(tab);
        return;
      }

    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // menuItems se reconstruye en cada render; solo importa el rol
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.role, runIntent]);
  const closeTraveler = useCallback(() => setTravelerOrder(null), []);

  // Cargar contadores iniciales de Producción e Inventario al iniciar sesión
  useEffect(() => {
    const fetchInitialCounts = async () => {
      try {
        // Mismo cálculo que usan Producción e Inventario al abrirse
        const [ordersData, inventoryData, loansData] = await Promise.all([
          workOrderRepository.getAll(),
          inventoryRepository.getAll(),
          loanRepository.getAll()
        ]);
        setActiveOrdersCount(countUrgentOrders(ordersData));
        setInventoryAlertsCount(countInventoryAlerts(inventoryData, loansData));
      } catch (error) {
        console.error("Error al cargar los contadores iniciales:", error);
      }
    };

    fetchInitialCounts();
  }, []);

  const menuItems: MenuItem[] = [
    {
      id: 'DASHBOARD',
      label: 'Panel',
      title: 'Panel de control general',
      icon: LayoutDashboard,
      roles: ['Administrador', 'Operador', 'RH']
    },
    {
      id: 'PRODUCCION',
      label: 'Producción',
      title: 'Producción',
      icon: SquareKanban,
      roles: ['Administrador', 'Operador'],
      badge: activeOrdersCount > 0 ? activeOrdersCount : undefined
    },
    {
      id: 'INVENTARIO',
      label: 'Inventario',
      title: 'Inventario',
      icon: Package,
      roles: ['Administrador', 'Operador'],
      badge: inventoryAlertsCount > 0 ? inventoryAlertsCount : undefined
    },
    {
      id: 'HISTORIAL',
      label: 'Historial',
      title: 'Historial',
      icon: History,
      roles: ['Administrador', 'Operador', 'RH']
    },
    {
      id: 'CONTROL',
      label: 'Control',
      title: 'Control',
      icon: ShieldCheck,
      roles: ['Administrador']
    },
    {
      id: 'RH',
      label: 'RH',
      title: 'Recursos humanos y planificación',
      subtitle: 'Gestión de horarios, turnos operativos y programación de vacaciones.',
      icon: Users,
      roles: ['Administrador', 'RH']
    }
  ];

  const visibleMenu = menuItems.filter(item => item.roles.includes(user.role));
  const current = menuItems.find(item => item.id === activeTab) ?? menuItems[0];

  // Cada sección empieza desde arriba (no hereda el scroll de la anterior)
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollAreaRef.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
    window.scrollTo(0, 0);
  }, [activeTab]);
  const initials = user.name
    .replace(/^Ing\.?\s*/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase())
    .join('');

  const totalBadges = visibleMenu.reduce((sum, item) => sum + (item.badge ?? 0), 0);

  const canSee = (tab: TabId) => visibleMenu.some(item => item.id === tab);
  const paletteViews = visibleMenu.map(({ id, label, icon }) => ({ id, label, icon }));
  const isMac = isMacPlatform();
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl K';

  const searchButton = (
    <button
      type="button"
      data-palette-origin
      onClick={e => { setPaletteOrigin(centerOf(e.currentTarget)); setPaletteQuery(q => ({ text: '', n: q.n + 1 })); setPaletteOpen(true); setMenuOpen(false); }}
      className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-line bg-soft/70 px-3.5 text-left text-sm font-semibold text-muted transition hover:border-orange-300 hover:bg-white"
    >
      <Search className="size-[18px] shrink-0" strokeWidth={2} aria-hidden="true" />
      <span className="flex-1">Buscar…</span>
      <kbd className="hidden rounded-md border border-line bg-white px-1.5 py-0.5 font-sans text-[11px] font-bold text-muted lg:inline">
        {shortcutLabel}
      </kbd>
    </button>
  );

  const connectionDot = (
    <div className="flex items-center gap-2 px-2 text-xs font-bold text-muted" role="status">
      <span className={`size-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} aria-hidden="true" />
      {isOnline ? 'En línea' : 'Sin conexión'}
    </div>
  );

  // Cierra el menú desplegable con la tecla Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  // Pestaña activa que se desliza (menú de escritorio y menú desplegable del teléfono)
  const sideNavRef = useRef<HTMLElement>(null);
  const drawerNavRef = useRef<HTMLElement>(null);
  const sideTabRef = useSlidingIndicator(sideNavRef, '[aria-current="page"]', [activeTab, sidebarCollapsed, visibleMenu.length]);
  const drawerTabRef = useSlidingIndicator(drawerNavRef, '[aria-current="page"]', [activeTab, visibleMenu.length]);
  // Efecto dock: crece el botón bajo el cursor y se encogen los lejanos
  useDockMagnify(
    sideNavRef,
    sidebarCollapsed ? { maxScale: 1.34, minScale: 0.88, range: 135 } : { maxScale: 1.08, minScale: 0.95, range: 120 },
    [sidebarCollapsed]
  );

  const navButton = (item: MenuItem, compact = false) => {
    const isActive = activeTab === item.id;
    const Icon = item.icon;
    return (
      <button
        key={item.id}
        type="button"
        onClick={e => {
          // La sección nueva se descubre desde la altura del botón tocado
          if (!isActive) {
            const r = e.currentTarget.getBoundingClientRect();
            revealFromPoint(scrollAreaRef.current, r.top + r.height / 2);
          }
          setActiveTab(item.id);
          setMenuOpen(false);
          if (item.id === 'INVENTARIO') setInventorySearch('');
        }}
        aria-current={isActive ? 'page' : undefined}
        aria-label={compact ? item.label : undefined}
        data-dock-item
        title={`${item.label} (${viewShortcutLabel(VIEW_SHORTCUTS[item.id])})`}
        className={`sidebar-item group relative z-[1] flex min-h-[52px] w-full items-center gap-3 rounded-lg text-left font-sans text-base ${compact ? 'sidebar-item--compact justify-center px-0' : 'px-4'} ${
          isActive ? 'font-extrabold text-orange-700' : 'font-semibold text-ink'
        }`}
      >
        <Icon className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        {!compact && <span className="sidebar-label">{item.label}</span>}
        {item.badge !== undefined && item.badge > 0 && (
          <span
            className={
              compact
                ? 'absolute right-1.5 top-1.5 min-w-5 rounded-full bg-red-600 px-1 text-center text-[11px] font-extrabold leading-5 text-white'
                : 'ml-auto min-w-6 rounded-full bg-red-600 px-2 py-0.5 text-center text-xs font-extrabold text-white'
            }
          >
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex h-screen overflow-hidden bg-canvas font-sans text-ink supports-[height:100dvh]:h-dvh">
      {/* 100dvh = alto visible real: en iPhone 100vh incluye la zona de la barra del navegador y la página se desplazaba entera */}
      {/* MENÚ LATERAL (escritorio y tableta horizontal), colapsable a solo íconos */}
      <aside
        className={`sidebar-shell z-10 hidden shrink-0 flex-col gap-7 border-r border-line bg-white py-6 transition-[width] duration-300 ease-out-expo lg:flex ${
          sidebarCollapsed ? 'w-[84px] px-3' : 'w-64 px-4'
        }`}
      >
        {/* Mismas posiciones colapsado y abierto: al abrir solo aparecen los textos (sin brincos) */}
        <div className={`flex min-w-0 items-center gap-3 ${sidebarCollapsed ? 'justify-center' : '-ml-0.5'}`}>
          {/* El logo es el botón de colapsar: al pasar el cursor se transforma en el ícono */}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? 'Expandir menú lateral' : 'Colapsar menú lateral'}
            aria-expanded={!sidebarCollapsed}
            title={sidebarCollapsed ? 'Expandir menú' : 'Colapsar menú'}
            className="corma-toggle grid h-12 w-14 shrink-0 place-items-center rounded-xl text-muted transition-colors duration-300 hover:bg-soft hover:text-ink focus-visible:bg-soft focus-visible:text-ink"
          >
            <CormaMark className="w-11" toggle={sidebarCollapsed ? 'open' : 'close'} />
          </button>
          {!sidebarCollapsed && (
            <div className="sidebar-label min-w-0 flex-1 leading-tight">
              <div className="text-lg font-extrabold tracking-tight">CORMA</div>
              <div className="text-xs font-bold tracking-[0.08em] text-muted">SISTEMA MES</div>
            </div>
          )}
        </div>

        {sidebarCollapsed ? (
          <button
            type="button"
            data-palette-origin
            onClick={e => { setPaletteOrigin(centerOf(e.currentTarget)); setPaletteOpen(true); }}
            aria-label={`Buscar (${shortcutLabel})`}
            title={`Buscar (${shortcutLabel})`}
            className="-mt-2 grid min-h-11 w-full place-items-center rounded-lg border border-line bg-soft/70 text-muted transition hover:border-orange-300 hover:bg-white"
          >
            <Search className="size-[18px]" strokeWidth={2} aria-hidden="true" />
          </button>
        ) : (
          <div className="sidebar-label -mt-2">{searchButton}</div>
        )}

        <nav
          ref={sideNavRef}
          aria-label="Menú principal"
          className="relative -mt-3 flex flex-col gap-1.5"
          style={{ '--tab-bleed': sidebarCollapsed ? '13px' : '17px' } as CSSProperties}
        >
          <span ref={sideTabRef} className="sidebar-tab sidebar-tab--attached" aria-hidden="true" />
          {visibleMenu.map(item => navButton(item, sidebarCollapsed))}
        </nav>

        <div className="mt-auto flex flex-col gap-3 border-t border-line pt-4">
          {sidebarCollapsed ? (
            <div className="flex justify-center" role="status" title={isOnline ? 'En línea' : 'Sin conexión'}>
              <span className={`size-2.5 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} aria-hidden="true" />
              <span className="sr-only">{isOnline ? 'En línea' : 'Sin conexión'}</span>
            </div>
          ) : (
            <div className="sidebar-label">{connectionDot}</div>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label={`Ajustes de ${user.name}`}
            title={sidebarCollapsed ? `${user.name} · ${user.role} · Ajustes` : 'Ajustes de tu cuenta, tema y accesibilidad'}
            className={`profile-button group flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl text-left ${sidebarCollapsed ? 'justify-center px-0' : 'px-2'}`}
          >
            <span className="relative">
              <span className="ui-avatar size-10 bg-orange-500/15 text-sm text-orange-700">{initials}</span>
              {sidebarCollapsed && (
                <span className="profile-gear absolute -bottom-1 -right-1 grid size-5 place-items-center rounded-full border border-line bg-white text-muted" aria-hidden="true">
                  <Settings className="size-3" strokeWidth={2.4} />
                </span>
              )}
            </span>
            {!sidebarCollapsed && (
              <>
                <div className="sidebar-label min-w-0 flex-1 leading-tight">
                  <div className="truncate text-sm font-bold">{user.name}</div>
                  <div className="text-xs text-muted">{user.role}</div>
                </div>
                <Settings className="profile-gear sidebar-label size-[18px] shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onLogout}
            aria-label={sidebarCollapsed ? 'Cerrar sesión' : undefined}
            title={sidebarCollapsed ? 'Cerrar sesión' : undefined}
            className={`flex min-h-12 w-full items-center gap-3 rounded-lg text-left text-base font-semibold text-muted transition hover:bg-red-50 hover:text-red-700 ${sidebarCollapsed ? 'justify-center px-0' : 'px-4'}`}
          >
            <LogOut className="size-5" strokeWidth={1.8} aria-hidden="true" />
            {!sidebarCollapsed && <span className="sidebar-label">Cerrar sesión</span>}
          </button>
        </div>
      </aside>

      {/* CONTENIDO PRINCIPAL */}
      <div ref={contentColumnRef} className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[radial-gradient(900px_420px_at_20%_-80px,rgb(238_106_31/0.14),transparent_70%),radial-gradient(700px_380px_at_95%_0,rgb(139_92_246/0.08),transparent_70%)]">
        {/* Barra superior compacta (tableta vertical y teléfono). Va FUERA del área con scroll:
            así el rebote de iPhone al jalar hacia arriba no la despega ni deja ver el fondo. */}
        <div className="relative z-30 flex shrink-0 items-center gap-3 border-b border-line bg-white px-4 py-2.5 lg:hidden">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Abrir menú"
            aria-expanded={menuOpen}
            className="relative grid size-11 place-items-center rounded-lg border border-line bg-white text-ink hover:bg-soft"
          >
            <Menu className="size-5" strokeWidth={2} aria-hidden="true" />
            {totalBadges > 0 && (
              <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] font-extrabold leading-5 text-white">
                {totalBadges}
              </span>
            )}
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <current.icon className="size-5 shrink-0 text-orange-700" strokeWidth={2} aria-hidden="true" />
            <span className="truncate text-base font-extrabold">{current.label}</span>
          </div>
          <button
            type="button"
            data-palette-origin
            onClick={e => { setPaletteOrigin(centerOf(e.currentTarget)); setPaletteOpen(true); }}
            aria-label="Buscar"
            className="grid size-11 place-items-center rounded-lg border border-line bg-white text-ink hover:bg-soft"
          >
            <Search className="size-5" strokeWidth={2} aria-hidden="true" />
          </button>
          <CormaMark className="w-10" title="CORMA" />
        </div>

        {/* MENÚ DESPLEGABLE (tableta vertical y teléfono) */}
        <div
          className={`fixed inset-0 z-50 lg:hidden ${menuOpen ? '' : 'pointer-events-none'}`}
          data-esc-ignore
          aria-hidden={!menuOpen}
        >
          <div
            onClick={() => setMenuOpen(false)}
            className={`absolute inset-0 bg-[#1C1714]/40 transition-opacity duration-300 ${menuOpen ? 'opacity-100' : 'opacity-0'}`}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Menú principal"
            className={`absolute inset-y-0 left-0 flex w-[82%] max-w-[300px] flex-col gap-6 bg-white px-4 py-5 shadow-lg transition-transform duration-300 ease-out-expo ${menuOpen ? 'translate-x-0' : '-translate-x-full'}`}
          >
            <div className="flex items-center gap-3 px-2">
              <CormaMark className="w-12" title="CORMA" />
              <div className="flex-1 leading-tight">
                <div className="text-lg font-extrabold tracking-tight">CORMA</div>
                <div className="text-xs font-bold tracking-[0.08em] text-muted">SISTEMA MES</div>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Cerrar menú"
                className="grid size-11 place-items-center rounded-lg text-muted hover:bg-soft hover:text-ink"
              >
                <X className="size-5" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
            {searchButton}
            <nav ref={drawerNavRef} aria-label="Menú principal" className="relative -mt-3 flex flex-col gap-1.5">
              <span ref={drawerTabRef} className="sidebar-tab sidebar-tab--pill" aria-hidden="true" />
              {visibleMenu.map(item => navButton(item))}
            </nav>
            <div className="mt-auto flex flex-col gap-3 border-t border-line pt-4">
              {connectionDot}
              <button
                type="button"
                onClick={() => { setMenuOpen(false); setSettingsOpen(true); }}
                aria-label={`Ajustes de ${user.name}`}
                className="profile-button flex min-h-14 w-full items-center gap-3 rounded-xl px-2 text-left"
              >
                <span className="ui-avatar size-10 bg-orange-500/15 text-sm text-orange-700">{initials}</span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-sm font-bold">{user.name}</div>
                  <div className="text-xs text-muted">{user.role} · Ajustes</div>
                </div>
                <Settings className="profile-gear size-5 shrink-0 text-muted" strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="flex min-h-12 w-full items-center gap-3 rounded-lg px-4 text-left text-base font-semibold text-muted transition hover:bg-red-50 hover:text-red-700"
              >
                <LogOut className="size-5" strokeWidth={1.8} aria-hidden="true" />
                Cerrar sesión
              </button>
            </div>
          </aside>
        </div>

        <div ref={scrollAreaRef} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
        <header className="px-4 pb-3 pt-5 sm:px-8 sm:pb-4 sm:pt-7">
          <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-[32px]">{current.title}</h1>
          <p className="mt-1.5 text-sm text-muted">
            {current.subtitle ?? (
              <>
                Usuario activo: <span className="font-bold text-ink">{user.name}</span> ·{' '}
                <span className="font-bold text-orange-700">{user.role}</span>
              </>
            )}
          </p>
        </header>

        {/* ÁREA DE TRABAJO DINÁMICA */}
        <main className="mx-auto w-full max-w-[1640px] px-4 pb-28 sm:px-8 sm:pb-8">
          <ViewErrorBoundary key={`${activeTab}-${viewKey}`} onRetry={reloadView}>
          {/* Cada sección entra con un desvanecido suave (solo opacidad: no afecta a sus ventanas) */}
          <div key={activeTab} className="ui-fade">
          <Suspense fallback={<ViewSkeleton />}>
            {activeTab === 'DASHBOARD' && (
              <DashboardOverview key={viewKey} onNavigateToHistorial={() => setActiveTab('HISTORIAL')} />
            )}

            {activeTab === 'PRODUCCION' && (
              <KanbanBoard
                key={viewKey}
                onOrdersLoaded={(count) => setActiveOrdersCount(count)}
                userRole={user.role}
                userName={user.name}
              />
            )}

            {activeTab === 'INVENTARIO' && (
              <InventarioView
                key={`${viewKey}-${inventorySearch}`}
                initialSearch={inventorySearch}
                onAlertsLoaded={(count) => setInventoryAlertsCount(count)}
                userName={user.name}
              />
            )}

            {activeTab === 'CONTROL' && <ControlView key={viewKey} userName={user.name} />}

            {activeTab === 'RH' && <RHView key={viewKey} userName={user.name} />}

            {activeTab === 'HISTORIAL' && <HistorialView key={viewKey} />}
          </Suspense>
          </div>
          </ViewErrorBoundary>
        </main>
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        origin={paletteOrigin}
        views={paletteViews}
        canSeeInventory={canSee('INVENTARIO')}
        canSeePeople={canSee('RH') || canSee('CONTROL')}
        allowedViews={visibleMenu.map(item => item.id)}
        isAdmin={user.role === 'Administrador'}
        onRunIntent={runIntent}
        initialQuery={paletteQuery}
        onNavigate={id => setActiveTab(id as TabId)}
        onOpenOrder={order => setTravelerOrder(order)}
        onOpenInventory={code => {
          setInventorySearch(code);
          setActiveTab('INVENTARIO');
        }}
        onOpenPerson={() => setActiveTab(canSee('RH') ? 'RH' : 'CONTROL')}
      />

      {travelerOrder && (
        <WorkOrderTraveler
          order={travelerOrder}
          onClose={closeTraveler}
          canEdit={user.role === 'Administrador' || user.role === 'Operador'}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          user={user}
          initials={initials}
          prefs={prefs}
          onUpdate={updatePrefs}
          onReset={resetPrefs}
          onClose={() => setSettingsOpen(false)}
          onLogout={() => { setSettingsOpen(false); onLogout(); }}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={toggleSidebar}
          views={visibleMenu.map(({ id, label }) => ({ id, label }))}
        />
      )}

      <ToastBanner toast={shellToast} />
      <ConnectionBanner onReconnect={reloadView} />
    </div>
  );
};
