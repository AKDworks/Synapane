/*
 * Подсказки в новом чате: плашки под полем ввода. Нажали — начало запроса уже в поле, курсор в конце.
 */
import type { ReactNode } from 'react';
import * as I from '../icons';

const STARTERS: { label: string; icon: ReactNode; text: string }[] = [
  { label: 'Код', icon: <I.Code size={15} />, text: 'Напиши программу, которая ' },
  { label: 'Сайт', icon: <I.Globe size={15} />, text: 'Сделай сайт: ' },
  { label: 'Презентация', icon: <I.Slides size={15} />, text: 'Сделай презентацию на тему ' },
  { label: 'Таблица', icon: <I.Sheet size={15} />, text: 'Сделай таблицу Excel: ' },
  { label: 'Объяснить', icon: <I.Thinking size={15} />, text: 'Объясни простыми словами, ' },
];

export function Starters({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="starters">
      {STARTERS.map((s) => (
        <button
          key={s.label}
          className="starter"
          // Фокус сразу уходит в поле ввода: у плашки не мелькает рамка фокуса
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(s.text)}
        >
          {s.icon}
          {s.label}
        </button>
      ))}
    </div>
  );
}
