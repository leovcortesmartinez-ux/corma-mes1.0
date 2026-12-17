import type { ReactNode } from 'react';

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

/**
 * Interruptor de encendido/apagado. La perilla se estira al presionar y se
 * desliza con rebote (morph líquido), igual que los selectores de opciones.
 * Toda la fila se puede tocar: más fácil con guantes o en tableta.
 */
export const Toggle = ({ checked, onChange, label, description, icon, disabled }: ToggleProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className="ui-toggle-row flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left disabled:cursor-not-allowed disabled:opacity-55"
  >
    {icon && (
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-soft text-muted" aria-hidden="true">
        {icon}
      </span>
    )}
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-bold text-ink">{label}</span>
      {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
    </span>
    <span className="ui-toggle" data-checked={checked} aria-hidden="true">
      <span className="ui-toggle-thumb" />
    </span>
  </button>
);
