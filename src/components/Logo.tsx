import type { MouseEvent } from 'react';
import { playWink } from '../sound';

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

/** Угол, на котором кольца встают в ряд, как глаза. */
const FACE = 35;

/** Нажали на знак: он поворачивается, кольца становятся глазами, дважды моргают, и всё встаёт на место. */
function wink(e: MouseEvent<SVGSVGElement>, sound?: boolean) {
  const svg = e.currentTarget;
  if (svg.getAnimations().length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (sound) playWink();
  const turned = `rotate(-${FACE}deg)`;
  const time = { duration: 1150, easing: 'linear' };
  const ease = 'cubic-bezier(0.3, 0, 0.2, 1)';
  svg.animate(
    [
      { transform: 'rotate(0deg)', easing: ease },
      { transform: turned, offset: 0.28 },
      { transform: turned, offset: 0.72, easing: ease },
      { transform: 'rotate(0deg)' },
    ],
    time,
  );
  // Кольцо закрывается в черту той же толщины, что и линии знака
  const eye = (ry: number, offset: number) => ({ ry: ry + 'px', offset, easing: 'ease-in-out' });
  for (const ring of svg.querySelectorAll('ellipse'))
    ring.animate([eye(8, 0), eye(8, 0.3), eye(0.4, 0.38), eye(8, 0.47), eye(8, 0.52), eye(0.4, 0.6), eye(8, 0.69), eye(8, 1)], time);
}

/** Знак. tight — без полей вокруг (для боковой панели и приветствия). */
function Mark({ size, color = 'currentColor', tight, sound }: { size: number; color?: string; tight?: boolean; sound?: boolean }) {
  return (
    <svg width={size} height={size} viewBox={tight ? '10 10 80 80' : '0 0 100 100'} aria-hidden onClick={(e) => wink(e, sound)}>
      {NODES.slice(1).map((b, i) => {
        const [p, q] = trim(NODES[i], b, RING[i] ? 10 : 0, RING[i + 1] ? 10 : 0);
        return <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={color} strokeWidth={7} strokeLinecap="round" />;
      })}
      {NODES.map(([x, y], i) =>
        RING[i] ? (
          <ellipse key={x} cx={x} cy={y} rx="8" ry="8" transform={`rotate(${FACE} ${x} ${y})`} fill="none" stroke={color} strokeWidth="5" />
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
  /** Подмигивает со звуком (большой знак в пустом чате). */
  sound?: boolean;
}

export function Logo({ size = 28, tile = false, sound }: Props) {
  if (tile) {
    return (
      <span className="logo-tile" style={{ width: size, height: size, borderRadius: size * 0.24 }}>
        <Mark size={size * 0.86} color="#fff" />
      </span>
    );
  }
  return (
    <span className="logo-mark">
      <Mark size={size} tight sound={sound} />
    </span>
  );
}
