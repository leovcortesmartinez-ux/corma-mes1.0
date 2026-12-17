import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Camera, ImagePlus, Minus, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Avatar } from './Avatar';
import {
  loadImageFile,
  removeProfilePhoto,
  renderCroppedPhoto,
  saveProfilePhoto,
  useProfilePhotos
} from '../../services/profilePhotos';
import { useSubmitLock } from '../hooks/useSubmitLock';

const FRAME = 232;
const MAX_ZOOM = 4;

interface ProfilePhotoEditorProps {
  userId: string;
  name: string;
}

/**
 * Foto de perfil en Ajustes: elegir (o tomar con la cámara del teléfono),
 * acomodar arrastrando, acercar con la barra o la rueda del ratón, y guardar.
 */
export const ProfilePhotoEditor = ({ userId, name }: ProfilePhotoEditorProps) => {
  const { photoFor } = useProfilePhotos();
  const current = photoFor(userId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; ox: number; oy: number } | null>(null);
  const { isSubmitting, runLocked } = useSubmitLock();

  // Libera la imagen temporal al terminar
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.src); }, [image]);

  /** La foto siempre cubre todo el círculo: no se puede arrastrar fuera */
  const clamp = (next: { x: number; y: number }, z = zoom, img = image) => {
    if (!img) return next;
    const scale = (FRAME / Math.min(img.naturalWidth, img.naturalHeight)) * z;
    const maxX = Math.max(0, (img.naturalWidth * scale - FRAME) / 2);
    const maxY = Math.max(0, (img.naturalHeight * scale - FRAME) / 2);
    return { x: Math.min(maxX, Math.max(-maxX, next.x)), y: Math.min(maxY, Math.max(-maxY, next.y)) };
  };

  const changeZoom = (z: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(1, z));
    setZoom(next);
    setOffset(o => clamp(o, next));
  };

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMessage(null);
    loadImageFile(file)
      .then(img => {
        setImage(img);
        setZoom(1);
        setOffset({ x: 0, y: 0 });
      })
      .catch(error => setMessage({ type: 'error', text: error instanceof Error ? error.message : 'No se pudo abrir la imagen.' }));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setOffset(clamp({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }));
  };
  const endDrag = () => { drag.current = null; };

  // Rueda del ratón = acercar/alejar (sin desplazar la ventana de Ajustes)
  const frameRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  const changeZoomRef = useRef(changeZoom);
  useEffect(() => {
    zoomRef.current = zoom;
    changeZoomRef.current = changeZoom;
  });
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const onWheel = (e: globalThis.WheelEvent) => {
      e.preventDefault();
      changeZoomRef.current(zoomRef.current - e.deltaY * 0.0015);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [image]);

  const save = () =>
    void runLocked(async () => {
      if (!image) return;
      try {
        const photo = renderCroppedPhoto(image, zoom, offset, FRAME);
        await saveProfilePhoto(userId, name, photo);
        setImage(null);
        setMessage({ type: 'ok', text: 'Foto guardada. Ya la ven tus compañeros.' });
      } catch (error) {
        setMessage({ type: 'error', text: error instanceof Error && error.message ? `No se pudo guardar la foto: ${error.message}` : 'No se pudo guardar la foto. Revisa la conexión.' });
      }
    });

  const remove = () =>
    void runLocked(async () => {
      try {
        await removeProfilePhoto(userId);
        setMessage({ type: 'ok', text: 'Foto quitada. Se mostrarán tus iniciales.' });
      } catch {
        setMessage({ type: 'error', text: 'No se pudo quitar la foto. Revisa la conexión.' });
      }
    });

  const scale = image ? (FRAME / Math.min(image.naturalWidth, image.naturalHeight)) * zoom : 1;

  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={pick} />

      {image ? (
        <div className="ui-swap flex flex-col items-center gap-4">
          <div
            className="ui-photo-frame relative touch-none select-none overflow-hidden rounded-2xl bg-soft"
            style={{ width: FRAME, height: FRAME }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            ref={frameRef}
            aria-label="Arrastra para acomodar la foto"
          >
            <img
              src={image.src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
              style={{
                width: image.naturalWidth * scale,
                height: image.naturalHeight * scale,
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`
              }}
            />
            {/* Máscara: fuera del círculo se ve oscurecido */}
            <span className="ui-photo-mask pointer-events-none absolute inset-0" aria-hidden="true" />
          </div>
          <p className="-mt-1 text-xs font-semibold text-muted">Arrastra para acomodar · usa la barra para acercar</p>
          <div className="flex w-full max-w-[280px] items-center gap-3">
            <button type="button" onClick={() => changeZoom(zoom - 0.25)} aria-label="Alejar" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink">
              <Minus className="size-4" aria-hidden="true" />
            </button>
            <input
              type="range"
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={zoom}
              onChange={e => changeZoom(Number(e.target.value))}
              aria-label="Acercar foto"
              className="ui-range flex-1"
              style={{ '--range-fill': `${((zoom - 1) / (MAX_ZOOM - 1)) * 100}%` } as CSSProperties}
            />
            <button type="button" onClick={() => changeZoom(zoom + 0.25)} aria-label="Acercar" className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-soft hover:text-ink">
              <Plus className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="flex w-full flex-wrap justify-end gap-2">
            <button type="button" onClick={() => inputRef.current?.click()} disabled={isSubmitting} className="ui-btn-ghost mr-auto">
              <RefreshCw className="size-4" aria-hidden="true" />
              Otra foto
            </button>
            <button type="button" onClick={() => setImage(null)} disabled={isSubmitting} className="ui-btn-ghost">
              Cancelar
            </button>
            <button type="button" onClick={save} disabled={isSubmitting} className="ui-btn-brand">
              {isSubmitting ? 'Guardando…' : 'Guardar foto'}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={name} photo={current} className="size-20 text-2xl" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-ink">{current ? 'Tu foto de perfil' : 'Sin foto todavía'}</div>
            <div className="text-xs text-muted">Se ve en el menú, en Control, en RH y en las órdenes que tienes asignadas.</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => inputRef.current?.click()} disabled={isSubmitting} className="ui-btn-brand">
                {current ? <Camera className="size-4" aria-hidden="true" /> : <ImagePlus className="size-4" aria-hidden="true" />}
                {current ? 'Cambiar foto' : 'Poner foto'}
              </button>
              {current && (
                <button type="button" onClick={remove} disabled={isSubmitting} className="ui-btn-danger">
                  <Trash2 className="size-4" aria-hidden="true" />
                  Quitar
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {message && (
        <p
          role={message.type === 'error' ? 'alert' : 'status'}
          className={`mt-3 rounded-lg px-3 py-2 text-sm font-bold ${message.type === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
};
