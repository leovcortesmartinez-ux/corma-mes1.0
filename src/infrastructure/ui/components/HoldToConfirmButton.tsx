import { useEffect, useRef, useState, type ReactNode } from 'react';

interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  disabled?: boolean;
  /** Milisegundos que hay que mantener presionado en pantallas táctiles. */
  holdMs?: number;
  className: string;
  /** Color de la barra de progreso mientras se mantiene presionado. */
  progressClassName?: string;
  title?: string;
  children: ReactNode;
}

/**
 * Botón a prueba de toques accidentales para tableta:
 * - Con el dedo o lápiz hay que MANTENER PRESIONADO (barra de progreso).
 *   Un toque rápido no hace nada y muestra la indicación.
 * - Con mouse o teclado funciona como un clic normal (oficina).
 */
export const HoldToConfirmButton = ({
  onConfirm,
  disabled = false,
  holdMs = 650,
  className,
  progressClassName = 'bg-orange-500/25',
  title,
  children
}: HoldToConfirmButtonProps) => {
  const [isHolding, setIsHolding] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const timerRef = useRef<number | null>(null);
  const hintRef = useRef<number | null>(null);
  const pointerTypeRef = useRef<string>('mouse');
  const firedRef = useRef(false);

  const clearTimers = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  useEffect(
    () => () => {
      clearTimers();
      if (hintRef.current !== null) window.clearTimeout(hintRef.current);
    },
    []
  );

  const flashHint = () => {
    setShowHint(true);
    if (hintRef.current !== null) window.clearTimeout(hintRef.current);
    hintRef.current = window.setTimeout(() => setShowHint(false), 1600);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    pointerTypeRef.current = e.pointerType;
    if (disabled || e.pointerType === 'mouse') return;
    firedRef.current = false;
    setIsHolding(true);
    clearTimers();
    timerRef.current = window.setTimeout(() => {
      firedRef.current = true;
      setIsHolding(false);
      if (navigator.vibrate) navigator.vibrate(30);
      onConfirm();
    }, holdMs);
  };

  const cancelHold = () => {
    if (pointerTypeRef.current === 'mouse') return;
    if (isHolding && !firedRef.current) flashHint();
    clearTimers();
    setIsHolding(false);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    // Los toques se resuelven con "mantener presionado"; el clic que genera
    // el navegador al soltar el dedo se ignora. detail === 0 = teclado.
    if (e.detail !== 0 && pointerTypeRef.current !== 'mouse') return;
    if (!disabled) onConfirm();
  };

  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onPointerDown={handlePointerDown}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={() => {
        pointerTypeRef.current = 'mouse';
      }}
      onContextMenu={e => e.preventDefault()}
      onClick={handleClick}
      className={`relative overflow-hidden select-none [touch-action:manipulation] [-webkit-touch-callout:none] ${className}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-0 ${progressClassName}`}
        style={{
          width: isHolding ? '100%' : '0%',
          transition: isHolding ? `width ${holdMs}ms linear` : 'width 120ms ease-out'
        }}
      />
      <span className="relative inline-flex items-center gap-2">{children}</span>
      {showHint && (
        <span
          role="status"
          className="absolute inset-0 grid place-items-center bg-ink/90 px-2 text-xs font-extrabold text-white animate-fadeIn"
        >
          Mantén presionado
        </span>
      )}
    </button>
  );
};
