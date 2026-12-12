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
  children
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
}) => (
  <div
    className={`grid transition-[grid-template-rows,opacity] duration-500 ease-out-expo motion-reduce:transition-none sm:contents ${
      open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] max-sm:pointer-events-none max-sm:opacity-0'
    }`}
  >
    <div className="min-h-0 overflow-hidden sm:contents">
      <div className={`sm:contents ${className}`}>{children}</div>
    </div>
  </div>
);
