import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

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
