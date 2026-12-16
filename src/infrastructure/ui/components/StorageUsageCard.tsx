import { useEffect, useState } from 'react';
import { HardDrive, RefreshCw, TriangleAlert } from 'lucide-react';
import { FirestoreWorkOrderRepository } from '../../../adapters/repositories/FirestoreWorkOrderRepository';
import {
  ATTACHMENT_STORAGE_LIMIT_BYTES,
  formatFileSize
} from '../../../domain/entities/WorkOrderAttachment';
import { describeFirestoreError } from '../../services/firestoreErrors';

const repository = new FirestoreWorkOrderRepository();

interface Usage {
  usedBytes: number;
  files: number;
  ordersWithFiles: number;
  /** Órdenes que más espacio ocupan */
  top: { id: string; partName: string; bytes: number; files: number }[];
}

/**
 * Espacio ocupado por planos y archivos de las órdenes (Vercel Blob).
 * Se calcula sumando los tamaños registrados en cada orden de Firestore:
 * no gasta operaciones del almacén (el plan gratis solo incluye 2,000 al mes).
 */
const loadUsage = async (): Promise<Usage> => {
  const orders = await repository.getAll();
  const withFiles = orders
    .map(o => ({
      id: o.id,
      partName: o.partName,
      files: o.attachments.length,
      bytes: o.attachments.reduce((sum, a) => sum + (Number.isFinite(a.size) ? a.size : 0), 0)
    }))
    .filter(o => o.files > 0);
  return {
    usedBytes: withFiles.reduce((sum, o) => sum + o.bytes, 0),
    files: withFiles.reduce((sum, o) => sum + o.files, 0),
    ordersWithFiles: withFiles.length,
    top: [...withFiles].sort((a, b) => b.bytes - a.bytes).slice(0, 3)
  };
};

export const StorageUsageCard = () => {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = async () => {
    setIsLoading(true);
    setError(null);
    try {
      setUsage(await loadUsage());
    } catch (err) {
      setError(describeFirestoreError(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const percent = usage ? Math.min(100, (usage.usedBytes / ATTACHMENT_STORAGE_LIMIT_BYTES) * 100) : 0;
  const level = percent >= 90 ? 'critico' : percent >= 70 ? 'alerta' : 'normal';
  const barColor = level === 'critico' ? 'bg-red-600' : level === 'alerta' ? 'bg-amber-500' : 'bg-orange-500';
  const free = usage ? Math.max(0, ATTACHMENT_STORAGE_LIMIT_BYTES - usage.usedBytes) : 0;
  const shownPercent = percent > 0 && percent < 1 ? '<1' : Math.round(percent).toString();

  return (
    <section className="mb-4 shrink-0 rounded-2xl border border-line bg-white p-4 shadow-sm" onClick={e => e.stopPropagation()} aria-label="Espacio de planos y archivos">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-800">
          <HardDrive className="size-4 text-orange-600" strokeWidth={2.2} aria-hidden="true" />
          Espacio de planos y archivos
        </h2>
        <button
          type="button"
          onClick={refresh}
          disabled={isLoading}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-xs font-bold text-ink transition hover:bg-soft disabled:cursor-wait disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`size-3.5 ${isLoading ? 'animate-spin' : ''}`} strokeWidth={2.2} aria-hidden="true" />
          Actualizar
        </button>
      </div>

      {error ? (
        <p className="text-sm font-bold text-red-700">{error}</p>
      ) : !usage ? (
        <div className="h-16 animate-pulse rounded-xl bg-soft" aria-label="Calculando espacio" />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="text-2xl font-extrabold text-ink">
              {formatFileSize(usage.usedBytes)}
              <span className="ml-1.5 text-sm font-bold text-muted">de {formatFileSize(ATTACHMENT_STORAGE_LIMIT_BYTES)} ({shownPercent}%)</span>
            </p>
            <p className="text-sm text-muted">
              {usage.files} {usage.files === 1 ? 'archivo' : 'archivos'} en {usage.ordersWithFiles} {usage.ordersWithFiles === 1 ? 'orden' : 'órdenes'} · libres {formatFileSize(free)}
            </p>
          </div>
          <div
            className="mt-2 h-3 w-full overflow-hidden rounded-full bg-soft"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(percent)}
            aria-label="Espacio usado"
          >
            <div className={`h-full rounded-full transition-[width] duration-700 ${barColor}`} style={{ width: `${Math.max(percent, usage.usedBytes > 0 ? 1 : 0)}%` }} />
          </div>

          {level !== 'normal' && (
            <p className={`mt-3 flex items-start gap-2 rounded-lg p-2.5 text-sm font-bold ${level === 'critico' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
              <TriangleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              {level === 'critico'
                ? 'Espacio casi lleno. Si se rebasa 1 GB, Vercel bloquea los planos 30 días: borra archivos de órdenes viejas o cambia al plan Pro.'
                : 'Más del 70% ocupado. Considera borrar planos de órdenes ya entregadas o pasar al plan Pro de Vercel.'}
            </p>
          )}

          {usage.top.length > 0 && (
            <div className="mt-3">
              <p className="mb-1 text-xs font-extrabold uppercase tracking-wider text-muted">Órdenes que más ocupan</p>
              <ul className="space-y-1 text-sm">
                {usage.top.map(o => (
                  <li key={o.id} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 truncate"><span className="font-bold text-ink">{o.partName}</span> <span className="font-mono text-xs text-muted">{o.id}</span></span>
                    <span className="shrink-0 font-bold text-ink">{formatFileSize(o.bytes)} <span className="font-medium text-muted">· {o.files}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-3 text-xs text-muted">
            Plan gratis de Vercel: 1 GB guardado y 2,000 subidas al mes. El uso exacto también se ve en Vercel → Observability → Blob.
          </p>
        </>
      )}
    </section>
  );
};
