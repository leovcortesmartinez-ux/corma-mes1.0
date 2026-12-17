import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Retraso escalonado para listas: 35 ms por elemento, tope de 420 ms */
export const revealDelay = (index: number, step = 35, max = 420): CSSProperties =>
  ({ '--reveal-delay': `${Math.min(index * step, max)}ms` }) as CSSProperties;

/**
 * Número que cuenta desde 0 (o desde su valor anterior) hasta el valor real.
 * Con "reducir movimiento" activado muestra el valor final de inmediato.
 */
export const CountUp = ({ value, duration = 900, suffix = '' }: { value: number; duration?: number; suffix?: string }) => {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0));
  const fromRef = useRef(shown);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(value);
      fromRef.current = value;
      return;
    }
    const from = fromRef.current;
    if (from === value) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = from + (value - from) * eased;
      setShown(t < 1 ? current : value);
      fromRef.current = t < 1 ? current : value;
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  const decimals = Number.isInteger(value) ? 0 : 1;
  return (
    <span className="tabular-nums">
      {shown.toFixed(decimals)}
      {suffix}
    </span>
  );
};

/**
 * Verdadero un cuadro después de montar: sirve para que barras y medidores
 * arranquen en cero y crezcan con transición hasta su valor real.
 */
export const useMountedFlag = (trigger: unknown = null) => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setReady(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [trigger]);
  return ready;
};

/** Barra horizontal que crece desde 0 hasta `percent` al aparecer */
export const GrowBar = ({ percent, className = '' }: { percent: number; className?: string }) => {
  const ready = useMountedFlag();
  return <div className={`ui-grow h-full ${className}`} style={{ width: `${ready ? percent : 0}%` }} />;
};

/**
 * Contenido plegable en teléfono con animación (filas de cuadrícula 1fr ↔ 0fr).
 * Desde tableta no envuelve nada (display: contents) y se ve siempre.
 */
export const MobileCollapse = ({
  open,
  className = '',
  outerClassName = '',
  children
}: {
  open: boolean;
  className?: string;
  /** Clases del contenedor externo (p. ej. col-span-2 si vive dentro de un grid). */
  outerClassName?: string;
  children: ReactNode;
}) => (
  <div
    className={`grid transition-[grid-template-rows,opacity] duration-500 ease-out-expo motion-reduce:transition-none sm:contents ${outerClassName} ${
      open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] max-sm:pointer-events-none max-sm:opacity-0'
    }`}
  >
    <div className="min-h-0 overflow-hidden sm:contents">
      <div className={`sm:contents ${className}`}>{children}</div>
    </div>
  </div>
);

/**
 * Contenedor flotante (sticky) para las barras plegables del teléfono.
 * Reserva siempre la misma altura en la página, así que al encogerse o
 * crecer la barra la lista de abajo no brinca: la barra se anima encima.
 * - reserveOpen: reserva el alto de la barra abierta (Inventario, que
 *   arranca abierta). Si es falso reserva el alto plegado y al abrirse la
 *   barra se despliega por encima del contenido (Producción).
 * El contenedor es transparente y deja pasar los toques al contenido.
 */
export const FloatingBarSlot = ({
  open,
  reserveOpen,
  className = '',
  children
}: {
  open: boolean;
  reserveOpen: boolean;
  className?: string;
  children: ReactNode;
}) => {
  const innerRef = useRef<HTMLDivElement>(null);
  const [reserved, setReserved] = useState<number | null>(null);

  useEffect(() => {
    const el = innerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // Solo se mide en el estado que se reserva y cuando no está animando
      if (open !== reserveOpen) return;
      const h = el.getBoundingClientRect().height;
      // Abierta: se queda con la mayor (no encoge mientras crece la animación).
      // Plegada: con la menor (no crece mientras se encoge).
      setReserved(prev => (prev === null ? h : reserveOpen ? Math.max(prev, h) : Math.min(prev, h)));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [open, reserveOpen]);

  return (
    <div
      className={`max-sm:pointer-events-none max-sm:h-[var(--bar-slot-h)] ${className}`}
      style={reserved ? ({ '--bar-slot-h': `${reserved}px` } as CSSProperties) : undefined}
    >
      <div ref={innerRef} className="max-sm:pointer-events-auto">
        {children}
      </div>
    </div>
  );
};

/**
 * Pestaña activa del menú: una pieza que se desliza hasta el botón elegido.
 * Mientras viaja se estira para cubrir el botón de origen y el de destino
 * y luego se encoge sobre el nuevo (efecto "líquido").
 * - navRef: contenedor con position: relative que tiene los botones.
 * - activeSelector: selector del botón activo dentro del contenedor.
 * - watch: valores que cambian la posición (pestaña activa, menú colapsado…).
 */
export const useSlidingIndicator = (
  navRef: RefObject<HTMLElement | null>,
  activeSelector: string,
  watch: unknown[]
) => {
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const lastRef = useRef<{ top: number; height: number } | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (!nav || !indicator) return;

    const place = (animate: boolean) => {
      const target = nav.querySelector<HTMLElement>(activeSelector);
      if (!target) {
        indicator.style.opacity = '0';
        lastRef.current = null;
        return;
      }
      const next = { top: target.offsetTop, height: target.offsetHeight };
      const prev = lastRef.current;
      indicator.style.opacity = '1';
      indicator.style.transform = `translateY(${next.top}px)`;
      indicator.style.height = `${next.height}px`;
      lastRef.current = next;
      if (!animate || !prev || (prev.top === next.top && prev.height === next.height)) return;
      if (prefersReducedMotion() || typeof indicator.animate !== 'function') return;

      const spanTop = Math.min(prev.top, next.top);
      const spanBottom = Math.max(prev.top + prev.height, next.top + next.height);
      indicator.getAnimations().forEach(a => a.cancel());
      indicator.animate(
        [
          { transform: `translateY(${prev.top}px)`, height: `${prev.height}px` },
          {
            transform: `translateY(${next.top > prev.top ? prev.top : spanTop}px)`,
            height: `${(spanBottom - spanTop) * 0.82}px`,
            offset: 0.4
          },
          { transform: `translateY(${next.top}px)`, height: `${next.height}px` }
        ],
        { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
    };

    place(true);

    // Si cambia el tamaño del menú (colapsar, contadores, fuentes) se reacomoda sin animar
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(nav);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, watch);

  return indicatorRef;
};

/**
 * La sección nueva "sale" del botón que se tocó: el contenido se descubre
 * con un círculo que crece desde la altura de ese botón (borde izquierdo).
 * Solo anima clip-path y opacidad, y al terminar no deja estilos puestos
 * (las ventanas emergentes de la vista no quedan recortadas).
 */
export const revealFromPoint = (el: HTMLElement | null, clientY: number) => {
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return;
  const rect = el.getBoundingClientRect();
  const y = Math.max(0, Math.min(rect.height, clientY - rect.top));
  const radius = Math.hypot(rect.width, Math.max(y, rect.height - y)) + 40;
  el.animate(
    [
      { clipPath: `circle(24px at 0px ${y}px)`, opacity: 0.5 },
      { clipPath: `circle(${radius}px at 0px ${y}px)`, opacity: 1 }
    ],
    // Arranque suave para que se aprecie el círculo saliendo del botón
    { duration: 620, easing: 'cubic-bezier(0.55, 0, 0.25, 1)' }
  );
};
