import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';

/**
 * Botón "Cerrar" (X) para cualquier ventana emergente.
 * Todas las ventanas de la app se cierran al tocar la capa oscura de fondo;
 * este botón simula ese mismo toque, así usa la lógica de cierre de cada
 * ventana sin duplicarla (si una ventana no se deja cerrar mientras guarda,
 * el botón tampoco la cierra). Pensado sobre todo para teléfono, donde no hay Esc.
 *
 * La X va dentro de una barra fija (sticky) de altura cero: al desplazarse
 * dentro de una ventana larga, la X se queda siempre visible arriba a la derecha.
 * La barra anula el relleno (padding) de la ventana con márgenes negativos para
 * pegarse al borde real, sin mover el resto del contenido.
 */
export const ModalCloseButton = ({ label = 'Cerrar ventana' }: { label?: string }) => {
  const barRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const panel = bar?.parentElement;
    if (!bar || !panel) return;
    const fit = () => {
      const cs = getComputedStyle(panel);
      const top = parseFloat(cs.paddingTop) || 0;
      // En contenedores con scroll, "sticky" mide desde dentro del relleno:
      // top negativo lo pega al borde real de la ventana.
      bar.style.top = `${-top}px`;
      bar.style.marginTop = `${-top}px`;
      bar.style.marginBottom = `${top}px`;
      bar.style.marginLeft = `${-(parseFloat(cs.paddingLeft) || 0)}px`;
      bar.style.marginRight = `${-(parseFloat(cs.paddingRight) || 0)}px`;
    };
    fit();
    // El relleno cambia entre teléfono y computadora (p. ej. p-5 sm:p-7)
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  return (
    <div ref={barRef} data-modal-close-bar className="sticky top-0 z-20 flow-root h-0 shrink-0">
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
        className="absolute right-2.5 top-2.5 grid size-10 place-items-center rounded-full bg-white/90 text-slate-500 shadow-sm shadow-black/5 backdrop-blur-sm transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50"
      >
        <X className="size-5" strokeWidth={2.2} aria-hidden="true" />
      </button>
    </div>
  );
};
