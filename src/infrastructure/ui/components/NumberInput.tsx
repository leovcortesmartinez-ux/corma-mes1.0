import { useEffect, useRef, useState } from 'react';
import type { InputHTMLAttributes, KeyboardEvent } from 'react';

/**
 * Campo numérico entero que se siente natural al escribir:
 * - Se puede borrar todo (queda vacío, no un 0 que no se va).
 * - No deja ceros a la izquierda: escribir 1 muestra "1", no "01".
 * - Solo acepta dígitos; flechas ↑/↓ suben o bajan de uno en uno.
 * - Al salir del campo, si quedó vacío o fuera de rango, se acomoda al mínimo/máximo.
 * El valor que recibe la pantalla siempre es un número válido (nunca NaN).
 */

type NativeProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max'>;

interface NumberInputProps extends NativeProps {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
}

const clamp = (n: number, min?: number, max?: number) => {
  let v = n;
  if (min !== undefined) v = Math.max(min, v);
  if (max !== undefined) v = Math.min(max, v);
  return v;
};

export const NumberInput = ({ value, onValueChange, min, max, onBlur, onKeyDown, ...rest }: NumberInputProps) => {
  const [draft, setDraft] = useState(String(value));
  const lastEmitted = useRef(value);

  // Si la pantalla cambia el valor por su cuenta (p. ej. lo acota), reflejarlo
  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setDraft(String(value));
    }
  }, [value]);

  const emit = (n: number) => {
    lastEmitted.current = n;
    onValueChange(n);
  };

  const handleChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (digits === '') {
      setDraft('');
      return;
    }
    const n = Number(digits);
    // Sin ceros a la izquierda; respeta el máximo mientras se escribe
    const shown = max !== undefined && n > max ? max : n;
    setDraft(String(shown));
    emit(shown);
  };

  const normalize = () => {
    const base = draft === '' ? (min ?? 0) : Number(draft);
    const n = clamp(base, min, max);
    setDraft(String(n));
    if (n !== lastEmitted.current) emit(n);
  };

  const step = (delta: number) => {
    const current = draft === '' ? (min ?? 0) : Number(draft);
    const n = clamp(current + delta, min, max);
    setDraft(String(n));
    emit(n);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(-1); }
    else if (e.key === 'Enter') normalize();
    onKeyDown?.(e);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      aria-valuemin={min}
      aria-valuemax={max}
      value={draft}
      onChange={e => handleChange(e.target.value)}
      onBlur={e => { normalize(); onBlur?.(e); }}
      onKeyDown={handleKeyDown}
    />
  );
};
