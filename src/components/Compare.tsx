/*
 * «Сравнить модели»: две модели по API рядом, в каждой строке отмечена та, что выигрывает.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as I from '../icons';
import type { CloudModel } from '../api';
import { cents } from './CloudModels';
import { CloudLogo } from './ModelLogo';
import { Modal, Presence, useDismiss } from './Overlays';
import { contextText, sizeText } from './SetupWizard';
import { InfoTip } from './Tooltip';

type Side = 0 | 1;

interface Row {
  label: string;
  info?: string;
  /** Что написано; undefined — неизвестно. */
  text: (m: CloudModel) => string | undefined;
  /** Чем больше, тем лучше. Нет — строка без победителя. */
  score?: (m: CloudModel) => number | undefined;
}

const minus = (n?: number) => (n === undefined ? undefined : -n);
const price = (n?: number) => (n === undefined ? undefined : n ? cents(n) : 'Бесплатно');
const can = (v?: boolean) => (v === undefined ? undefined : v ? 'Да' : 'Нет');

const ROWS: Row[] = [
  { label: 'Запрос', text: (m) => price(m.priceIn), score: (m) => minus(m.priceIn) },
  { label: 'Ответ', text: (m) => price(m.priceOut), score: (m) => minus(m.priceOut) },
  { label: 'Интеллект', info: 'Независимая оценка Artificial Analysis: набор сложных заданий, чем больше, тем лучше.', text: (m) => m.smart?.toString().replace('.', ','), score: (m) => m.smart },
  { label: 'Контекст', text: (m) => (m.contextSize ? contextText(m.contextSize) : undefined), score: (m) => m.contextSize },
  { label: 'Параметры', text: (m) => (m.size === 0 ? 'Не раскрыты' : m.size && sizeText(m.size)) || undefined },
  { label: 'Видит картинки', text: (m) => can(m.vision), score: (m) => m.vision === undefined ? undefined : Number(m.vision) },
  { label: 'Размышляет', text: (m) => can(m.thinking), score: (m) => m.thinking === undefined ? undefined : Number(m.thinking) },
  { label: 'Инструменты', text: (m) => can(m.tools), score: (m) => m.tools === undefined ? undefined : Number(m.tools) },
];

/** Кто выигрывает строку: 0 — левая, 1 — правая, null — поровну или сравнить нельзя. */
function winner(r: Row, a?: CloudModel, b?: CloudModel): Side | null {
  // На вид одинаково — значит поровну: 1 000 000 и 1 048 576 оба «1 млн»
  if (a && b && r.text(a) === r.text(b)) return null;
  const x = a && r.score?.(a);
  const y = b && r.score?.(b);
  return x === undefined || y === undefined || x === y ? null : x > y ? 0 : 1;
}

/** Выбор модели: поиск и список под кнопкой. */
function Pick({ models, value, other, onPick }: { models: CloudModel[]; value?: CloudModel; other?: CloudModel; onPick: (m: CloudModel) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
    else setQ('');
  }, [open]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = models.filter((m) => m.id !== other?.id && words.every((w) => `${m.name} ${m.id}`.toLowerCase().includes(w)));
  const pick = (m: CloudModel) => {
    onPick(m);
    setOpen(false);
  };
  return (
    <div
      className="compare-pick"
      ref={ref}
      onKeyDown={(e) => {
        // Esc закрывает только список, окно остаётся
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation();
        setOpen(false);
      }}
    >
      <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {value && <CloudLogo id={value.id} />}
        <span>{value?.name ?? 'Выберите модель'}</span>
        <I.Caret size={12} className="chip-caret" />
      </button>
      <Presence when={open}>
        {() => (
          <div className="menu">
            <label className="cloud-search">
              <I.Search size={16} />
              <input ref={input} placeholder="Найти модель" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && found[0] && pick(found[0])} />
            </label>
            <div className="compare-list">
              {found.slice(0, 60).map((m) => (
                <button key={m.id} className={'option' + (m.id === value?.id ? ' active' : '')} onClick={() => pick(m)}>
                  <CloudLogo id={m.id} />
                  <span className="option-title">{m.name}</span>
                  {m.id.endsWith(':free') && <span className="setup-fit ok">Бесплатно</span>}
                </button>
              ))}
              {!found.length && <p className="models-empty">Ничего не нашлось</p>}
            </div>
          </div>
        )}
      </Presence>
    </div>
  );
}

/** Прошлая пара: закрыли окно и открыли снова — выбирать заново не нужно. */
let last: [string?, string?] = [];

export function Compare({ models, current, action, onClose }: { models: CloudModel[]; current?: string; action: (m: CloudModel) => ReactNode; onClose: () => void }) {
  const [ids, setIds] = useState<[string?, string?]>(() => {
    if (last.every((id) => models.some((m) => m.id === id)) && last.length === 2) return last;
    const a = models.find((m) => m.id === current) ?? models[0];
    return [a?.id, models.find((m) => m !== a)?.id];
  });
  const pair = ids.map((id) => models.find((m) => m.id === id)) as [CloudModel?, CloudModel?];
  const set = (side: Side, m: CloudModel) => {
    const next: [string?, string?] = [...ids];
    next[side] = m.id;
    last = next;
    setIds(next);
  };
  const sides: Side[] = [0, 1];
  return (
    <Modal title="Сравнить модели" className="compare" onClose={onClose}>
      <div className="compare-grid">
        <div className="compare-row head">
          <span />
          {sides.map((s) => (
            <Pick key={s} models={models} value={pair[s]} other={pair[1 - s]} onPick={(m) => set(s, m)} />
          ))}
        </div>
        {ROWS.filter((r) => pair.some((m) => m && r.text(m) !== undefined)).map((r) => {
          const best = winner(r, ...pair);
          return (
            <div key={r.label} className="compare-row">
              <span className="compare-label">
                {r.label}
                {r.info && <InfoTip about={r.label} text={r.info} />}
              </span>
              {sides.map((s) => {
                const m = pair[s];
                return (
                  <span key={s} className={'compare-cell' + (best === s ? ' best' : '')}>
                    {m && (r.text(m) ?? 'Неизвестно')}
                    {best === s && <I.Check size={14} aria-label="Лучше" />}
                  </span>
                );
              })}
            </div>
          );
        })}
        <div className="compare-row foot">
          <span />
          {sides.map((s) => {
            const m = pair[s];
            return <span key={s}>{m && action(m)}</span>;
          })}
        </div>
      </div>
    </Modal>
  );
}
