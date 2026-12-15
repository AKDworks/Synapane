import { useEffect, useRef, useState } from 'react';
import * as I from '../icons';
import { formatSeconds } from '../utils';

interface Props {
  text: string;
  /** Модель ещё размышляет. */
  active: boolean;
  durationMs?: number;
}

/** Сворачиваемый блок «размышлений». Свёрнут всегда, пока его не откроют сами (и пока модель думает — тоже). */
export function Thinking({ text, active, durationMs }: Props) {
  const [open, setOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [text, active]);

  const label = active ? 'Размышляю…' : durationMs ? `Размышления · ${formatSeconds(durationMs)}` : 'Размышления';

  return (
    <div className={'thinking' + (open ? ' open' : '') + (active ? ' active' : '')}>
      <button className="thinking-header" onClick={() => setOpen((o) => !o)}>
        <I.Thinking size={14} className="thinking-icon" />
        <span className={active ? 'shimmer' : ''}>{label}</span>
        <I.Chevron size={15} className="thinking-chevron" />
      </button>
      <div className="thinking-collapse">
        <div className="thinking-inner">
          <div className="thinking-body" ref={bodyRef}>
            {text}
          </div>
        </div>
      </div>
    </div>
  );
}
