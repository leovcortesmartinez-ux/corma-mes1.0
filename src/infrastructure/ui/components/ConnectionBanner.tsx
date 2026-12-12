import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface ConnectionBannerProps {
  /** Si se indica, al recuperar la red se ofrece "Actualizar datos". */
  onReconnect?: () => void;
}

/**
 * Aviso persistente cuando la tableta pierde la red del taller y aviso
 * breve cuando se recupera. Se muestra abajo para no tapar los botones
 * de acción de la parte superior.
 */
export const ConnectionBanner = ({ onReconnect }: ConnectionBannerProps) => {
  const isOnline = useOnlineStatus();
  const [showRestored, setShowRestored] = useState(false);
  const wasOffline = useRef(false);

  useEffect(() => {
    if (!isOnline) {
      wasOffline.current = true;
      setShowRestored(false);
      return;
    }
    if (wasOffline.current) {
      wasOffline.current = false;
      setShowRestored(true);
      const timer = window.setTimeout(() => setShowRestored(false), 8000);
      return () => window.clearTimeout(timer);
    }
  }, [isOnline]);

  if (isOnline && !showRestored) return null;

  if (!isOnline) {
    return (
      <div
        role="alert"
        className="no-print fixed inset-x-3 bottom-3 z-[180] mx-auto flex max-w-xl items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 shadow-lg animate-scaleUp sm:bottom-5"
      >
        <span className="relative mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-amber-500/15">
          <WifiOff className="size-[18px] text-amber-700" strokeWidth={2.2} aria-hidden="true" />
          <span className="absolute -right-0.5 -top-0.5 size-2.5 animate-ping rounded-full bg-amber-500" aria-hidden="true" />
        </span>
        <div className="min-w-0 text-sm">
          <p className="font-extrabold">Sin conexión con el servidor</p>
          <p className="font-medium">
            Revisa el Wi-Fi del taller. Evita registrar préstamos o mover órdenes hasta que regrese la conexión.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="no-print fixed inset-x-3 bottom-3 z-[180] mx-auto flex max-w-xl items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900 shadow-lg animate-scaleUp sm:bottom-5"
    >
      <Wifi className="size-5 shrink-0 text-emerald-600" strokeWidth={2.2} aria-hidden="true" />
      <p className="flex-1 text-sm font-extrabold">Conexión restablecida</p>
      {onReconnect && (
        <button
          type="button"
          onClick={() => {
            setShowRestored(false);
            onReconnect();
          }}
          className="ui-btn-ghost min-h-10 border-emerald-200 text-emerald-800"
        >
          <RefreshCw className="size-4" strokeWidth={2.2} aria-hidden="true" />
          Actualizar datos
        </button>
      )}
    </div>
  );
};
