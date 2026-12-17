import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { prefersReducedMotion, revealDelay } from './Motion';

/** Mismo acceso que un <select> nativo: e.target.value siempre es texto */
export interface SelectChangeEvent {
  target: { value: string };
}

interface SelectProps {
  value: string | number | undefined;
  onChange: (event: SelectChangeEvent) => void;
  /** Elementos <option value disabled>texto</option>, igual que en un <select> */
  children: ReactNode;
  /** Clases del botón (borde, alto, tipografía…) */
  className?: string;
  id?: string;
  title?: string;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

interface ParsedOption {
  value: string;
  label: ReactNode;
  text: string;
  disabled: boolean;
}

type OptionProps = { value?: string | number; disabled?: boolean; children?: ReactNode };

const textOf = (node: ReactNode): string => {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
};

const parseOptions = (children: ReactNode): ParsedOption[] => {
  const result: ParsedOption[] = [];
  const walk = (nodes: ReactNode) => {
    Children.forEach(nodes, child => {
      if (!isValidElement(child)) return;
      const element = child as ReactElement<OptionProps & { children?: ReactNode }>;
      if (element.type === 'option') {
        const text = textOf(element.props.children);
        result.push({
          value: element.props.value === undefined ? text : String(element.props.value),
          label: element.props.children,
          text,
          disabled: Boolean(element.props.disabled)
        });
      } else {
        // Fragmentos u otros envoltorios: se buscan las opciones dentro
        walk(element.props.children);
      }
    });
  };
  walk(children);
  return result;
};

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const GAP = 6;
const MAX_HEIGHT = 300;
const EDGE = 8;

interface Placement {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
  /** Punto desde el que crece el menú: la flechita del selector */
  origin: string;
}

/**
 * Selector desplegable propio (reemplaza al <select> del sistema).
 * - El menú es redondeado como el resto de la app y crece en 200 ms desde
 *   la flechita del botón (escala 0.95 → 1, nunca desde 0).
 * - Las opciones entran en cascada (50 ms entre cada una).
 * - Teclado: flechas, Inicio/Fin, Enter/Espacio, Esc, Tab y escribir la
 *   primera letra para saltar a una opción. Lectores de pantalla: listbox.
 */
export const Select = ({
  value,
  onChange,
  children,
  className = '',
  id,
  title,
  disabled = false,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy
}: SelectProps) => {
  const options = useMemo(() => parseOptions(children), [children]);
  const current = String(value ?? '');
  const selectedIndex = Math.max(
    0,
    options.findIndex(o => o.value === current)
  );
  const selected = options[selectedIndex];

  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const [placement, setPlacement] = useState<Placement | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const chevronRef = useRef<SVGSVGElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typeahead = useRef({ text: '', timer: 0 });
  const listId = useId();
  const optionId = (index: number) => `${listId}-opt-${index}`;

  const isEnabled = (index: number) => index >= 0 && index < options.length && !options[index].disabled;

  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) {
      if (isEnabled(i)) return i;
    }
    return from;
  };
  const firstEnabled = () => options.findIndex(o => !o.disabled);
  const lastEnabled = () => {
    for (let i = options.length - 1; i >= 0; i -= 1) if (isEnabled(i)) return i;
    return -1;
  };

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const chevron = chevronRef.current?.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const below = vh - rect.bottom - GAP - EDGE;
    const above = rect.top - GAP - EDGE;
    const openUp = below < Math.min(MAX_HEIGHT, 180) && above > below;
    const maxWidth = Math.max(rect.width, Math.min(360, vw - EDGE * 2));
    const left = Math.min(Math.max(EDGE, rect.left), Math.max(EDGE, vw - EDGE - Math.min(maxWidth, Math.max(rect.width, 200))));
    const chevronX = chevron ? chevron.left + chevron.width / 2 : rect.right - 16;
    const originX = Math.round(chevronX - left);
    setPlacement({
      ...(openUp ? { bottom: vh - rect.top + GAP } : { top: rect.bottom + GAP }),
      left,
      minWidth: rect.width,
      maxWidth,
      maxHeight: Math.min(MAX_HEIGHT, openUp ? above : below),
      origin: `${originX}px ${openUp ? '100%' : '0%'}`
    });
  }, []);

  const openMenu = (index = selectedIndex) => {
    if (disabled || options.length === 0) return;
    setActiveIndex(isEnabled(index) ? index : firstEnabled());
    setClosing(false);
    place();
    setOpen(true);
  };

  const closeMenu = useCallback((refocus = true) => {
    if (!open) return;
    if (prefersReducedMotion()) {
      setOpen(false);
    } else {
      setClosing(true);
    }
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }, [open]);

  const commit = (index: number) => {
    if (!isEnabled(index)) return;
    if (options[index].value !== current) onChange({ target: { value: options[index].value } });
    closeMenu();
  };

  // Se reacomoda si la página o una ventana emergente hacen scroll
  useEffect(() => {
    if (!open) return;
    const onMove = () => place();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  // Clic o toque fuera: se cierra
  useEffect(() => {
    if (!open || closing) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || listRef.current?.contains(target)) return;
      closeMenu(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, closing, closeMenu]);

  // Al abrir: foco en la lista y la opción elegida a la vista
  useLayoutEffect(() => {
    if (!open || closing) return;
    const list = listRef.current;
    if (!list) return;
    list.focus({ preventScroll: true });
    list.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
    // Solo al abrir; al navegar con flechas se encarga el efecto de abajo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, closing]);

  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  useEffect(() => () => window.clearTimeout(typeahead.current.timer), []);

  /** Escribir letras salta a la siguiente opción que empiece así */
  const findByTyping = (key: string, from: number) => {
    const state = typeahead.current;
    window.clearTimeout(state.timer);
    state.text += normalize(key);
    state.timer = window.setTimeout(() => {
      state.text = '';
    }, 600);
    const repeated = state.text.length > 1 && state.text.split('').every(c => c === state.text[0]);
    const needle = repeated ? state.text[0] : state.text;
    const start = repeated || state.text.length === 1 ? from + 1 : from;
    for (let n = 0; n < options.length; n += 1) {
      const i = (start + n) % options.length;
      if (isEnabled(i) && normalize(options[i].text).trimStart().startsWith(needle)) return i;
    }
    return -1;
  };

  const handleTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      openMenu();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      openMenu(e.key === 'Home' ? firstEnabled() : lastEnabled());
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Como el selector nativo: con el menú cerrado, la letra cambia el valor
      const index = findByTyping(e.key, selectedIndex);
      if (index >= 0 && options[index].value !== current) onChange({ target: { value: options[index].value } });
    }
  };

  const handleListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex(i => step(i, 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (e.altKey) commit(activeIndex);
        else setActiveIndex(i => step(i, -1));
        break;
      case 'Home':
        e.preventDefault();
        setActiveIndex(firstEnabled());
        break;
      case 'End':
        e.preventDefault();
        setActiveIndex(lastEnabled());
        break;
      case 'PageDown':
        e.preventDefault();
        setActiveIndex(i => Array.from({ length: 6 }).reduce<number>(acc => step(acc, 1), i));
        break;
      case 'PageUp':
        e.preventDefault();
        setActiveIndex(i => Array.from({ length: 6 }).reduce<number>(acc => step(acc, -1), i));
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        commit(activeIndex);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation(); // No cierra la ventana emergente donde vive el selector
        closeMenu();
        break;
      case 'Tab':
        closeMenu(false);
        break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const index = findByTyping(e.key, activeIndex);
          if (index >= 0) setActiveIndex(index);
        }
    }
  };

  const menu =
    open && placement
      ? createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-labelledby={ariaLabelledBy}
            aria-label={ariaLabelledBy ? undefined : ariaLabel ?? title}
            aria-activedescendant={isEnabled(activeIndex) ? optionId(activeIndex) : undefined}
            data-closing={closing || undefined}
            onKeyDown={handleListKey}
            onAnimationEnd={e => {
              if (closing && e.target === e.currentTarget) {
                setClosing(false);
                setOpen(false);
              }
            }}
            className="ui-pop ui-select-menu no-print"
            style={
              {
                top: placement.top,
                bottom: placement.bottom,
                left: placement.left,
                minWidth: placement.minWidth,
                maxWidth: placement.maxWidth,
                maxHeight: placement.maxHeight,
                '--pop-origin': placement.origin
              } as CSSProperties
            }
          >
            {options.map((option, index) => {
              const isSelected = index === selectedIndex && option.value === current;
              const isActive = index === activeIndex;
              return (
                <li
                  key={`${option.value}-${index}`}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  data-index={index}
                  data-active={isActive || undefined}
                  onPointerMove={() => {
                    if (!option.disabled && activeIndex !== index) setActiveIndex(index);
                  }}
                  onClick={() => commit(index)}
                  className="ui-pop-item ui-select-option"
                  style={revealDelay(index, 50, 300)}
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {isSelected && <Check className="size-4 shrink-0 text-orange-600" strokeWidth={2.6} aria-hidden="true" />}
                </li>
              );
            })}
          </ul>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        title={title}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open && !closing}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        onClick={() => (open && !closing ? closeMenu() : openMenu())}
        onKeyDown={handleTriggerKey}
        className={`ui-select-trigger ${className}`}
      >
        <span className="min-w-0 flex-1 truncate text-left">{selected?.label}</span>
        <ChevronDown
          ref={chevronRef}
          className={`ui-select-chevron size-4 shrink-0 text-muted ${open && !closing ? 'rotate-180' : ''}`}
          strokeWidth={2.2}
          aria-hidden="true"
        />
      </button>
      {menu}
    </>
  );
};
