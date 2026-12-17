import { useRef, type ReactNode } from 'react';
import { useSlidingIndicator } from './Motion';

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Contador opcional junto a la etiqueta */
  count?: number;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  /** Nombre del grupo para lectores de pantalla */
  ariaLabel: string;
  /** "tab" cuando cambia el contenido de abajo; "radio" cuando es un filtro */
  role?: 'tab' | 'radio';
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Selector de opciones (switch) con una pastilla blanca que se desliza y se
 * estira entre opciones, como los botones de vidrio líquido de iPhone.
 * Con "reducir movimiento" la pastilla cambia de lugar sin animación.
 */
export const SegmentedControl = <T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  role = 'tab',
  size = 'sm',
  className = ''
}: SegmentedControlProps<T>) => {
  const groupRef = useRef<HTMLDivElement>(null);
  const thumbRef = useSlidingIndicator(groupRef, '[data-selected="true"]', [value, options.length], 'x');
  const isTab = role === 'tab';

  return (
    <div
      ref={groupRef}
      role={isTab ? 'tablist' : 'radiogroup'}
      aria-label={ariaLabel}
      className={`ui-liquid-segment ${size === 'md' ? 'ui-liquid-segment--md' : ''} ${className}`}
    >
      <span ref={thumbRef} className="ui-liquid-thumb" aria-hidden="true" />
      {options.map(option => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role={isTab ? 'tab' : 'radio'}
            aria-selected={isTab ? selected : undefined}
            aria-checked={isTab ? undefined : selected}
            data-selected={selected}
            onClick={() => onChange(option.value)}
            className="ui-liquid-option"
          >
            {option.label}
            {option.count !== undefined && <span className="ui-liquid-count">{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
};
