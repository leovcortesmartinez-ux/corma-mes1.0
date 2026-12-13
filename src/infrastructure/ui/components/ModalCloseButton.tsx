import { X } from 'lucide-react';

/**
 * Botón "Cerrar" (X) para cualquier ventana emergente.
 * Todas las ventanas de la app se cierran al tocar la capa oscura de fondo;
 * este botón simula ese mismo toque, así usa la lógica de cierre de cada
 * ventana sin duplicarla (si una ventana no se deja cerrar mientras guarda,
 * el botón tampoco la cierra). Pensado sobre todo para teléfono, donde no hay Esc.
 */
export const ModalCloseButton = ({ label = 'Cerrar ventana' }: { label?: string }) => (
  <button
    type="button"
    aria-label={label}
    data-modal-close
    title={label}
    onClick={e => {
      e.stopPropagation();
      const overlay = e.currentTarget.closest<HTMLElement>('.fixed.inset-0');
      overlay?.click();
    }}
    className="absolute right-2.5 top-2.5 z-20 grid size-10 place-items-center rounded-full bg-white/90 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50"
  >
    <X className="size-5" strokeWidth={2.2} aria-hidden="true" />
  </button>
);
