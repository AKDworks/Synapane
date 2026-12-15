import { createContext, useContext, useState, type ReactNode } from 'react';
import * as I from '../icons';
import type { ToolRun } from '../api';
import { describeRun, parseArgs, plural, runPath, toolKind } from '../agent';

/**
 * Связь строк действий с App: ответ на «Записать? / Выполнить?» (App ждёт его в цикле агента)
 * и просмотр сайта в панели справа (url — адрес dev-сервера или файла из рабочей папки).
 */
export const AgentContext = createContext<{
  decide: (callId: string, ok: boolean) => void;
  openPreview: (url: string, title: string) => void;
  /** Адрес файла рабочей папки этого чата для просмотра; null — папки нет. */
  fileUrl: (path: string) => string | null;
  /** Открыть документ программой по умолчанию или показать в Проводнике. */
  openFile: (folder: string, path: string, reveal: boolean) => void;
  /** Показать документ в панели справа (как артефакт). */
  openDoc: (run: ToolRun) => void;
}>({ decide: () => {}, openPreview: () => {}, fileUrl: () => null, openFile: () => {}, openDoc: () => {} });

/**
 * Плавное раскрытие (высота 0 → своя, как у «Размышлений»). Содержимое рисуется с первого открытия
 * и остаётся — чтобы и закрытие было плавным.
 */
function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  return (
    <div className={'tool-collapse' + (open ? ' open' : '')} aria-hidden={!open}>
      <div className="tool-collapse-inner">{shown && children}</div>
    </div>
  );
}

function RunIcon({ run }: { run: ToolRun }) {
  if (run.status === 'error') return <I.Warning size={15} />;
  if (run.status === 'denied' || run.status === 'stopped') return <I.Denied size={15} />;
  const kind = toolKind(run.name);
  if (kind === 'command' || kind === 'output' || kind === 'stop') return <I.TerminalCmd size={15} />;
  if (kind === 'doc')
    return run.name === 'make_presentation' ? <I.Slides size={15} /> : run.name === 'make_spreadsheet' ? <I.Sheet size={15} /> : <I.Doc size={15} />;
  if (kind === 'delete') return <I.Delete size={15} />;
  if (kind === 'move') return <I.Rename size={15} />;
  if (kind === 'list') return <I.ListFiles size={15} />;
  if (kind === 'read') return <I.FileRead size={15} />;
  if (kind === 'edit') return <I.FileEdit size={15} />;
  return <I.FileNew size={15} />;
}

/** Что показать, если развернуть строку. */
function RunBody({ run }: { run: ToolRun }) {
  const a = parseArgs(run.arguments);
  const kind = toolKind(run.name);
  // Команда: сама команда и её вывод, как в терминале
  if (kind === 'command') {
    const cmd = typeof a.command === 'string' ? a.command : '';
    return (
      <pre className={'tool-out code' + (run.status === 'error' ? ' error' : '')}>
        <span className="cmd-line">{'> ' + cmd + (typeof a.cwd === 'string' && a.cwd ? `   (в ${a.cwd})` : '')}</span>
        {run.output ? '\n' + run.output : ''}
      </pre>
    );
  }
  if (run.status === 'error') return <pre className="tool-out error">{run.output}</pre>;
  if (kind === 'write' && typeof a.content === 'string') return <pre className="tool-out code">{a.content}</pre>;
  if (kind === 'edit' && typeof a.old_text === 'string') {
    return (
      <pre className="tool-out code diff">
        {a.old_text.split('\n').map((l, i) => (
          <span key={'o' + i} className="del">
            {'- ' + l + '\n'}
          </span>
        ))}
        {String(a.new_text ?? '')
          .split('\n')
          .map((l, i) => (
            <span key={'n' + i} className="add">
              {'+ ' + l + '\n'}
            </span>
          ))}
      </pre>
    );
  }
  if (run.output) return <pre className="tool-out">{run.output}</pre>;
  return null;
}

function hasBody(run: ToolRun) {
  if (run.status === 'running' || run.status === 'queued') return false;
  const a = parseArgs(run.arguments);
  return !!run.output || typeof a.content === 'string' || typeof a.old_text === 'string' || typeof a.command === 'string';
}

/** Что можно открыть в панели: запущенный сайт (адрес) или записанная страница .html (адрес — по нажатию). */
function previewOf(run: ToolRun): { url?: string; file?: string; title: string } | null {
  if (run.status !== 'done') return null;
  if (run.info?.url) return { url: run.info.url, title: run.info.url.replace(/^https?:\/\//, '') };
  const p = runPath(run);
  if ((run.name === 'write_file' || run.name === 'edit_file') && /\.html?$/i.test(p)) {
    // index.html проекта на Vite/React сам по себе не работает — его открывают через запущенный сервер
    const content = String(parseArgs(run.arguments).content ?? parseArgs(run.arguments).new_text ?? '');
    if (/<script[^>]+type=["']module["'][^>]+src=["']\/(src\/)?[\w./-]+\.(jsx?|tsx?)["']/i.test(content)) return null;
    return { file: p, title: p };
  }
  return null;
}

/** Одна строка действия: «Создал index.html · 48 строк». По клику — содержимое. */
function ToolRow({ run }: { run: ToolRun }) {
  const [open, setOpen] = useState(false);
  const { decide, openPreview, fileUrl, openFile, openDoc } = useContext(AgentContext);
  const { title, meta } = describeRun(run);
  // Ждём «Выполнить?» — команду показываем сразу, её надо видеть, прежде чем разрешать
  const kind = toolKind(run.name);
  const pending = run.status === 'pending';
  const expandable = hasBody(run) && !(pending && kind === 'command');
  const preview = previewOf(run);
  const open_ = () => {
    const url = preview?.url ?? (preview?.file ? fileUrl(preview.file) : null);
    if (url) openPreview(url, preview!.title);
  };
  const row = (
    <button
      className={'tool-row ' + run.status + (open ? ' open' : '')}
      onClick={() => expandable && setOpen((o) => !o)}
      disabled={!expandable}
      aria-expanded={expandable ? open : undefined}
    >
      <span className={'tool-icon' + (run.status === 'running' ? ' busy' : '')}>
        <RunIcon run={run} />
      </span>
      <span className={'tool-title' + (run.status === 'running' ? ' shimmer' : '')}>{title}</span>
      {meta && <span className="tool-meta">{meta}</span>}
      {expandable ? <I.Chevron size={15} className="tool-chevron" /> : <span className="tool-chevron-space" />}
    </button>
  );
  const body =
    pending && kind === 'command' ? (
      <div className="tool-body">
        <RunBody run={run} />
      </div>
    ) : (
      expandable && (
        <Collapse open={open}>
          <div className="tool-body">
            <RunBody run={run} />
          </div>
        </Collapse>
      )
    );
  if (!pending) {
    return (
      <div className="tool-item">
        <div className="tool-row-wrap">
          {row}
          {preview && (
            <button className="btn small tool-open" onClick={open_}>
              <I.Eye size={13} />
              Открыть
            </button>
          )}
          {/* Документ: открыть в Word/PowerPoint/Excel или показать файл в папке */}
          {run.status === 'done' && run.info?.file && run.info.folder && (
            <>
              <button className="btn small tool-open" onClick={() => openDoc(run)}>
                <I.Eye size={13} />
                Открыть
              </button>
              <button className="icon-btn small tool-open" aria-label="Показать в папке" onClick={() => openFile(run.info!.folder!, run.info!.file!, true)}>
                <I.Folder size={15} />
              </button>
            </>
          )}
        </div>
        {body}
      </div>
    );
  }
  const [yes, no] =
    kind === 'command'
      ? ['Выполнить', 'Не выполнять']
      : kind === 'edit'
        ? ['Изменить', 'Не менять']
        : kind === 'delete'
          ? ['Удалить', 'Не удалять']
          : kind === 'move'
            ? ['Переименовать', 'Не переименовывать']
            : ['Записать', 'Не записывать'];
  return (
    <div className="tool-confirm">
      {row}
      {body}
      <div className="tool-confirm-actions">
        <button className="btn small primary" autoFocus onClick={() => decide(run.id, true)}>
          {yes}
        </button>
        <button className="btn small" onClick={() => decide(run.id, false)}>
          {no}
        </button>
      </div>
    </div>
  );
}

/**
 * Несколько правок одного файла подряд (модель часто меняет файл кусками) — одна строка:
 * «Изменил style.css · 4 замены». По клику — все изменения. Правки, ждущие «Изменить?», — отдельными карточками.
 */
function EditGroupRow({ runs }: { runs: ToolRun[] }) {
  const [open, setOpen] = useState(false);
  const file = runPath(runs[0]) || 'файл';
  const busy = runs.some((r) => r.status === 'running' || r.status === 'queued');
  const done = runs.filter((r) => r.status === 'done');
  const errors = runs.filter((r) => r.status === 'error');
  const replaced = done.reduce((s, r) => s + (r.info?.replaced ?? 1), 0);
  let title: string;
  let status: ToolRun['status'];
  const meta: string[] = [];
  if (busy) {
    title = `Изменяю ${file}…`;
    status = 'running';
    meta.push(plural(runs.length, 'правка', 'правки', 'правок'));
  } else {
    status = done.length ? 'done' : errors.length ? 'error' : 'denied';
    title = done.length ? `Изменил ${file}` : errors.length ? `Не удалось изменить ${file}` : `Не изменил ${file}`;
    if (replaced) meta.push(plural(replaced, 'замена', 'замены', 'замен'));
    if (errors.length) meta.push(`ошибок: ${errors.length}`);
    if (!done.length && !errors.length) meta.push('отклонено');
  }
  const expandable = !busy;
  return (
    <div className="tool-item">
      <button
        className={'tool-row ' + status + (open ? ' open' : '')}
        onClick={() => expandable && setOpen((o) => !o)}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
      >
        <span className={'tool-icon' + (busy ? ' busy' : '')}>
          <RunIcon run={{ ...runs[0], status }} />
        </span>
        <span className={'tool-title' + (busy ? ' shimmer' : '')}>{title}</span>
        <span className="tool-meta">{meta.join(', ')}</span>
        {expandable ? <I.Chevron size={15} className="tool-chevron" /> : <span className="tool-chevron-space" />}
      </button>
      {expandable && (
        <Collapse open={open}>
          <div className="tool-body tool-body-list">
            {runs.map((r) => (
              <RunBody key={r.id} run={r} />
            ))}
          </div>
        </Collapse>
      )}
    </div>
  );
}

type Item = { run: ToolRun } | { group: ToolRun[] };

/** Подряд идущие правки одного файла склеиваем в одну строку. */
function groupRuns(runs: ToolRun[]): Item[] {
  const out: Item[] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    const groupable = r.name === 'edit_file' && r.status !== 'pending';
    const prev = last && ('group' in last ? last.group[last.group.length - 1] : last.run);
    if (groupable && prev && prev.name === 'edit_file' && prev.status !== 'pending' && runPath(prev) === runPath(r)) {
      if ('group' in last) last.group.push(r);
      else out[out.length - 1] = { group: [prev, r] };
    } else out.push({ run: r });
  }
  return out;
}

export function ToolRuns({ runs }: { runs: ToolRun[] }) {
  if (!runs.length) return null;
  return (
    <div className="tool-runs">
      {groupRuns(runs).map((it) =>
        'group' in it ? <EditGroupRow key={it.group[0].id} runs={it.group} /> : <ToolRow key={it.run.id} run={it.run} />,
      )}
    </div>
  );
}
