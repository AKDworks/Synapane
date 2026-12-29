import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { NavLayout, Space } from '../api';
import * as I from '../icons';
import { canHide, navInOrder } from '../nav';

/** Высота строки вместе с промежутком, как в styles.css. */
const STEP = 40;

/** Левое меню под себя: строку можно перетащить (или сдвинуть стрелками), глаз скрывает пункт. */
export function NavEditor({
  space,
  layout: { order, hidden },
  onChange,
}: {
  space: Space;
  layout: NavLayout;
  onChange: (next: NavLayout) => void;
}) {
  const list = navInOrder(order, space);
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null);
  const start = useRef(0);
  const clamp = (i: number) => Math.min(list.length - 1, Math.max(0, i));
  const to = drag ? clamp(drag.from + Math.round(drag.dy / STEP)) : 0;

  const move = (from: number, target: number) => {
    if (from === target) return;
    const next = [...list];
    next.splice(target, 0, ...next.splice(from, 1));
    onChange({ order: next.map((n) => n.id), hidden });
  };
  const down = (e: ReactPointerEvent, i: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.nav-edit-eye')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = e.clientY;
    setDrag({ from: i, dy: 0 });
  };
  const shift = (i: number) => {
    if (!drag) return 0;
    if (i === drag.from) return Math.min((list.length - 1 - i) * STEP, Math.max(-i * STEP, drag.dy));
    if (drag.from < i && i <= to) return -STEP;
    if (to <= i && i < drag.from) return STEP;
    return 0;
  };

  return (
    <div className={'nav-edit' + (drag ? ' dragging' : '')}>
      {list.map((n, i) => {
        const off = hidden.includes(n.id);
        return (
          <div
            key={n.id}
            className={'nav-edit-row' + (off ? ' off' : '') + (drag?.from === i ? ' held' : '')}
            style={drag ? { transform: `translateY(${shift(i)}px)` } : undefined}
            onPointerDown={(e) => down(e, i)}
            onPointerMove={(e) => drag && setDrag({ ...drag, dy: e.clientY - start.current })}
            onPointerUp={() => {
              if (!drag) return;
              setDrag(null);
              move(drag.from, to);
            }}
            onPointerCancel={() => setDrag(null)}
          >
            <button
              className="nav-edit-grip"
              aria-label={`${n.label}: место ${i + 1} из ${list.length}, сдвинуть стрелками вверх и вниз`}
              onKeyDown={(e) => {
                const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
                if (!d) return;
                e.preventDefault();
                move(i, clamp(i + d));
              }}
            >
              <I.Grip size={16} />
            </button>
            <span className="nav-icon">{n.icon}</span>
            <span className="nav-edit-label">{n.label}</span>
            {canHide(n.id) && (
              <button
                className="icon-btn small nav-edit-eye"
                aria-label={off ? 'Показать в меню' : 'Скрыть из меню'}
                data-tip=""
                onClick={() => onChange({ order, hidden: off ? hidden.filter((x) => x !== n.id) : [...hidden, n.id] })}
              >
                {off ? <I.EyeOff size={16} /> : <I.Eye size={16} />}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
