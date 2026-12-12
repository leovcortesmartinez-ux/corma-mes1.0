import { useEffect, useRef, useState } from 'react';

/**
 * Acciones que la búsqueda rápida (Ctrl + K) pide a una vista.
 * La paleta cambia de pestaña y deja la acción pendiente; la vista la toma
 * en cuanto terminó de cargar sus datos y abre su propio modal o flujo.
 * Las vistas siguen haciendo las escrituras con su lógica de siempre.
 */
export type CommandIntent =
  | { view: 'DASHBOARD'; action: 'exportPdf' }
  | { view: 'PRODUCCION'; action: 'newOrder' }
  | { view: 'INVENTARIO'; action: 'loan' | 'consume'; itemId: string }
  | { view: 'INVENTARIO'; action: 'return'; loanId: string }
  | { view: 'INVENTARIO'; action: 'addItem' }
  | { view: 'CONTROL'; action: 'createAccount' }
  | { view: 'CONTROL'; action: 'editAccount' | 'deactivateAccount'; userId: string }
  | { view: 'RH'; action: 'scheduleAbsence'; employeeId?: string }
  | { view: 'RH'; action: 'expediente' | 'absenceHistory'; employeeId: string };

export type CommandIntentView = CommandIntent['view'];
type IntentFor<V extends CommandIntentView> = Extract<CommandIntent, { view: V }>;

let pending: CommandIntent | null = null;
const listeners = new Set<() => void>();

/** Deja una acción pendiente y avisa a la vista que ya esté abierta. */
export const dispatchCommandIntent = (intent: CommandIntent) => {
  pending = intent;
  listeners.forEach(listener => listener());
};

/**
 * Ejecuta las acciones pendientes de esta vista cuando `ready` es verdadero
 * (por ejemplo, cuando ya se cargaron las herramientas o el personal).
 */
export const useCommandIntent = <V extends CommandIntentView>(
  view: V,
  handler: (intent: IntentFor<V>) => void,
  ready = true
) => {
  const handlerRef = useRef(handler);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    const listener = () => setTick(t => t + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!ready || !pending || pending.view !== view) return;
    const intent = pending as IntentFor<V>;
    pending = null;
    handlerRef.current(intent);
  }, [tick, ready, view]);
};
