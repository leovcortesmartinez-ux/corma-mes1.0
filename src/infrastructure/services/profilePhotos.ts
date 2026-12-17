import { useEffect, useSyncExternalStore } from 'react';
import { collection, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore';
import { db } from '../database/firebase';

/**
 * Fotos de perfil.
 *
 * Cada foto se recorta y reduce en el navegador a un cuadro de 256 px (JPEG,
 * ~15-30 KB) y se guarda como texto en Firestore: profilePhotos/{uid}. Así no
 * gasta subidas del almacén de planos (Vercel Blob) y se ve al instante en
 * todos los equipos. Cada persona solo puede cambiar o quitar SU foto
 * (ver firestore.rules).
 */
const COLLECTION = 'profilePhotos';
export const PHOTO_SIZE = 256;
const MAX_CHARS = 180_000;

interface PhotoEntry {
  photo: string;
  name: string;
}

let byId = new Map<string, PhotoEntry>();
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(fn => fn());

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const snapshot = () => byId;

/** Carga todas las fotos una sola vez por visita (son pocas y ligeras). */
export const loadProfilePhotos = (): Promise<void> => {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = getDocs(collection(db, COLLECTION))
      .then(result => {
        const next = new Map<string, PhotoEntry>();
        result.docs.forEach(d => {
          const data = d.data();
          if (typeof data.photo === 'string' && data.photo.startsWith('data:image/')) {
            next.set(d.id, { photo: data.photo, name: typeof data.name === 'string' ? data.name : '' });
          }
        });
        byId = next;
        loaded = true;
        emit();
      })
      .catch(error => {
        // Sin fotos se ven las iniciales; no es un error que detenga el trabajo
        console.warn('No se pudieron cargar las fotos de perfil:', error);
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading ?? Promise.resolve();
};

/** Fotos conocidas; se actualiza sola al subir o quitar una. */
export const useProfilePhotos = () => {
  const map = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    void loadProfilePhotos();
  }, []);
  const normalize = (s: string) => s.trim().toLowerCase();
  return {
    photoFor: (userId?: string | null) => (userId ? map.get(userId)?.photo : undefined),
    /** Para listas que solo guardan el nombre (operadores de una orden) */
    photoForName: (name: string) => {
      const target = normalize(name);
      for (const entry of map.values()) if (entry.name && normalize(entry.name) === target) return entry.photo;
      return undefined;
    }
  };
};

export const saveProfilePhoto = async (userId: string, name: string, photo: string): Promise<void> => {
  if (photo.length > MAX_CHARS) throw new Error('La foto quedó demasiado pesada. Prueba con otra imagen.');
  await setDoc(doc(db, COLLECTION, userId), { photo, name, updatedAt: Date.now() });
  byId = new Map(byId).set(userId, { photo, name });
  emit();
};

export const removeProfilePhoto = async (userId: string): Promise<void> => {
  await deleteDoc(doc(db, COLLECTION, userId));
  const next = new Map(byId);
  next.delete(userId);
  byId = next;
  emit();
};

/** Lee una imagen elegida (JPG, PNG, HEIC convertida por el teléfono, etc.). */
export const loadImageFile = (file: File): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Elige una imagen (JPG o PNG).'));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error('La imagen pesa más de 15 MB. Elige otra o tómala con menor resolución.'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo abrir la imagen. Prueba con una foto JPG o PNG.'));
    };
    img.src = url;
  });

/**
 * Recorta el cuadro visible del editor y lo reduce a 256 × 256.
 * zoom = 1 → el lado corto de la foto llena el círculo; offset en px de ese cuadro.
 */
export const renderCroppedPhoto = (
  img: HTMLImageElement,
  zoom: number,
  offset: { x: number; y: number },
  frameSize: number
): string => {
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_SIZE;
  canvas.height = PHOTO_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Este navegador no pudo preparar la foto.');
  const baseScale = frameSize / Math.min(img.naturalWidth, img.naturalHeight);
  const scale = baseScale * zoom;
  const drawnW = img.naturalWidth * scale;
  const drawnH = img.naturalHeight * scale;
  // Posición de la imagen dentro del cuadro del editor
  const left = (frameSize - drawnW) / 2 + offset.x;
  const top = (frameSize - drawnH) / 2 + offset.y;
  const k = PHOTO_SIZE / frameSize;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, left * k, top * k, drawnW * k, drawnH * k);
  return canvas.toDataURL('image/jpeg', 0.85);
};
