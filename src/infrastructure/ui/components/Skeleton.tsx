/**
 * Esqueletos de carga: muestran la forma del contenido mientras llegan
 * los datos de Firestore, en lugar de un texto "Cargando...".
 */

interface SkeletonRowsProps {
  rows?: number;
  cols: number;
}

/** Filas fantasma para el <tbody> de una tabla (también se ven bien como tarjetas en teléfono). */
export const SkeletonRows = ({ rows = 5, cols }: SkeletonRowsProps) => (
  <>
    {Array.from({ length: rows }, (_, r) => (
      <tr key={r} aria-hidden="true" className="border-b border-line">
        {Array.from({ length: cols }, (_, c) => (
          <td key={c} className="p-2.5" data-wide={c === 1 ? true : undefined}>
            <div
              className="ui-skeleton h-3.5"
              style={{ width: `${55 + ((r * 7 + c * 13) % 40)}%` }}
            />
          </td>
        ))}
      </tr>
    ))}
  </>
);

interface SkeletonCardsProps {
  count?: number;
  className?: string;
}

/** Tarjetas fantasma (columnas del Kanban, listas de empleados, etc.). */
export const SkeletonCards = ({ count = 3, className = '' }: SkeletonCardsProps) => (
  <div className={`flex flex-col gap-3 ${className}`} aria-hidden="true">
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="rounded-xl border border-line bg-white p-4">
        <div className="ui-skeleton mb-2.5 h-4 w-3/4" />
        <div className="ui-skeleton mb-2 h-3 w-full" />
        <div className="ui-skeleton mb-3.5 h-3 w-2/3" />
        <div className="flex items-center justify-between border-t border-line pt-2.5">
          <div className="ui-skeleton h-5 w-16 rounded-full" />
          <div className="ui-skeleton h-3.5 w-20" />
        </div>
      </div>
    ))}
  </div>
);

/** Texto accesible para lectores de pantalla mientras se muestran los esqueletos. */
export const LoadingLabel = ({ text = 'Cargando datos' }: { text?: string }) => (
  <span className="sr-only" role="status">
    {text}
  </span>
);
