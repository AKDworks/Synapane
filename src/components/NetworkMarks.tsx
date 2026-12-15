/*
 * Знак Synapane: S как ломаная через четыре узла. Сетка 100×100.
 * Какой вариант показывать, задаёт LOGO_MARK в src/config.ts.
 */
export interface MarkProps {
  size?: number;
  color?: string;
  /** Обрезать поля вокруг знака (для боковой панели и приветствия). */
  tight?: boolean;
}

type Pt = [number, number];
const NODES: Pt[] = [[72, 22], [30, 36], [70, 64], [28, 78]];
const SEGS: [Pt, Pt][] = [[NODES[0], NODES[1]], [NODES[1], NODES[2]], [NODES[2], NODES[3]]];

/** Отрезок, укороченный с обоих концов (для зазоров у узлов). */
function trim([a, b]: [Pt, Pt], ta: number, tb = ta): [Pt, Pt] {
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

/** Поле вокруг знака: обычное (как у значка) или обрезанное. */
const vb = (tight?: boolean) => (tight ? '10 10 80 80' : '0 0 100 100');

const line = ([a, b]: [Pt, Pt], color: string, w: number, key: string | number, opacity = 1) => (
  <line key={key} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={color} strokeWidth={w} strokeLinecap="round" opacity={opacity} />
);

/** Исходная. */
export function NetOriginal({ size = 64, color = 'currentColor', tight }: MarkProps) {
  return (
    <svg width={size} height={size} viewBox={vb(tight)} aria-hidden>
      <polyline points={NODES.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth="8" strokeLinejoin="round" />
      {NODES.map(([x, y]) => (
        <circle key={`${x}`} cx={x} cy={y} r="11" fill={color} />
      ))}
    </svg>
  );
}

/** Кольца: концы сплошные, середина — кольца. Легче и «техничнее». */
export function NetRings({ size = 64, color = 'currentColor', tight }: MarkProps) {
  const ring = [false, true, true, false];
  return (
    <svg width={size} height={size} viewBox={vb(tight)} aria-hidden>
      {SEGS.map(([a, b], i) => line(trim([a, b], ring[i] ? 10 : 0, ring[i + 1] ? 10 : 0), color, 7, i))}
      {NODES.map(([x, y], i) =>
        ring[i] ? (
          <circle key={`${x}`} cx={x} cy={y} r="8" fill="none" stroke={color} strokeWidth="5" />
        ) : (
          <circle key={`${x}`} cx={x} cy={y} r="12" fill={color} />
        ),
      )}
    </svg>
  );
}

/** Сеть: к основной S добавлены бледные связи — видно, что это сеть. */
export function NetMesh({ size = 64, color = 'currentColor', tight }: MarkProps) {
  const extra: [Pt, Pt][] = [[NODES[0], NODES[2]], [NODES[1], NODES[3]]];
  return (
    <svg width={size} height={size} viewBox={vb(tight)} aria-hidden>
      {extra.map((s, i) => line(s, color, 4, 'e' + i, 0.35))}
      <polyline points={NODES.map((p) => p.join(',')).join(' ')} fill="none" stroke={color} strokeWidth="8" strokeLinejoin="round" />
      {NODES.map(([x, y]) => (
        <circle key={`${x}`} cx={x} cy={y} r="11" fill={color} />
      ))}
    </svg>
  );
}
