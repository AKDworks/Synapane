/*
 * Просмотр документа, который сделала модель, — в панели справа, как артефакт.
 * Рисуем по тому же содержанию, из которого Synapane собрал файл: слайды 16:9, страница документа, таблица с листами.
 * Сам файл открывается кнопкой «Открыть в программе».
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as I from '../icons';
import { PaneBar } from './Artifact';

export interface DocView {
  /** make_presentation | make_document | make_spreadsheet */
  tool: string;
  /** Аргументы, которые прислала модель (содержание файла). */
  args: Record<string, unknown>;
  /** Имя файла и папка — для «Открыть в программе» и «Показать в папке». */
  file: string;
  folder: string;
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strs = (v: unknown) => arr(v).map(str).filter((x) => x.trim());
const grid = (v: unknown) => arr(v).filter(Array.isArray).map((r) => (r as unknown[]).map(str));

function Table({ rows }: { rows: string[][] }) {
  if (!rows.length) return null;
  return (
    <table>
      <thead>
        <tr>
          {rows[0].map((c, i) => (
            <th key={i}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(1).map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Один слайд: index 0 — титульный, дальше слайды модели. */
function SlideView({ args, index }: { args: Record<string, unknown>; index: number }) {
  const slides = arr(args.slides) as Record<string, unknown>[];
  if (index === 0)
    return (
      <div className="doc-slide title">
        <span className="doc-slide-bar" />
        <div className="doc-slide-title">{str(args.title) || 'Презентация'}</div>
        {!!args.subtitle && <div className="doc-slide-sub">{str(args.subtitle)}</div>}
      </div>
    );
  const s = slides[index - 1] ?? {};
  return (
    <div className="doc-slide">
      <span className="doc-slide-bar" />
      <div className="doc-slide-title">{str(s.title)}</div>
      <div className="doc-slide-body">
        {!!s.text && <p>{str(s.text)}</p>}
        {strs(s.bullets).length > 0 && (
          <ul>
            {strs(s.bullets).map((b, j) => (
              <li key={j}>{b}</li>
            ))}
          </ul>
        )}
        <Table rows={grid(s.table)} />
      </div>
      <span className="doc-slide-num">{index + 1}</span>
    </div>
  );
}

const slideCount = (args: Record<string, unknown>) => arr(args.slides).length + 1;

function Slides({ args }: { args: Record<string, unknown> }) {
  return (
    <div className={'doc-slides' + (args.theme === 'dark' ? ' dark' : '')}>
      {Array.from({ length: slideCount(args) }, (_, i) => (
        <SlideView key={i} args={args} index={i} />
      ))}
    </div>
  );
}

/**
 * Показ презентации на весь экран: один слайд, стрелки по бокам, ← → / пробел — листать, Esc — выйти.
 * Окно уходит в полноэкранный режим, если система разрешает; иначе — просто поверх всего окна.
 */
function SlideShow({ args, onClose }: { args: Record<string, unknown>; onClose: () => void }) {
  const total = slideCount(args);
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const go = (d: number) => setI((x) => Math.min(total - 1, Math.max(0, x + d)));

  useEffect(() => {
    ref.current?.requestFullscreen?.().catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') go(1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') go(-1);
      else if (e.key === 'Home') setI(0);
      else if (e.key === 'End') setI(total - 1);
      else if (e.key === 'Escape') onClose();
      else return;
      e.preventDefault();
    };
    // Вышли из полноэкранного режима (Esc ловит сам браузер) — закрываем показ
    const onFs = () => !document.fullscreenElement && onClose();
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Поверх всего окна, а не внутри панели (у панели своя анимация — «fixed» внутри неё съехал бы)
  return createPortal(
    <div className="doc-show" ref={ref} role="dialog" aria-label="Показ презентации">
      <div className={'doc-show-stage' + (args.theme === 'dark' ? ' dark' : '')} onClick={() => go(1)}>
        <div className="doc-slides">
          <SlideView key={i} args={args} index={i} />
        </div>
      </div>
      <button className="doc-show-nav prev" aria-label="Предыдущий слайд" disabled={i === 0} onClick={() => go(-1)}>
        <I.Back size={22} />
      </button>
      <button className="doc-show-nav next" aria-label="Следующий слайд" disabled={i === total - 1} onClick={() => go(1)}>
        <I.Forward size={22} />
      </button>
      <div className="doc-show-bar">
        <span>
          {i + 1} / {total}
        </span>
        <button className="doc-show-close" aria-label="Выйти из показа" onClick={onClose}>
          <I.Close size={18} />
        </button>
      </div>
    </div>,
    document.body,
  );
}

function Page({ args }: { args: Record<string, unknown> }) {
  const blocks = arr(args.blocks) as Record<string, unknown>[];
  return (
    <div className="doc-page">
      {!!args.title && <h1>{str(args.title)}</h1>}
      {blocks.map((b, i) => {
        const t = str(b.type);
        if (t === 'heading') {
          const lv = Math.min(3, Math.max(1, Number(b.level) || 1));
          return lv === 1 ? <h2 key={i}>{str(b.text)}</h2> : lv === 2 ? <h3 key={i}>{str(b.text)}</h3> : <h4 key={i}>{str(b.text)}</h4>;
        }
        if (t === 'bullets')
          return (
            <ul key={i}>
              {strs(b.items).map((x, j) => (
                <li key={j}>{x}</li>
              ))}
            </ul>
          );
        if (t === 'numbered')
          return (
            <ol key={i}>
              {strs(b.items).map((x, j) => (
                <li key={j}>{x}</li>
              ))}
            </ol>
          );
        if (t === 'table') return <Table key={i} rows={grid(b.rows)} />;
        if (t === 'pagebreak') return <hr key={i} className="doc-pagebreak" />;
        return str(b.text)
          .split(/\n{2,}/)
          .map((p, j) => <p key={`${i}-${j}`}>{p.trim()}</p>);
      })}
    </div>
  );
}

const colName = (i: number) => {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};

export function Sheets({ args }: { args: Record<string, unknown> }) {
  const sheets = arr(args.sheets) as Record<string, unknown>[];
  const [cur, setCur] = useState(0);
  const rows = grid(sheets[cur]?.rows);
  const cols = Math.max(1, ...rows.map((r) => r.length));
  return (
    <div className="doc-sheet-wrap">
      <div className="doc-sheet-scroll">
        <table className="doc-sheet">
          <thead>
            <tr>
              <th className="corner" />
              {Array.from({ length: cols }, (_, i) => (
                <th key={i}>{colName(i)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={i === 0 ? 'head' : ''}>
                <th>{i + 1}</th>
                {Array.from({ length: cols }, (_, j) => {
                  const v = r[j] ?? '';
                  const formula = v.startsWith('=');
                  const num = !formula && /^-?\d[\d\s]*([.,]\d+)?%?$/.test(v.trim());
                  return (
                    <td key={j} className={(formula ? 'formula' : '') + (num ? ' num' : '')}>
                      {v}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheets.length > 1 && (
        <div className="doc-sheet-tabs">
          {sheets.map((s, i) => (
            <button key={i} className={i === cur ? 'on' : ''} onClick={() => setCur(i)}>
              {str(s.name) || `Лист${i + 1}`}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DocPreviewView({
  doc,
  onOpenFile,
}: {
  doc: DocView;
  /** reveal — показать в папке; иначе открыть программой по умолчанию. */
  onOpenFile: (reveal: boolean) => void;
}) {
  const [show, setShow] = useState(false);
  const sep = doc.folder.includes('/') && !doc.folder.includes('\\') ? '/' : '\\';
  return (
    <>
      <PaneBar
        address={doc.folder.replace(/[\\/]+$/, '') + sep + doc.file}
        right={
          <>
            <button className="btn small tool-open" onClick={() => onOpenFile(false)}>
              <I.External size={14} />
              Открыть в программе
            </button>
            {doc.tool === 'make_presentation' && (
              <button className="btn small tool-open" onClick={() => setShow(true)}>
                <I.Eye size={14} />
                Показ
              </button>
            )}
            <button className="icon-btn small" aria-label="Показать в Проводнике" data-tip="" onClick={() => onOpenFile(true)}>
              <I.Folder size={16} />
            </button>
          </>
        }
      />
      <div className="artifact-body doc-body">
        {doc.tool === 'make_presentation' ? (
          <Slides args={doc.args} />
        ) : doc.tool === 'make_spreadsheet' ? (
          <Sheets args={doc.args} />
        ) : (
          <Page args={doc.args} />
        )}
      </div>
      {show && <SlideShow args={doc.args} onClose={() => setShow(false)} />}
    </>
  );
}
