import { useEffect } from 'react';
import { prefersReducedMotion } from '../components/Motion';

/**
 * Animaciones globales con "origin awareness", sin tocar cada botón:
 * 1. Al presionar cualquier botón nace un brillo circular desde el punto
 *    exacto del clic/toque (capa aparte en <body>, recortada a la forma del
 *    botón; no se mete dentro del botón, así React no se entera).
 * 2. Toda ventana emergente que entra con `animate-scaleUp` crece (0.95 → 1)
 *    desde el botón que la abrió: su punto de origen se pone en el último clic.
 * 3. Al cerrarse (React la quita del DOM), se deja en su lugar una copia
 *    "fantasma" que se encoge a 0.95 y se desvanece de regreso hacia el botón
 *    que la abrió; después la copia se borra. Así ninguna ventana tuvo que
 *    cambiar su lógica de abrir/cerrar.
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
      // Se recuerda para cerrarse de regreso al mismo punto
      dialog.dataset.originX = String(cx);
      dialog.dataset.originY = String(cy);
      const radius = Math.ceil(
        Math.max(Math.hypot(cx, cy), Math.hypot(r.width - cx, cy), Math.hypot(cx, r.height - cy), Math.hypot(r.width - cx, r.height - cy))
      ) + 8;
      dialog.animate(
        [{ clipPath: `circle(24px at ${cx}px ${cy}px)` }, { clipPath: `circle(${radius}px at ${cx}px ${cy}px)` }],
        { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    };
    // Posición de scroll de cada ventana (un nodo ya quitado del DOM la pierde)
    const onScroll = (e: Event) => {
      const el = e.target;
      if (el instanceof HTMLElement && el.closest('.animate-scaleUp, .fixed.inset-0')) el.dataset.st = String(el.scrollTop);
    };

    const isModalOverlay = (node: HTMLElement) =>
      node.classList.contains('fixed') &&
      node.classList.contains('inset-0') &&
      !node.hasAttribute('data-esc-ignore') &&
      node.getAttribute('aria-hidden') !== 'true' &&
      node.querySelector('.animate-scaleUp') !== null;

    const animateOut = (overlay: HTMLElement) => {
      if (prefersReducedMotion()) return;
      const ghost = overlay.cloneNode(true) as HTMLElement;
      ghost.setAttribute('aria-hidden', 'true');
      ghost.setAttribute('data-esc-ignore', '');
      ghost.setAttribute('inert', '');
      ghost.style.pointerEvents = 'none';
      // Que la copia no repita las animaciones de entrada
      const strip = (el: Element) => {
        el.classList.forEach(c => {
          if (c.startsWith('animate-') || c.startsWith('ui-reveal') || c.startsWith('ui-stagger') || c === 'ui-pop-item' || c === 'ui-fade' || c === 'ui-swap') el.classList.remove(c);
        });
      };
      strip(ghost);
      ghost.querySelectorAll('*').forEach(strip);
      // Ventanas dentro de la capa (casi siempre una; la hoja de ruta tiene dos piezas)
      const all = Array.from(overlay.querySelectorAll('*'));
      const dialogIndexes = all.flatMap((el, i) => (el.classList.contains('animate-scaleUp') ? [i] : []));
      document.body.appendChild(ghost);
      const ghostAll = ghost.querySelectorAll('*');
      ghost.querySelectorAll<HTMLElement>('[data-st]').forEach(el => {
        el.scrollTop = Number(el.dataset.st) || 0;
      });
      if (overlay.dataset.st) ghost.scrollTop = Number(overlay.dataset.st) || 0;

      const easing = 'cubic-bezier(0.4, 0, 1, 1)';
      const duration = 200;
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing, fill: 'forwards' });
      dialogIndexes.forEach(i => {
        const ghostDialog = ghostAll[i] as HTMLElement | undefined;
        if (!ghostDialog) return;
        const r = ghostDialog.getBoundingClientRect();
        const hasOrigin = ghostDialog.dataset.originX !== undefined;
        const ox = hasOrigin ? Number(ghostDialog.dataset.originX) : r.width / 2;
        const oy = hasOrigin ? Number(ghostDialog.dataset.originY) : r.height / 2;
        const radius = Math.ceil(Math.max(Math.hypot(ox, oy), Math.hypot(r.width - ox, oy), Math.hypot(ox, r.height - oy), Math.hypot(r.width - ox, r.height - oy))) + 8;
        ghostDialog.animate(
          [
            { transform: 'scale(1)', ...(hasOrigin ? { clipPath: `circle(${radius}px at ${ox}px ${oy}px)` } : {}) },
            { transform: 'scale(0.95)', ...(hasOrigin ? { clipPath: `circle(24px at ${ox}px ${oy}px)` } : {}) }
          ],
          { duration, easing, fill: 'forwards' }
        );
      });
      const cleanup = () => ghost.remove();
      fade.onfinish = cleanup;
      window.setTimeout(cleanup, duration + 200);
    };

    const observer = new MutationObserver(records => {
      for (const record of records) {
        record.removedNodes.forEach(node => {
          if (!(node instanceof HTMLElement) || !record.target.isConnected) return;
          if (isModalOverlay(node)) animateOut(node);
          else node.querySelectorAll<HTMLElement>('.fixed.inset-0').forEach(el => {
            if (isModalOverlay(el)) animateOut(el);
          });
        });
        record.addedNodes.forEach(node => {
          if (!(node instanceof HTMLElement)) return;
          if (node.classList.contains('animate-scaleUp')) setOrigin(node);
          node.querySelectorAll<HTMLElement>('.animate-scaleUp').forEach(setOrigin);
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
};
