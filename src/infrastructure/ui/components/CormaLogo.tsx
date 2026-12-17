import { useId } from 'react';

/*
 * Logo de CORMA dibujado en SVG (reemplaza al PNG en la app).
 *
 * La placa azul se dibuja como un rectángulo "plano" (el mismo que forma el
 * ícono de panel lateral) y se inclina en perspectiva con una transformación
 * CSS. Así, dentro de un botón .corma-toggle, al pasar el cursor la placa se
 * endereza y se convierte en el ícono de colapsar / abrir el menú
 * (estilos en index.css, sección "Logo CORMA").
 *
 * Colores tomados del logo original: naranja #EA661C, azul #2B9FDA.
 */

// Forma de la "C" centrada en (0, 0): elipse exterior menos hueco y boca a la derecha
const C_PATH = 'M19.41 -4.5A20.5 14 0 1 0 19.41 4.5L10.94 4.5A11 6.5 0 1 1 10.94 -4.5Z';

interface CormaMarkProps {
  className?: string;
  /** Texto alternativo. Si se omite, el logo es decorativo (aria-hidden). */
  title?: string;
  /** Flecha que aparece al convertirse en ícono: "close" apunta a la izquierda, "open" a la derecha */
  toggle?: 'close' | 'open';
  /** "color" = logo de marca; "outline" = solo contorno (toma el color del texto) */
  variant?: 'color' | 'outline';
}

/** Placa con la "C" (sin el texto CORMA). viewBox 109 × 72. */
export const CormaMark = ({ className = '', title, toggle = 'close', variant = 'color' }: CormaMarkProps) => {
  const gradientId = `corma-edge-${useId().replace(/:/g, '')}`;
  const outline = variant === 'outline';
  const cFills = outline ? ['#fff', '#fff', '#fff'] : ['#F99A58', '#F4842B', '#EA661C'];
  return (
    <svg
      viewBox="0 0 109 72"
      className={`corma-mark ${outline ? 'corma-mark--outline' : ''} ${className}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {!outline && (
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#2B4A8E" />
            <stop offset="1" stopColor="#23285A" />
          </linearGradient>
        </defs>
      )}

      {/* Placa: rectángulo del ícono de panel inclinado en perspectiva */}
      <g className="corma-mark__plate">
        <rect
          className="corma-mark__edge"
          x="30.85"
          y="6.86"
          width="54"
          height="50"
          fill={outline ? '#fff' : `url(#${gradientId})`}
        />
        <rect className="corma-mark__face" x="27.5" y="11" width="54" height="50" />
      </g>

      {/* Tres "C" escalonadas, de atrás hacia adelante */}
      <g className="corma-mark__c">
        <path d={C_PATH} transform="translate(43.5 38.75)" fill={cFills[0]} />
        <path d={C_PATH} transform="translate(51.75 38.75)" fill={cFills[1]} />
        <path d={C_PATH} transform="translate(60 38.75)" fill={cFills[2]} />
      </g>

      {/* Partes del ícono de panel, dibujadas de cabeza: el logo gira media vuelta
          al pasar el cursor y quedan derechas al terminar el giro */}
      <g transform="rotate(180 54.5 36)">
        <g className="corma-mark__icon" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <line x1="47.75" y1="11" x2="47.75" y2="61" vectorEffect="non-scaling-stroke" />
          <polyline
            className="corma-mark__chevron"
            points={toggle === 'close' ? '69 27 61 36 69 45' : '61 27 69 36 61 45'}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </g>
    </svg>
  );
};

/** Logo completo: placa con la "C" y la palabra CORMA debajo. */
export const CormaLogo = ({ className = '', title = 'CORMA' }: { className?: string; title?: string }) => {
  const gradientId = `corma-logo-edge-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 109 98" className={className} role="img" aria-label={title} focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#2B4A8E" />
          <stop offset="1" stopColor="#23285A" />
        </linearGradient>
      </defs>
      <g transform="matrix(1.1806 -0.6019 0.715 0.6 -36.98 48.7)">
        <rect x="30.85" y="6.86" width="54" height="50" fill={`url(#${gradientId})`} />
        <rect x="27.5" y="11" width="54" height="50" fill="#2B9FDA" />
      </g>
      <path d={C_PATH} transform="translate(43.5 38.75)" fill="#F99A58" />
      <path d={C_PATH} transform="translate(51.75 38.75)" fill="#F4842B" />
      <path d={C_PATH} transform="translate(60 38.75)" fill="#EA661C" />
      <text
        x="54.5"
        y="94"
        textAnchor="middle"
        fill="#EA661C"
        fontFamily="'Manrope Variable', Manrope, Arial, sans-serif"
        fontWeight="800"
        fontSize="24"
        letterSpacing="1.5"
      >
        CORMA
      </text>
    </svg>
  );
};
