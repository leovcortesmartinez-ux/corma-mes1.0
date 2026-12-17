import type { ComponentType, ReactNode } from 'react';
import type { LucideProps } from 'lucide-react';

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
  icon?: ComponentType<LucideProps>;
  variant?: 'brand' | 'ghost';
}

interface EmptyStateProps {
  icon: ComponentType<LucideProps>;
  title: string;
  description?: ReactNode;
  actions?: EmptyStateAction[];
  tone?: 'neutral' | 'error';
  compact?: boolean;
  /** 'tight': mismo acomodo (ícono arriba, texto y botón abajo) pero más bajo, para paneles chicos */
  layout?: 'stack' | 'tight';
  className?: string;
}

/**
 * Estado vacío con ícono, explicación corta y botones de acción directa.
 * Se usa cuando no hay órdenes, préstamos o registros, y también para
 * errores de carga (tone="error") con botón de reintentar.
 */
export const EmptyState = ({
  icon: Icon,
  title,
  description,
  actions = [],
  tone = 'neutral',
  compact = false,
  layout = 'stack',
  className = ''
}: EmptyStateProps) => {
  const tight = layout === 'tight';
  const iconTone =
    tone === 'error'
      ? 'bg-red-50 text-red-600 ring-red-100'
      : 'bg-orange-50 text-orange-600 ring-orange-100';

  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      className={`flex flex-col items-center justify-center text-center ${
        tight
          ? 'gap-1.5 px-4 pb-2 pt-3.5'
          : compact ? 'gap-2 px-4 py-6' : 'gap-3 px-6 py-10 sm:py-14'
      } ${className}`}
    >
      <span
        className={`grid shrink-0 place-items-center rounded-2xl ${tight ? 'size-9 ring-4' : 'ring-8'} ${iconTone} ${tight ? '' : compact ? 'size-11' : 'size-14'}`}
        aria-hidden="true"
      >
        <Icon className={compact ? 'size-5' : 'size-6'} strokeWidth={1.9} />
      </span>
      <div className={tight ? 'max-w-3xl' : 'max-w-sm'}>
        <p className={`font-extrabold text-ink ${compact ? 'text-sm' : 'text-base sm:text-lg'}`}>{title}</p>
        {description && (
          <p className={`mt-1 text-muted ${compact ? 'text-xs' : 'text-sm'}`}>{description}</p>
        )}
      </div>
      {actions.length > 0 && (
        <div className={`flex flex-wrap items-center justify-center gap-2 ${tight ? 'mt-0.5' : 'mt-1'}`}>
          {actions.map(action => {
            const ActionIcon = action.icon;
            return (
              <button
                key={action.label}
                type="button"
                onClick={action.onClick}
                className={`${action.variant === 'ghost' ? 'ui-btn-ghost' : 'ui-btn-brand'} ${tight ? 'min-h-9 py-1.5' : ''}`}
              >
                {ActionIcon && <ActionIcon className="size-[18px]" strokeWidth={2} aria-hidden="true" />}
                {action.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
