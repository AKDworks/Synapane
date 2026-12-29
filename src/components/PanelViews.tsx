/*
 * Панель справа: стартовый экран (что открыть), файлы проекта, просмотр файла и изменения агента.
 * rev меняется, когда агент что-то сделал в папке, — вкладки сами обновляются.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { api, type FileChange, type FolderEntry, type OpenedFile } from '../api';
import { copyText } from '../utils';
import type { ChatResult } from './Activity';
import { DocFileView } from './FileDoc';
import { PaneBar, RefreshButton } from './Artifact';
import { Reveal } from './ToolRuns';

/** «+12 −3» зелёным и красным. */
function Delta({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="delta">
      {added > 0 && <span className="add">+{added}</span>}
      {removed > 0 && <span className="del">−{removed}</span>}
    </span>
  );
}

const total = (list: FileChange[]) => list.reduce((s, c) => ({ added: s.added + c.added, removed: s.removed + c.removed }), { added: 0, removed: 0 });

/** Изменения агента; обновляются вслед за rev, но не чаще двух раз в секунду. */
function useChanges(folder: string | null, turns: string[], rev: string) {
  const [changes, setChanges] = useState<FileChange[] | null>(null);
  const [error, setError] = useState('');
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const load = useCallback(async () => {
    if (!folder) return;
    try {
      setChanges(await api.getChanges(folder, turnsRef.current));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [folder]);
  const first = useRef(true);
  useEffect(() => {
    const t = window.setTimeout(load, first.current ? 0 : 500);
    first.current = false;
    return () => window.clearTimeout(t);
  }, [load, rev]);
  return { changes, error, load };
}

// ---------- Стартовый экран ----------

export function HomeView({
  folder,
  turns,
  rev,
  results,
  onChanges,
  onFiles,
}: {
  /** Папка проекта; в обычном чате её нет — там только результаты. */
  folder: string | null;
  turns: string[];
  rev: string;
  results: ChatResult[];
  onChanges: () => void;
  onFiles: () => void;
}) {
  const { changes } = useChanges(folder, turns, rev);
  return (
    <div className="pane-home">
      <div className="pane-home-list">
        {folder && (
          <>
            <button className="pane-home-item" onClick={onChanges}>
              <I.Changes size={18} />
              <span className="activity-name">Изменения</span>
              {changes && <Delta {...total(changes)} />}
              <kbd>Ctrl+Shift+D</kbd>
            </button>
            <button className="pane-home-item" onClick={onFiles}>
              <I.Folder size={18} />
              <span className="activity-name">Файлы</span>
              <kbd>Ctrl+Shift+F</kbd>
            </button>
          </>
        )}
        <div className="menu-label">Результаты</div>
        {results.length === 0 && <div className="activity-empty">Пока ничего нет</div>}
        {results.map((r) => (
          <button key={r.id} className="pane-home-item" onClick={r.open}>
            {r.icon}
            <span className="activity-name">{r.title}</span>
            {r.meta && <span className="activity-meta">{r.meta}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- Файлы ----------

type Level = { entries: FolderEntry[]; more: number };

export function FilesView({ folder, name, rev, onOpen, onReveal }: { folder: string; name: string; rev: string; onOpen: (path: string) => void; onReveal: () => void }) {
  const [levels, setLevels] = useState<Record<string, Level>>({});
  const [open, setOpen] = useState<string[]>([]);
  const [error, setError] = useState('');
  const openRef = useRef(open);
  openRef.current = open;

  const load = useCallback(
    async (path: string) => {
      try {
        const l = await api.listFolder(folder, path);
        setLevels((x) => ({ ...x, [path]: l }));
        if (!path) setError('');
      } catch (e) {
        // Подпапку удалили — просто сворачиваем её
        if (path) setLevels((x) => ({ ...x, [path]: { entries: [], more: 0 } }));
        else setError((e as Error).message);
      }
    },
    [folder],
  );
  const refresh = useCallback(() => ['', ...openRef.current].forEach((p) => void load(p)), [load]);
  const first = useRef(true);
  useEffect(() => {
    const t = window.setTimeout(refresh, first.current ? 0 : 500);
    first.current = false;
    return () => window.clearTimeout(t);
  }, [refresh, rev]);

  const toggle = async (path: string) => {
    if (open.includes(path)) return setOpen(open.filter((p) => p !== path));
    // Сначала содержимое, потом раскрытие — иначе раскрывать нечего и список прыгнет
    await load(path);
    setOpen((o) => (o.includes(path) ? o : [...o, path]));
  };

  const rows = (parent: string, depth: number): ReactNode => {
    const l = levels[parent];
    if (!l) return null;
    const pad = { paddingLeft: 8 + depth * 16 };
    return (
      <>
        {l.entries.map((e) => {
          const path = parent ? `${parent}/${e.name}` : e.name;
          const on = e.dir && open.includes(path);
          return (
            <div key={path}>
              <button className="tree-row" style={pad} aria-expanded={e.dir ? on : undefined} onClick={() => (e.dir ? void toggle(path) : onOpen(path))}>
                <span className={'tree-caret' + (on ? ' open' : '')}>{e.dir && <I.CaretRight size={12} />}</span>
                {e.dir ? on ? <I.WorkFolder size={16} /> : <I.Folder size={16} /> : <I.File size={16} />}
                <span className="activity-name">{e.name}</span>
              </button>
              {e.dir && <Reveal open={on}>{rows(path, depth + 1)}</Reveal>}
            </div>
          );
        })}
        {l.more > 0 && (
          <div className="activity-empty" style={pad}>
            И ещё {l.more}
          </div>
        )}
      </>
    );
  };

  return (
    <>
      <PaneBar
        address={name}
        left={
          <RefreshButton onClick={refresh} />
        }
        right={
          <button className="icon-btn small" aria-label="Показать в Проводнике" data-tip="" onClick={onReveal}>
            <I.External size={16} />
          </button>
        }
      />
      <div className="pane-scroll tree">
        {error ? <div className="pane-note">{error}</div> : levels['']?.entries.length === 0 ? <div className="pane-note">Папка пустая</div> : rows('', 0)}
      </div>
    </>
  );
}

// ---------- Один файл ----------

const NOTE = {
  gone: 'Файла больше нет',
  binary: 'Это не текстовый файл',
  big: 'Файл слишком большой для просмотра',
};
/** Подсветку длинных файлов не делаем: окно задумается. */
const MAX_HIGHLIGHT = 200_000;

/** Подсветка кода. Библиотека загружается, только когда открыли первый файл. */
async function highlight(path: string, text: string): Promise<string | null> {
  const ext = /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '';
  if (!ext || text.length > MAX_HIGHLIGHT) return null;
  const { default: hljs } = await import('highlight.js/lib/common');
  const language = { vue: 'xml', svelte: 'xml', mjs: 'js', cjs: 'js', mts: 'ts', cts: 'ts' }[ext] ?? ext;
  return hljs.getLanguage(language) ? hljs.highlight(text, { language, ignoreIllegals: true }).value : null;
}

/** Текст с номерами строк; подсветка догружается следом. */
export function CodeText({ path, text }: { path: string; text: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const plain = text.replace(/\r\n/g, '\n');
  useEffect(() => {
    let alive = true;
    highlight(path, plain).then((h) => alive && setHtml(h), () => {});
    return () => {
      alive = false;
    };
  }, [path, plain]);
  const count = plain.split('\n').length - (plain.endsWith('\n') ? 1 : 0);
  return (
    <div className="file-code">
      <pre className="file-lines" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => i + 1).join('\n')}
      </pre>
      <pre>{html === null ? <code>{plain}</code> : <code dangerouslySetInnerHTML={{ __html: html }} />}</pre>
    </div>
  );
}

export function FileView({ folder, path, rev, onPage, onReveal }: { folder: string; path: string; rev: string; onPage: () => void; onReveal: () => void }) {
  const [file, setFile] = useState<OpenedFile | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [reload, setReload] = useState(0);
  /** Документ не прочитался (повреждён или под паролем). */
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let alive = true;
    setBroken(false);
    api.readFile(folder, path).then(
      async (f) => {
        const h = f.kind === 'text' ? await highlight(path, f.text).catch(() => null) : null;
        if (!alive) return;
        setError('');
        setFile(f);
        setHtml(h);
      },
      (e) => alive && setError((e as Error).message),
    );
    return () => {
      alive = false;
    };
  }, [folder, path, rev, reload]);

  const text = file?.kind === 'text' ? file.text.replace(/\r\n/g, '\n') : null;
  const count = text === null ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  let body: ReactNode = null;
  if (error) body = <div className="pane-note">{error}</div>;
  else if (text !== null)
    body =
      text === '' ? (
        <div className="pane-note">Файл пустой</div>
      ) : (
        <div className="file-code">
          <pre className="file-lines" aria-hidden="true">
            {Array.from({ length: count }, (_, i) => i + 1).join('\n')}
          </pre>
          <pre>{html === null ? <code>{text}</code> : <code dangerouslySetInnerHTML={{ __html: html }} />}</pre>
        </div>
      );
  else if (file?.kind === 'image')
    body = (
      <div className="file-image">
        <img src={`${api.previewUrl(folder, path)}?v=${encodeURIComponent(rev)}-${reload}`} alt={path} />
      </div>
    );
  else if (file?.kind === 'doc') body = null;
  else if (file && file.kind !== 'text')
    body = (
      <div className="pane-note">
        {NOTE[file.kind as keyof typeof NOTE]}
        {file.kind !== 'gone' && (
          <button className="btn small" onClick={onReveal}>
            <I.Folder size={14} />
            Показать в Проводнике
          </button>
        )}
      </div>
    );

  return (
    <>
      <PaneBar
        address={path}
        left={
          <RefreshButton onClick={() => setReload((n) => n + 1)} />
        }
        right={
          <>
            {/\.html?$/i.test(path) && (
              <button className="icon-btn small" aria-label="Открыть как страницу" data-tip="" onClick={onPage}>
                <I.Eye size={16} />
              </button>
            )}
            {text !== null && (
              <button
                className="icon-btn small"
                aria-label="Копировать"
                data-tip=""
                onClick={async () => {
                  await copyText(text);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? <I.Check size={16} /> : <I.Copy size={16} />}
              </button>
            )}
            <button className="icon-btn small" aria-label="Показать в Проводнике" data-tip="" onClick={onReveal}>
              <I.Folder size={16} />
            </button>
          </>
        }
      />
      {file?.kind === 'doc' && !error && !broken ? (
        <DocFileView key={rev + reload} name={path} url={api.previewUrl(folder, path)} onFail={() => setBroken(true)} />
      ) : (
        <div className="pane-scroll code">{broken ? <div className="pane-note">Документ не открылся</div> : body}</div>
      )}
    </>
  );
}

// ---------- Изменения ----------

const STATUS: Record<FileChange['status'], string> = { new: 'Новый', edited: '', deleted: 'Удалён', moved: 'Перенесён' };
/** Большие изменения сначала свёрнуты, чтобы список читался. */
const OPEN_UP_TO = 300;

/** Возвращённый файл ещё немного остаётся в списке, чтобы плавно свернуться. */
function useLeaving(list: FileChange[] | null): (FileChange & { gone?: boolean })[] {
  const last = useRef<FileChange[]>([]);
  const [gone, setGone] = useState<FileChange[]>([]);
  useEffect(() => {
    if (!list) return;
    const left = last.current.filter((c) => !list.some((x) => x.path === c.path));
    last.current = list;
    setGone(left);
    if (!left.length) return;
    const t = window.setTimeout(() => setGone([]), 220);
    return () => window.clearTimeout(t);
  }, [list]);
  const now = list ?? [];
  const extra = gone.filter((c) => !now.some((x) => x.path === c.path)).map((c) => ({ ...c, gone: true }));
  return extra.length ? [...now, ...extra].sort((a, b) => a.path.localeCompare(b.path, 'ru', { numeric: true })) : now;
}

export function ChangesView({
  folder,
  turns,
  rev,
  busy,
  onOpen,
  onRevert,
}: {
  folder: string;
  turns: string[];
  rev: string;
  /** Агент работает — откатывать нельзя. */
  busy: boolean;
  onOpen: (path: string) => void;
  /** path — один файл, null — все. */
  onRevert: (path: string | null) => void;
}) {
  const { changes, error, load } = useChanges(folder, turns, rev);
  /** Что человек раскрыл или свернул сам. */
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const list = useLeaving(changes);
  const sum = total(changes ?? []);
  const n = changes?.length ?? 0;
  const word = n % 10 === 1 && n % 100 !== 11 ? 'файл' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'файла' : 'файлов';

  return (
    <>
      <PaneBar
        address={
          n ? (
            <>
              {n} {word} <Delta {...sum} />
            </>
          ) : (
            'Изменения'
          )
        }
        left={
          <RefreshButton onClick={() => void load()} />
        }
        right={
          n > 0 && (
            <button className="btn small tool-open" disabled={busy} onClick={() => onRevert(null)}>
              <I.Undo size={14} />
              Откатить всё
            </button>
          )
        }
      />
      <div className="pane-scroll">
        {error && <div className="pane-note">{error}</div>}
        {!error && changes && list.length === 0 && <div className="pane-note">Изменений нет</div>}
        {list.map((c) => {
          const lines = c.hunks.length > 0;
          const open = lines && (picked[c.path] ?? c.added + c.removed <= OPEN_UP_TO);
          return (
            <section key={c.path} className={'change' + (c.gone ? ' gone' : '')}>
              <div className="change-in">
                <div className="change-head">
                  <button className="change-name" aria-expanded={lines ? open : undefined} disabled={!lines} onClick={() => setPicked({ ...picked, [c.path]: !open })}>
                    <span className={'tree-caret' + (open ? ' open' : '')}>{lines && <I.CaretRight size={12} />}</span>
                    <span className="activity-name">{c.from ? `${c.from} → ${c.path}` : c.path}</span>
                    {STATUS[c.status] && <span className={'change-status ' + c.status}>{STATUS[c.status]}</span>}
                    <Delta added={c.added} removed={c.removed} />
                  </button>
                  {c.status !== 'deleted' && (
                    <button className="icon-btn small" aria-label="Открыть файл" data-tip="" onClick={() => onOpen(c.path)}>
                      <I.File size={16} />
                    </button>
                  )}
                  <button className="icon-btn small" aria-label="Вернуть, как было" data-tip="" disabled={busy} onClick={() => onRevert(c.path)}>
                    <I.Undo size={16} />
                  </button>
                </div>
                {lines && (
                  <Reveal open={open}>
                    <div className="change-body">
                      <div className="change-lines">
                        {c.hunks.map((h, i) => (
                          <div key={i} className="change-hunk">
                            {h.map((l, k) => (
                              <div key={k} className={'dl' + (l.t === '+' ? ' add' : l.t === '-' ? ' del' : '')}>
                                <span className="dl-n">{l.t === '-' ? l.a : l.b}</span>
                                <span className="dl-t">{l.t === '-' ? '−' : l.t}</span>
                                <span className="dl-s">{l.s || ' '}</span>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                      {c.cut && <div className="activity-empty">Показана только часть изменений</div>}
                    </div>
                  </Reveal>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
