import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import {
  LayoutDashboard,
  SquareKanban,
  Package,
  History,
  ShieldCheck,
  Users,
  LogOut,
  type LucideProps
} from 'lucide-react';
import { User } from '../../../domain/entities/User';
import cormaLogo from '../../../Images/CORMA_logo2.png';
import { FirestoreInventoryRepository } from '../../../adapters/repositories/FirestoreInventoryRepository';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';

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

  const [activeOrdersCount, setActiveOrdersCount] = useState(0);
  const [inventoryAlertsCount, setInventoryAlertsCount] = useState(0);

  // Cargar contadores iniciales de Producción e Inventario al iniciar sesión
  useEffect(() => {
    const fetchInitialCounts = async () => {
      try {
        // Cargar órdenes activas de producción (todas las que no estén 'Terminada')
        const ordersData = await workOrderRepository.getAll();
        const activeOrders = ordersData.filter(order => order.status !== 'Terminada').length;
        setActiveOrdersCount(activeOrders);

        // Cargar alertas de inventario
        const inventoryData = await inventoryRepository.getAll();
        const inventoryAlerts = inventoryData.filter(
          item => (item.category !== 'Máquinas' && item.quantity <= item.minStock) ||
                  (item.category === 'Máquinas' && item.status === 'PARADA')
        ).length;
        setInventoryAlertsCount(inventoryAlerts);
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
  const initials = user.name
    .replace(/^Ing\.?\s*/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase())
    .join('');

  const navButton = (item: MenuItem, compact = false) => {
    const isActive = activeTab === item.id;
    const Icon = item.icon;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setActiveTab(item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`group flex items-center gap-3 rounded-lg border text-left font-sans transition duration-200 ease-out-expo ${
          compact ? 'min-h-11 shrink-0 px-3.5 text-sm' : 'min-h-[52px] w-full px-4 text-base'
        } ${
          isActive
            ? 'border-orange-500/35 bg-gradient-to-r from-orange-500/[0.14] to-violet-500/[0.12] font-extrabold text-orange-700'
            : 'border-transparent font-semibold text-ink hover:bg-soft'
        }`}
      >
        <Icon className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span>{item.label}</span>
        {item.badge !== undefined && item.badge > 0 && (
          <span className="ml-auto min-w-6 rounded-full bg-red-600 px-2 py-0.5 text-center text-xs font-extrabold text-white">
            {item.badge}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="flex h-screen overflow-hidden bg-canvas font-sans text-ink">
      {/* MENÚ LATERAL (escritorio y tableta horizontal) */}
      <aside className="z-10 hidden w-64 shrink-0 flex-col gap-7 border-r border-line bg-white px-4 py-6 lg:flex">
        <div className="flex items-center gap-3 px-2">
          <img src={cormaLogo} alt="CORMA" className="h-auto w-12 object-contain" />
          <div className="leading-tight">
            <div className="text-lg font-extrabold tracking-tight">CORMA</div>
            <div className="text-xs font-bold tracking-[0.08em] text-muted">SISTEMA MES</div>
          </div>
        </div>

        <nav aria-label="Menú principal" className="flex flex-col gap-1.5">
          {visibleMenu.map(item => navButton(item))}
        </nav>

        <div className="mt-auto flex flex-col gap-3 border-t border-line pt-4">
          <div className="flex items-center gap-3 px-2">
            <span className="ui-avatar size-10 bg-orange-500/15 text-sm text-orange-700">{initials}</span>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-bold">{user.name}</div>
              <div className="text-xs text-muted">{user.role}</div>
            </div>
          </div>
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

      {/* CONTENIDO PRINCIPAL */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-[radial-gradient(900px_420px_at_20%_-80px,rgb(238_106_31/0.14),transparent_70%),radial-gradient(700px_380px_at_95%_0,rgb(139_92_246/0.08),transparent_70%)]">
        {/* Barra superior compacta (tableta vertical y teléfono) */}
        <div className="sticky top-0 z-20 flex flex-col gap-3 border-b border-line bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <img src={cormaLogo} alt="CORMA" className="h-auto w-9 object-contain" />
              <span className="text-base font-extrabold">CORMA MES</span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Cerrar sesión"
              className="grid size-11 place-items-center rounded-lg border border-line text-muted hover:bg-red-50 hover:text-red-700"
            >
              <LogOut className="size-5" strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
          <nav aria-label="Menú principal" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {visibleMenu.map(item => navButton(item, true))}
          </nav>
        </div>

        <header className="px-5 pb-4 pt-6 sm:px-8 sm:pt-7">
          <h1 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-[32px]">{current.title}</h1>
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
        <main className="mx-auto w-full max-w-[1640px] px-5 pb-8 sm:px-8">
          <Suspense fallback={<ViewSkeleton />}>
            {activeTab === 'DASHBOARD' && (
              <DashboardOverview onNavigateToHistorial={() => setActiveTab('HISTORIAL')} />
            )}

            {activeTab === 'PRODUCCION' && (
              <KanbanBoard
                onOrdersLoaded={(count) => setActiveOrdersCount(count)}
                userRole={user.role}
                userName={user.name}
              />
            )}

            {activeTab === 'INVENTARIO' && (
              <InventarioView
                onAlertsLoaded={(count) => setInventoryAlertsCount(count)}
                userName={user.name}
              />
            )}

            {activeTab === 'CONTROL' && <ControlView userName={user.name} />}

            {activeTab === 'RH' && <RHView userName={user.name} />}

            {activeTab === 'HISTORIAL' && <HistorialView />}
          </Suspense>
        </main>
      </div>
    </div>
  );
};
