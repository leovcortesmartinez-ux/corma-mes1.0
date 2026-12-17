import { useState } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';

export interface ToastData {
  message: string;
  type: 'error' | 'success';
}

/**
 * Aviso flotante de confirmación o error. Mantiene la misma posición que
 * usaban las vistas, pero con ícono, contraste alto y anuncio accesible.
 *
 * Entrada: baja y crece desde 0.95. Salida: sube, se encoge a 0.95 y se
 * desvanece. Las vistas siguen haciendo setToast(null); el aviso se queda
 * montado lo que dura la salida y luego se quita solo.
 */
export const ToastBanner = ({ toast }: { toast: ToastData | null }) => {
  const [shown, setShown] = useState<ToastData | null>(toast);

  // Llegó un aviso nuevo: se muestra (ajuste de estado durante el render, sin efecto)
  if (toast && toast !== shown) setShown(toast);

  if (!shown) return null;
  const closing = !toast;
  const isError = shown.type === 'error';
  const Icon = isError ? CircleAlert : CircleCheck;

  return (
    <div
      key={`${shown.type}-${shown.message}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      data-closing={closing || undefined}
      onAnimationEnd={e => {
        if (closing && e.target === e.currentTarget) setShown(null);
      }}
      className={`ui-toast fixed left-1/2 top-4 z-[200] flex w-[min(92vw,520px)] -translate-x-1/2 items-start gap-3 rounded-xl border px-4 py-3 shadow-lg sm:top-6 ${
        isError ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      }`}
    >
      <Icon
        className={`mt-0.5 size-5 shrink-0 ${isError ? 'text-red-600' : 'text-emerald-600'}`}
        strokeWidth={2.2}
        aria-hidden="true"
      />
      <div className="min-w-0">
        <p className="text-sm font-extrabold">{isError ? 'No se pudo completar' : 'Listo'}</p>
        <p className="break-words text-sm font-medium">{shown.message}</p>
      </div>
    </div>
  );
};
