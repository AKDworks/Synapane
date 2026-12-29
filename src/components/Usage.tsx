/*
 * Общие детали страницы «Расходы» и раздела настроек «Статистика»: выбор срока, крупные числа, столбики по дням.
 */
import type { ReactNode } from 'react';
import { useSlidingThumb } from './Overlays';

export const PERIODS = [
  { days: 1, label: 'Сегодня' },
  { days: 7, label: '7 дней' },
  { days: 30, label: '30 дней' },
  { days: Infinity, label: 'Всё время' },
];
const CHART_DAYS = 30;

const dayKey = (d: Date) => d.toLocaleDateString('sv-SE');
/** Дата столько дней назад — по календарю, а не по 24 часа. */
const daysAgo = (n: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d;
};
const dayName = (d: Date) => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

/** Дни выбранного срока; back = 1 — такой же срок перед ним, для сравнения. */
export function inPeriod<T extends { date: string }>(days: T[], period: number, back = 0): T[] {
  if (period === Infinity) return back ? [] : days;
  const from = dayKey(daysAgo(period * (back + 1) - 1));
  const to = dayKey(daysAgo(period * back));
  return days.filter((d) => d.date >= from && d.date <= to);
}

const short = (n: number, unit: number, name: string) => `${(n / unit).toFixed(n / unit < 100 ? 1 : 0).replace('.', ',').replace(',0', '')} ${name}`;
export const tokensText = (n: number) => (n >= 999_500 ? short(n, 1e6, 'млн') : n >= 10_000 ? short(n, 1e3, 'тыс.') : n.toLocaleString('ru-RU'));

export function PeriodSwitch({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  const ref = useSlidingThumb<HTMLDivElement>(value);
  return (
    <div className="segmented" role="radiogroup" aria-label="За какой срок" ref={ref}>
      {PERIODS.map((p) => (
        <button key={p.label} role="radio" aria-checked={value === p.days} className={value === p.days ? 'on' : ''} onClick={() => onChange(p.days)}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

export const Figure = ({ value, label, big, note }: { value: string; label: string; big?: boolean; note?: ReactNode }) => (
  <div className={'spend-figure' + (big ? ' big' : '')}>
    <span className="spend-value">
      {value}
      {note}
    </span>
    <span className="spend-label">{label}</span>
  </div>
);

/** Столбик на каждый из последних 30 дней; дни вне выбранного срока приглушены. */
export function DayChart({
  days,
  period,
  title,
  top,
}: {
  days: { date: string; value: number; text: string }[];
  period: number;
  title: string;
  /** Подпись самого высокого столбика. */
  top: (max: number) => string;
}) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const bars = Array.from({ length: CHART_DAYS }, (_, i) => {
    const ago = CHART_DAYS - 1 - i;
    const date = daysAgo(ago);
    return { ago, date, day: byDate.get(dayKey(date)) };
  });
  const max = Math.max(...bars.map((b) => b.day?.value ?? 0));
  if (!max) return null;
  return (
    <div className="spend-chart">
      <div className="spend-chart-head">
        <span>{title}</span>
        <span>до {top(max)}</span>
      </div>
      <div className="spend-bars">
        {bars.map(({ ago, date, day }) => (
          <div key={ago} className={'spend-bar' + (ago < period ? '' : ' off')} role="img" aria-label={`${dayName(date)}: ${day?.text ?? 'пусто'}`} data-tip="">
            <i style={{ height: day?.value ? `max(3px, ${(day.value / max) * 100}%)` : 0 }} />
          </div>
        ))}
      </div>
      <div className="spend-chart-head">
        <span>{dayName(bars[0].date)}</span>
        <span>Сегодня</span>
      </div>
    </div>
  );
}

/** Доля строки в общей сумме: тонкая полоска. */
export const Share = ({ part }: { part: number }) => (
  <span className="spend-share" role="img" aria-label={`${Math.round(part * 100)}%`} data-tip="">
    <i style={{ width: `${Math.max(part ? 3 : 0, part * 100)}%` }} />
  </span>
);
