import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';

interface ContextMenuProps {
  /** Punto del clic derecho (clientX / clientY) */
  x: number;
  y: number;
  children: ReactNode;
  /** z-index u otras clases extra del contenedor */
  className?: string;
  onClick?: (e: MouseEvent<HTMLDivElement>) => void;
}

const EDGE = 8;

/**
 * Menú de clic derecho con "origin awareness": crece desde el punto exacto
 * del clic (escala 0.95 → 1 en 200 ms) y sus opciones salen en cascada.
 * Si no cabe a la derecha o abajo, se voltea y crece desde esa esquina.
 * Para que la animación se repita en cada clic, usar key={`${x}-${y}`}.
 */
export const ContextMenu = ({ x, y, children, className = 'z-50', onClick }: ContextMenuProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; origin: string }>({ left: x, top: y, origin: '0% 0%' });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const flipX = x + width > window.innerWidth - EDGE;
    const flipY = y + height > window.innerHeight - EDGE;
    const left = Math.max(EDGE, flipX ? x - width : x);
    const top = Math.max(EDGE, flipY ? y - height : y);
    // El origen es el punto del clic medido dentro del menú
    setPos({ left, top, origin: `${Math.round(x - left)}px ${Math.round(y - top)}px` });
  }, [x, y]);

  return (
    <div
      ref={ref}
      className={`ui-context-menu ui-pop ${className}`}
      style={{ left: pos.left, top: pos.top, '--pop-origin': pos.origin } as CSSProperties}
      onClick={onClick}
      onContextMenu={e => e.preventDefault()}
    >
      {children}
    </div>
  );
};
