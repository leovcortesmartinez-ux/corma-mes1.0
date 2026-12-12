import { useEffect } from 'react';

/**
 * Esc cierra la ventana (modal) que está hasta arriba en cualquier vista.
 * Todas las ventanas de la app usan una capa fija a pantalla completa que ya
 * se cierra al tocar fuera; aquí se simula ese mismo toque sobre la capa,
 * así que se usa la lógica de cierre de cada ventana sin tocarla (si una
 * ventana no se deja cerrar mientras guarda, tampoco se cierra con Esc).
 */
export const useEscapeClosesModals = () => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // La búsqueda rápida y otros componentes que ya manejan Esc lo marcan
      if (e.key !== 'Escape' || e.defaultPrevented) return;

      const overlays = Array.from(
        document.querySelectorAll<HTMLElement>('.fixed.inset-0:not([aria-hidden="true"]):not([data-esc-ignore])')
      );
      if (overlays.length === 0) return;

      // La de mayor z-index; a igual z-index, la última en el documento
      const zOf = (el: HTMLElement) => Number.parseInt(getComputedStyle(el).zIndex, 10) || 0;
      const top = overlays.reduce((best, el) => (zOf(el) >= zOf(best) ? el : best));

      e.preventDefault();
      top.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
};
