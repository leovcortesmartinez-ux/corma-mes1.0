/*
 * Logo de CORMA dibujado en SVG, versión de contorno: placa en perspectiva
 * (borde azul claro con canto azul marino) y tres "C" de contorno escalonadas.
 *
 * La placa se dibuja como un rectángulo "plano" (el mismo que forma el ícono
 * de panel lateral) y se inclina en perspectiva con una transformación CSS.
 * Así, dentro de un botón .corma-toggle, al pasar el cursor el logo gira,
 * la placa se endereza y se convierte en el ícono de colapsar / abrir el menú
 * (estilos en index.css, sección "Logo CORMA").
 *
 * Las "C" se rellenan con el color del fondo (variable --corma-mark-bg,
 * blanco por omisión) para que la del frente tape a las de atrás.
 */

// Forma de la "C" centrada en (0, 0): elipse exterior menos hueco y boca a la derecha
const C_PATH = 'M21.26 -3.98A22 15.5 0 1 0 21.26 3.98L12 3.98A13.1 9.96 0 1 1 12 -3.98Z';
// Centros de las tres "C", de atrás hacia adelante
const C_X = [44.55, 53.2, 62.3] as const;
const C_Y = 40.8;
const C_COLORS = ['#F7A030', '#EC7A28', '#D9481B'] as const;

// Placa (coordenadas del rectángulo plano; la inclinación la pone el CSS)
const PLATE = { x: 28, y: 13, w: 54, h: 50 };
// Canto de la placa: el mismo contorno desplazado (en coordenadas del rectángulo)
const EDGE = { dx: 3.79, dy: -4.56 };
const PLATE_MATRIX = 'matrix(1.2361 -0.6324 0.765 0.615 -42.86 52.01)';

const edgePath = () => {
  const { x, y, w, h } = PLATE;
  const { dx, dy } = EDGE;
  const L = [x, y];
  const T = [x + w, y];
  const R = [x + w, y + h];
  const p = (pt: number[], off = false) => `${(pt[0] + (off ? dx : 0)).toFixed(2)} ${(pt[1] + (off ? dy : 0)).toFixed(2)}`;
  return `M${p(L)}L${p(L, true)}L${p(T, true)}L${p(R, true)}L${p(R)}M${p(T)}L${p(T, true)}`;
};
const EDGE_PATH = edgePath();

interface CormaMarkProps {
  className?: string;
  /** Texto alternativo. Si se omite, el logo es decorativo (aria-hidden). */
  title?: string;
  /** Flecha que aparece al convertirse en ícono: "close" apunta a la izquierda, "open" a la derecha */
  toggle?: 'close' | 'open';
  /** "color" = logo de marca; "outline" = solo contorno gris (toma el color del texto) */
  variant?: 'color' | 'outline';
}

const Cs = ({ outline }: { outline: boolean }) => (
  <>
    {C_X.map((x, i) => (
      <path
        key={x}
        d={C_PATH}
        transform={`translate(${x} ${C_Y})`}
        fill="var(--corma-mark-bg, #fff)"
        stroke={outline ? 'currentColor' : C_COLORS[i]}
        vectorEffect="non-scaling-stroke"
      />
    ))}
  </>
);

/** Placa con las "C" (sin el texto CORMA). viewBox 110 × 76. */
export const CormaMark = ({ className = '', title, toggle = 'close', variant = 'color' }: CormaMarkProps) => {
  const outline = variant === 'outline';
  return (
    <svg
      viewBox="0 0 110 76"
      className={`corma-mark ${outline ? 'corma-mark--outline' : ''} ${className}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {/* Placa: rectángulo del ícono de panel inclinado en perspectiva */}
      <g className="corma-mark__plate" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path
          className="corma-mark__edge"
          d={EDGE_PATH}
          stroke={outline ? 'currentColor' : '#1B2F6E'}
          vectorEffect="non-scaling-stroke"
        />
        <rect
          className="corma-mark__face"
          x={PLATE.x}
          y={PLATE.y}
          width={PLATE.w}
          height={PLATE.h}
          stroke={outline ? 'currentColor' : '#2B9FDA'}
          vectorEffect="non-scaling-stroke"
        />
      </g>

      {/* Tres "C" de contorno escalonadas */}
      <g className="corma-mark__c" strokeLinejoin="round">
        <Cs outline={outline} />
      </g>

      {/* Partes del ícono de panel, dibujadas de cabeza: el logo gira media vuelta
          al pasar el cursor y quedan derechas al terminar el giro */}
      <g transform="rotate(180 55 38)">
        <g className="corma-mark__icon" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <line x1="48.25" y1="13" x2="48.25" y2="63" vectorEffect="non-scaling-stroke" />
          <polyline
            className="corma-mark__chevron"
            points={toggle === 'close' ? '70 29 62 38 70 47' : '62 29 70 38 62 47'}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </g>
    </svg>
  );
};

/** Logo completo: placa con las "C" y la palabra CORMA debajo. */
export const CormaLogo = ({ className = '', title = 'CORMA' }: { className?: string; title?: string }) => (
  <svg viewBox="0 0 110 104" className={`corma-logo ${className}`} role="img" aria-label={title} focusable="false">
    <g transform={PLATE_MATRIX} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={EDGE_PATH} stroke="#1B2F6E" vectorEffect="non-scaling-stroke" />
      <rect x={PLATE.x} y={PLATE.y} width={PLATE.w} height={PLATE.h} stroke="#2B9FDA" vectorEffect="non-scaling-stroke" />
    </g>
    <g strokeLinejoin="round">
      <Cs outline={false} />
    </g>
    <text
      x="55"
      y="99"
      textAnchor="middle"
      fill="#EA661C"
      fontFamily="'Manrope Variable', Manrope, Arial, sans-serif"
      fontWeight="800"
      fontSize="22"
      letterSpacing="1.5"
    >
      CORMA
    </text>
  </svg>
);
