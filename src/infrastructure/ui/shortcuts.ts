import type { CommandIntent } from './commandIntents';

/**
 * Atajos de teclado (solo escritorio).
 * - Secciones: Alt + número (⌥ en Mac). Ctrl + número no se usa porque
 *   Chrome/Edge lo reservan para cambiar de pestaña del navegador.
 * - Acciones: una sola letra con la inicial de la acción (P = prestar,
 *   N = nueva orden…), como Gmail, GitHub o Linear. Solo cuentan cuando no
 *   se está escribiendo en un campo ni hay una ventana abierta.
 * Son fijos sin importar el rol, para que la memoria muscular sea la misma
 * en todos los equipos.
 */

export type ShortcutView = 'DASHBOARD' | 'PRODUCCION' | 'INVENTARIO' | 'HISTORIAL' | 'CONTROL' | 'RH';

export const VIEW_SHORTCUTS: Record<ShortcutView, string> = {
  DASHBOARD: '1',
  PRODUCCION: '2',
  INVENTARIO: '3',
  HISTORIAL: '4',
  CONTROL: '5',
  RH: '6'
};

export interface ActionShortcut {
  /** Coincide con la clave de la acción en la búsqueda rápida */
  key: string;
  letter: string;
  /** Texto que se muestra en la lista de atajos de Ajustes */
  label: string;
  view: ShortcutView;
  adminOnly?: boolean;
  /** Acción directa: abre el modal de la vista */
  intent?: CommandIntent;
  /** Acción que pide elegir un registro: abre la búsqueda con este texto */
  refine?: string;
}

export const ACTION_SHORTCUTS: ActionShortcut[] = [
  { key: 'pdf', letter: 'e', label: 'Exportar reporte PDF', view: 'DASHBOARD', intent: { view: 'DASHBOARD', action: 'exportPdf' } },
  { key: 'new-order', letter: 'n', label: 'Crear orden de trabajo', view: 'PRODUCCION', adminOnly: true, intent: { view: 'PRODUCCION', action: 'newOrder' } },
  { key: 'loan', letter: 'p', label: 'Prestar herramienta', view: 'INVENTARIO', refine: 'prestar ' },
  { key: 'consume', letter: 'c', label: 'Consumir material', view: 'INVENTARIO', refine: 'consumir ' },
  { key: 'return', letter: 'd', label: 'Devolver préstamo', view: 'INVENTARIO', refine: 'devolver ' },
  { key: 'add-item', letter: 'r', label: 'Registrar artículo', view: 'INVENTARIO', intent: { view: 'INVENTARIO', action: 'addItem' } },
  { key: 'new-account', letter: 'u', label: 'Crear cuenta', view: 'CONTROL', intent: { view: 'CONTROL', action: 'createAccount' } },
  { key: 'edit-account', letter: 'm', label: 'Editar una cuenta', view: 'CONTROL', refine: 'editar cuenta ' },
  { key: 'drop-account', letter: 'b', label: 'Dar de baja una cuenta', view: 'CONTROL', refine: 'dar de baja ' },
  { key: 'absence', letter: 'a', label: 'Programar ausencia', view: 'RH', intent: { view: 'RH', action: 'scheduleAbsence' } },
  { key: 'records', letter: 'x', label: 'Ver expediente', view: 'RH', refine: 'expediente ' },
  { key: 'absence-history', letter: 'h', label: 'Historial de ausencias', view: 'RH', refine: 'historial de ausencias ' }
];

export const isMacPlatform = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export const viewShortcutLabel = (digit: string) => (isMacPlatform() ? `⌥${digit}` : `Alt ${digit}`);
export const actionShortcutLabel = (letter: string) => letter.toUpperCase();

/** Número presionado (fila superior o teclado numérico), sin depender del idioma del teclado */
export const digitFromEvent = (e: KeyboardEvent): string | null => {
  const match = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
  return match ? match[1] : null;
};

/** Verdadero si el usuario está escribiendo o hay una ventana (modal) abierta */
export const isTypingOrModalOpen = (e: KeyboardEvent): boolean => {
  const el = e.target as HTMLElement | null;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return true;
  // Los modales y el menú lateral móvil usan una capa fija a pantalla completa
  return !!document.querySelector('.fixed.inset-0:not([aria-hidden="true"])');
};
