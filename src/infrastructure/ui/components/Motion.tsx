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
 * Pieza "líquida" que marca la opción activa (pestaña del menú o botón de un
 * selector). Al cambiar de opción viaja hasta la nueva: en el camino se
 * estira para cubrir ambas, se aplasta un poco en el otro eje y se asienta
 * con un pequeño rebote, como los botones de vidrio líquido de iPhone.
 * - containerRef: contenedor con position: relative que tiene las opciones.
 * - activeSelector: selector de la opción activa dentro del contenedor.
 * - watch: valores que cambian la posición (opción activa, menú colapsado…).
 * - axis: "y" para listas verticales (menú), "x" para selectores horizontales.
 */
export const useSlidingIndicator = (
  containerRef: RefObject<HTMLElement | null>,
  activeSelector: string,
  watch: unknown[],
  axis: 'x' | 'y' = 'y'
) => {
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const lastRef = useRef<{ start: number; size: number; cross: number; crossSize: number } | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const indicator = indicatorRef.current;
    if (!container || !indicator) return;

    const frame = (start: number, size: number, extra = '') =>
      axis === 'y'
        ? { transform: `translateY(${start}px)${extra}`, height: `${size}px` }
        : { transform: `translateX(${start}px)${extra}`, width: `${size}px` };

    const place = (animate: boolean) => {
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (!target) {
        indicator.style.opacity = '0';
        lastRef.current = null;
        return;
      }
      // Oculto (p. ej. el menú del teléfono en computadora): se acomoda al mostrarse
      if (target.offsetWidth === 0) return;
      const next =
        axis === 'y'
          ? { start: target.offsetTop, size: target.offsetHeight, cross: 0, crossSize: 0 }
          : { start: target.offsetLeft, size: target.offsetWidth, cross: target.offsetTop, crossSize: target.offsetHeight };
      const prev = lastRef.current;
      indicator.style.opacity = '1';
      const f = frame(next.start, next.size);
      indicator.style.transform = f.transform;
      if (axis === 'y') indicator.style.height = `${next.size}px`;
      else {
        indicator.style.width = `${next.size}px`;
        indicator.style.top = `${next.cross}px`;
        indicator.style.height = `${next.crossSize}px`;
      }
      lastRef.current = next;
      if (!animate || !prev || (prev.start === next.start && prev.size === next.size)) return;
      if (prefersReducedMotion() || typeof indicator.animate !== 'function') return;

      const lo = Math.min(prev.start, next.start);
      const hi = Math.max(prev.start + prev.size, next.start + next.size);
      const forward = next.start > prev.start;
      const stretch = (hi - lo) * 0.78;
      // Se estira desde el lado de origen y se adelanta un poco al llegar
      const midStart = forward ? prev.start : hi - stretch;
      const overshoot = forward ? 4 : -4;
      const squash = axis === 'x' ? ' scaleY(0.86)' : '';
      indicator.getAnimations().forEach(a => a.cancel());
      indicator.animate(
        [
          { ...frame(prev.start, prev.size, axis === 'x' ? ' scaleY(1)' : ''), offset: 0 },
          { ...frame(midStart, stretch, squash), offset: 0.38 },
          { ...frame(next.start + overshoot, next.size, axis === 'x' ? ' scaleY(1.04)' : ''), offset: 0.72 },
          { ...frame(next.start, next.size, axis === 'x' ? ' scaleY(1)' : ''), offset: 1 }
        ],
        { duration: 560, easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)' }
      );
    };

    place(true);

    // Si cambia el tamaño (colapsar el menú, contadores, fuentes) se reacomoda sin animar
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(container);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, watch);

  return indicatorRef;
};

/**
 * Efecto "dock" del menú: el botón bajo el cursor crece y los vecinos crecen
 * menos según la distancia; los lejanos se encogen un poco. Además una burbuja
 * de vidrio sigue al cursor y se pega al botón más cercano.
 * Cada botón debe tener data-dock-item y usar la variable --dock-scale.
 * Solo con ratón o lápiz (en pantallas táctiles no hay "pasar por encima").
 */
export const useDockMagnify = (
  containerRef: RefObject<HTMLElement | null>,
  options: { maxScale: number; minScale: number; range: number },
  watch: unknown[] = []
) => {
  const bubbleRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let frameId = 0;
    let pointerY: number | null = null;

    const items = () => Array.from(container.querySelectorAll<HTMLElement>('[data-dock-item]'));

    const apply = () => {
      frameId = 0;
      const bubble = bubbleRef.current;
      const list = items();
      if (pointerY === null) {
        list.forEach(el => el.style.setProperty('--dock-scale', '1'));
        if (bubble) bubble.style.opacity = '0';
        return;
      }
      const rect = container.getBoundingClientRect();
      const y = pointerY - rect.top;
      let closest: HTMLElement | null = null;
      let closestDistance = Infinity;
      list.forEach(el => {
        const center = el.offsetTop + el.offsetHeight / 2;
        const distance = Math.abs(y - center);
        // Campana suave: 1 bajo el cursor, 0 a partir de "range"
        const t = Math.max(0, 1 - distance / options.range);
        const bell = t * t * (3 - 2 * t);
        const scale = options.minScale + (options.maxScale - options.minScale) * bell;
        el.style.setProperty('--dock-scale', scale.toFixed(3));
        if (distance < closestDistance) {
          closestDistance = distance;
          closest = el;
        }
      });
      const target = closest as HTMLElement | null;
      if (bubble && target) {
        const isActive = target.getAttribute('aria-current') === 'page';
        const scale = target.style.getPropertyValue('--dock-scale') || '1';
        bubble.style.height = `${target.offsetHeight}px`;
        bubble.style.transform = `translateY(${target.offsetTop}px) scale(${scale})`;
        bubble.style.opacity = isActive ? '0' : '1';
      }
    };

    const schedule = () => {
      if (!frameId) frameId = requestAnimationFrame(apply);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || prefersReducedMotion()) return;
      pointerY = e.clientY;
      schedule();
    };
    const onLeave = () => {
      pointerY = null;
      schedule();
    };

    container.addEventListener('pointermove', onMove);
    container.addEventListener('pointerleave', onLeave);
    return () => {
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerleave', onLeave);
      if (frameId) cancelAnimationFrame(frameId);
      items().forEach(el => el.style.removeProperty('--dock-scale'));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, watch);

  return bubbleRef;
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
