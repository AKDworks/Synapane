/*
 * Логотип Synapane: S как ломаная через четыре узла, концы сплошные, середина кольцами. Сетка 100×100.
 */
type Pt = [number, number];
const NODES: Pt[] = [[72, 22], [30, 36], [70, 64], [28, 78]];
const RING = [false, true, true, false];

/** Отрезок, укороченный с обоих концов (для зазоров у колец). */
function trim(a: Pt, b: Pt, ta: number, tb: number): [Pt, Pt] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  return [
    [a[0] + ux * ta, a[1] + uy * ta],
    [b[0] - ux * tb, b[1] - uy * tb],
  ];
}

/** Знак. tight — без полей вокруг (для боковой панели и приветствия). */
function Mark({ size, color = 'currentColor', tight }: { size: number; color?: string; tight?: boolean }) {
  return (
    <svg width={size} height={size} viewBox={tight ? '10 10 80 80' : '0 0 100 100'} aria-hidden>
      {NODES.slice(1).map((b, i) => {
        const [p, q] = trim(NODES[i], b, RING[i] ? 10 : 0, RING[i + 1] ? 10 : 0);
        return <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={color} strokeWidth={7} strokeLinecap="round" />;
      })}
      {NODES.map(([x, y], i) =>
        RING[i] ? (
          <circle key={x} cx={x} cy={y} r="8" fill="none" stroke={color} strokeWidth="5" />
        ) : (
          <circle key={x} cx={x} cy={y} r="12" fill={color} />
        ),
      )}
    </svg>
  );
}

interface Props {
  size?: number;
  /** На цветной плашке, как значок приложения. Без плашки — знак цветом акцента. */
  tile?: boolean;
}

export function Logo({ size = 28, tile = false }: Props) {
  if (tile) {
    return (
      <span className="logo-tile" style={{ width: size, height: size, borderRadius: size * 0.24 }}>
        <Mark size={size * 0.86} color="#fff" />
      </span>
    );
  }
  return (
    <span className="logo-mark">
      <Mark size={size} tight />
    </span>
  );
}
