/** Iniciales de un nombre (sin "Ing.") para cuando no hay foto */
export const initialsOf = (name: string) =>
  name
    .replace(/^Ing\.?\s*/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase())
    .join('') || '?';

interface AvatarProps {
  name: string;
  photo?: string;
  /** Tamaño y texto, ej. "size-10 text-sm" */
  className?: string;
}

/** Foto de perfil redonda; si la persona no tiene foto, sus iniciales. */
export const Avatar = ({ name, photo, className = 'size-10 text-sm' }: AvatarProps) =>
  photo ? (
    <img
      src={photo}
      alt=""
      draggable={false}
      className={`ui-avatar shrink-0 rounded-full object-cover ring-1 ring-line ${className}`}
    />
  ) : (
    <span className={`ui-avatar bg-orange-500/15 text-orange-700 ${className}`} aria-hidden="true">
      {initialsOf(name)}
    </span>
  );
