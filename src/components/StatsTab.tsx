/*
 * Раздел настроек «Статистика»: сколько токенов написали модели на компьютере, по дням и по моделям.
 * Денег здесь нет: за модели по API отвечает страница «Расходы».
 */
import { useEffect, useState } from 'react';
import * as I from '../icons';
import { api, type LocalUsageDay, type LocalUsageRow } from '../api';
import { plural } from '../agent';
import { ModelLogo, familyOf } from './ModelLogo';
import { DayChart, Figure, PeriodSwitch, inPeriod, tokensText } from './Usage';

const answersText = (n: number) => plural(n, 'ответ', 'ответа', 'ответов');
const speedText = (r: { tokensOut: number; ms: number }) => (r.ms ? `${(r.tokensOut / (r.ms / 1000)).toFixed(1).replace('.', ',')} ток/с` : 'неизвестно');

function sum(name: string, rows: LocalUsageRow[]): LocalUsageRow {
  const t = { name, answers: 0, tokensIn: 0, tokensOut: 0, ms: 0 };
  for (const r of rows) {
    t.answers += r.answers;
    t.tokensIn += r.tokensIn;
    t.tokensOut += r.tokensOut;
    t.ms += r.ms;
  }
  return t;
}

let last: LocalUsageDay[] | undefined;

export function StatsTab() {
  const [usage, setUsage] = useState(last);
  const [period, setPeriod] = useState(30);
  useEffect(() => {
    api.getLocalUsage().then((u) => setUsage((last = u)), () => setUsage((u) => u ?? []));
  }, []);
  if (!usage) return null;
  if (!usage.length)
    return (
      <div className="page-empty stats-empty">
        <I.Stats size={32} />
        <p>Локальные модели ещё не отвечали</p>
      </div>
    );

  const all = inPeriod(usage, period).flatMap((d) => d.models);
  const t = sum('', all);
  const rows = [...new Set(all.map((r) => r.name))].map((n) => sum(n, all.filter((r) => r.name === n))).sort((a, b) => b.answers - a.answers);
  const days = usage.map((d) => {
    const s = sum('', d.models);
    return { date: d.date, value: s.tokensOut, text: `${tokensText(s.tokensOut)} токенов, ${answersText(s.answers)}` };
  });
  return (
    <div className="set-section stats">
      <div className="set-section-head">
        <h3>Локальные модели</h3>
        <PeriodSwitch value={period} onChange={setPeriod} />
      </div>
      <div className="spend-figures">
        <Figure big value={tokensText(t.tokensOut)} label="Токенов написано" />
        <Figure value={tokensText(t.tokensIn)} label="Токенов прочитано" />
        <Figure value={t.answers.toLocaleString('ru-RU')} label="Ответов" />
        <Figure value={t.answers ? speedText(t) : '0 ток/с'} label="Средняя скорость" />
      </div>
      <DayChart days={days} period={period} title="Написано по дням" top={(n) => `${tokensText(n)} токенов`} />
      {rows.length > 0 && (
        <table className="spend-table">
          <thead>
            <tr>
              <th>Модель</th>
              <th>Ответы</th>
              <th>Написано</th>
              <th>Скорость</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td>
                  <span className="spend-model">
                    <ModelLogo family={familyOf(r.name)} size={16} />
                    {r.name || 'До версии 1.0'}
                  </span>
                </td>
                <td>{r.answers.toLocaleString('ru-RU')}</td>
                <td>{tokensText(r.tokensOut)}</td>
                <td>{speedText(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
