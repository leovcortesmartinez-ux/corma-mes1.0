import { useEffect } from 'react';
import { prefersReducedMotion } from '../components/Motion';

/**
 * Animaciones globales con "origin awareness", sin tocar cada botón:
 * 1. Al presionar cualquier botón nace un brillo circular desde el punto
 *    exacto del clic/toque (capa aparte en <body>, recortada a la forma del
 *    botón; no se mete dentro del botón, así React no se entera).
 * 2. Toda ventana emergente que entra con `animate-scaleUp` crece (0.95 → 1)
 *    desde el botón que la abrió: su punto de origen se pone en el último clic.
 */

const PRESSABLE = 'button, [role="button"], a.ui-btn, label.ui-press';
/** Un clic de hace más de esto ya no cuenta como "el que abrió" la ventana */
const ORIGIN_TTL_MS = 900;

let lastPress: { x: number; y: number; at: number } | null = null;

const spawnRipple = (target: HTMLElement, x: number, y: number) => {
  const rect = target.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const style = getComputedStyle(target);

  // Contenedor con la forma del botón
  const clip = document.createElement('span');
  clip.className = 'ui-ripple-clip';
  Object.assign(clip.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    borderRadius: style.borderRadius
  });

  // Botones naranjas/oscuros: brillo blanco; claros: brillo naranja suave
  const bg = style.backgroundColor.match(/\d+(\.\d+)?/g)?.map(Number) ?? [255, 255, 255, 0];
  const [r, g, b, a = 1] = bg;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const dark = a > 0.5 && luminance < 0.62;

  const size = Math.hypot(Math.max(x - rect.left, rect.right - x), Math.max(y - rect.top, rect.bottom - y)) * 2;
  const dot = document.createElement('span');
  dot.className = `ui-ripple ${dark ? 'ui-ripple--light' : ''}`;
  Object.assign(dot.style, {
    left: `${x - rect.left - size / 2}px`,
    top: `${y - rect.top - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`
  });
  clip.appendChild(dot);
  document.body.appendChild(clip);

  let released = false;
  const remove = () => {
    if (released) return;
    released = true;
    clip.classList.add('ui-ripple-clip--out');
    window.setTimeout(() => clip.remove(), 320);
  };
  // Se desvanece al soltar (o a más tardar en 700 ms)
  window.addEventListener('pointerup', remove, { once: true });
  window.addEventListener('pointercancel', remove, { once: true });
  window.setTimeout(remove, 700);
};

export const useGlobalMotion = () => {
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      lastPress = { x: e.clientX, y: e.clientY, at: performance.now() };
      if (prefersReducedMotion()) return;
      const target = (e.target as Element | null)?.closest<HTMLElement>(PRESSABLE);
      if (!target || target.matches(':disabled, [aria-disabled="true"], [data-no-ripple]')) return;
      // Las opciones de menús y el menú lateral ya tienen su propia animación
      if (target.closest('.ui-select-menu, .ui-context-menu, [role="listbox"], .sidebar-item, .ui-upload')) return;
      spawnRipple(target, e.clientX, e.clientY);
    };

    // Teclado: Enter/Espacio también cuentan como "origen" (centro del botón enfocado)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return;
      const r = el.getBoundingClientRect();
      lastPress = { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now() };
    };

    // Ventanas emergentes: crecen desde el último clic
    const setOrigin = (dialog: HTMLElement) => {
      if (!lastPress || performance.now() - lastPress.at > ORIGIN_TTL_MS || prefersReducedMotion()) return;
      const r = dialog.getBoundingClientRect();
      if (r.width === 0) return;
      // Fuera de la ventana se usa el borde más cercano para no exagerar el desplazamiento
      const x = Math.min(Math.max(lastPress.x - r.left, -r.width * 0.25), r.width * 1.25);
      const y = Math.min(Math.max(lastPress.y - r.top, -r.height * 0.25), r.height * 1.25);
      dialog.style.transformOrigin = `${Math.round(x)}px ${Math.round(y)}px`;
      // Además se "descubre" con un círculo que sale del punto del clic
      if (typeof dialog.animate !== 'function') return;
      const cx = Math.round(lastPress.x - r.left);
      const cy = Math.round(lastPress.y - r.top);
      const radius = Math.ceil(
        Math.max(Math.hypot(cx, cy), Math.hypot(r.width - cx, cy), Math.hypot(cx, r.height - cy), Math.hypot(r.width - cx, r.height - cy))
      ) + 8;
      dialog.animate(
        [{ clipPath: `circle(24px at ${cx}px ${cy}px)` }, { clipPath: `circle(${radius}px at ${cx}px ${cy}px)` }],
        { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    };
    const observer = new MutationObserver(records => {
      for (const record of records) {
        record.addedNodes.forEach(node => {
          if (!(node instanceof HTMLElement)) return;
          if (node.classList.contains('animate-scaleUp')) setOrigin(node);
          node.querySelectorAll<HTMLElement>('.animate-scaleUp').forEach(setOrigin);
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
};
