import { CircleAlert, CircleCheck } from 'lucide-react';

export interface ToastData {
  message: string;
  type: 'error' | 'success';
}

/**
 * Aviso flotante de confirmación o error. Mantiene la misma posición que
 * usaban las vistas, pero con ícono, contraste alto y anuncio accesible.
 */
export const ToastBanner = ({ toast }: { toast: ToastData | null }) => {
  if (!toast) return null;
  const isError = toast.type === 'error';
  const Icon = isError ? CircleAlert : CircleCheck;

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={`fixed left-1/2 top-4 z-[200] flex w-[min(92vw,520px)] -translate-x-1/2 items-start gap-3 rounded-xl border px-4 py-3 shadow-lg animate-scaleUp sm:top-6 ${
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
        <p className="break-words text-sm font-medium">{toast.message}</p>
      </div>
    </div>
  );
};
