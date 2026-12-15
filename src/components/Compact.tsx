import { useState } from 'react';
import * as I from '../icons';
import type { ChatCompact } from '../api';
import { plural } from '../agent';
import { Markdown } from './Markdown';

/** Отметка в чате: выше — пересказанная часть; по клику видно сам пересказ. */
export function CompactMark({ compact }: { compact: ChatCompact }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={'compact-mark' + (open ? ' open' : '')}>
      <button className="compact-line" onClick={() => setOpen((o) => !o)}>
        <I.Compress size={14} />
        <span>
          Контекст сжат · модель видит {plural(compact.count, 'сообщение', 'сообщения', 'сообщений')} выше только пересказом
        </span>
        <I.Chevron size={14} className="compact-chevron" />
      </button>
      {open && (
        <div className="compact-summary">
          <Markdown text={compact.summary} streaming={false} />
        </div>
      )}
    </div>
  );
}

/** Пока модель пересказывает разговор. */
export function CompactingRow() {
  return (
    <div className="compact-mark">
      <div className="compact-line busy">
        <I.Compress size={14} />
        <span className="shimmer">Сжимаю контекст — модель пересказывает разговор…</span>
      </div>
    </div>
  );
}
