import { useEffect, useRef, useState } from 'react';
import * as I from '../icons';
import { formatSeconds } from '../utils';

interface Props {
  text: string;
  /** Модель ещё размышляет. */
  active: boolean;
  /** Время ещё идёт, с этого момента (performance.now()). */
  since?: number;
  durationMs?: number;
}

/** За долгую работу набираются сотни страниц. Кусками браузер считает только видимое, и блок открывается сразу. */
function parts(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  while (text.length - from > 3000) {
    const at = text.indexOf('\n', from + 2000);
    if (at < 0) break;
    out.push(text.slice(from, at));
    from = at + 1;
  }
  return [...out, text.slice(from)];
}

/** Сворачиваемый блок «размышлений». Свёрнут всегда, пока его не откроют сами (и пока модель думает — тоже). */
export function Thinking({ text, active, since, durationMs }: Props) {
  const [open, setOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [text, active, open]);

  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (since === undefined) return;
    const tick = () => setNow(performance.now());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [since]);
  const ms = since === undefined ? durationMs : Math.max(0, now - since);


  return (
    <div className={'thinking' + (open ? ' open' : '') + (active ? ' active' : '')}>
      <button className="thinking-header" aria-expanded={open} onClick={() => setOpen(!open)}>
        <I.Thinking size={14} className="thinking-icon" />
        <span className={active ? 'shimmer' : ''}>{(active ? 'Размышляю' : 'Размышления') + (ms === undefined || (!ms && since === undefined) ? '' : ` · ${formatSeconds(ms)}`)}</span>
        <I.Chevron size={16} className="thinking-chevron" />
      </button>
      {open && (
        <div className="thinking-body" ref={bodyRef}>
          {parts(text).map((p, i) => (
            <div key={i}>{p}</div>
          ))}
        </div>
      )}
    </div>
  );
}
