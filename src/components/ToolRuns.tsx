import { createContext, useContext, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { api, type ToolRun } from '../api';
import { describeRun, parseArgs, plural, runPath, toolKind, type ToolKind } from '../agent';
import { DrawingCard, imageBox } from './ImageDrawing';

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
  /** Открыть картинку во весь экран (model — какой нейросетью нарисована). */
  openImage: (src: string, model?: string) => void;
}>({ decide: () => {}, openPreview: () => {}, fileUrl: () => null, openFile: () => {}, openDoc: () => {}, openImage: () => {} });

/**
 * Плавное раскрытие (высота 0 → своя, как у «Размышлений»). Содержимое рисуется с первого открытия
 * и остаётся — чтобы и закрытие было плавным.
 */
/**
 * Блок в чате и в панели: открывается и закрывается сразу, как «Показать ещё» у длинного сообщения.
 * Плавно его раскрывать нельзя: длинный список команд каждый кадр сдвигал бы весь чат под собой.
 */
export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  return shown ? <div hidden={!open}>{children}</div> : null;
}

export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  return (
    <div className={'tool-collapse' + (open ? ' open' : '')} aria-hidden={!open}>
      <div className="tool-collapse-inner">{shown && children}</div>
    </div>
  );
}

function RunIcon({ run }: { run: ToolRun }) {
  if (run.status === 'error') return <I.Warning size={16} />;
  if (run.status === 'denied' || run.status === 'stopped') return <I.Denied size={16} />;
  const kind = toolKind(run.name);
  if (kind === 'command' || kind === 'output' || kind === 'stop') return <I.TerminalCmd size={16} />;
  if (kind === 'search' || kind === 'grep') return <I.Search size={16} />;
  if (kind === 'page') return <I.Globe size={16} />;
  if (kind === 'image') return <I.ImageAdd size={16} />;
  if (kind === 'memory') return <I.Brain size={16} />;
  if (kind === 'doc')
    return run.name === 'make_presentation' ? <I.Slides size={16} /> : run.name === 'make_spreadsheet' ? <I.Sheet size={16} /> : <I.Doc size={16} />;
  if (kind === 'delete') return <I.Delete size={16} />;
  if (kind === 'move') return <I.Rename size={16} />;
  if (kind === 'list') return <I.ListFiles size={16} />;
  if (kind === 'read') return <I.FileRead size={16} />;
  if (kind === 'edit') return <I.FileEdit size={16} />;
  return <I.FileNew size={16} />;
}

const siteOf = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0];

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
  // Поиск и страницы: сами ссылки, их можно открыть и проверить
  if (run.info?.links?.length)
    return (
      <div className="tool-links">
        {run.info.links.map((l) => (
          <a key={l.url} href={l.url} target="_blank" rel="noreferrer">
            <span>{l.title}</span>
            <i>{siteOf(l.url)}</i>
          </a>
        ))}
      </div>
    );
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
  // Картинка видна и так; раскрывать — только чтобы прочитать ошибку
  if (toolKind(run.name) === 'image') return run.status === 'error';
  if (toolKind(run.name) === 'memory') return false;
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
  const { decide, openPreview, fileUrl, openFile, openDoc, openImage } = useContext(AgentContext);
  /** Картинку удалили из галереи — вместо неё короткая надпись. */
  const [broken, setBroken] = useState(false);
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
  /** Документ, который можно открыть в своей программе. */
  const doc = run.status === 'done' && run.info?.file && run.info.folder;
  // Справа есть кнопки — стрелка встаёт после них, у самого края, как в остальных строках
  const extras = !pending && (!!preview || !!doc);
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
      {/* Адрес сайта показываем в самой плашке «Открыть» — здесь не повторяем */}
      {meta && !preview?.url && <span className="tool-meta">{meta}</span>}
      {extras ? null : expandable ? <I.Chevron size={16} className="tool-chevron" /> : <span className="tool-chevron-space" />}
    </button>
  );
  const body =
    pending && kind === 'command' ? (
      <div className="tool-body">
        <RunBody run={run} />
      </div>
    ) : (
      expandable && (
        <Reveal open={open}>
          <div className="tool-body">
            <RunBody run={run} />
          </div>
        </Reveal>
      )
    );
  if (!pending) {
    return (
      <div className="tool-item">
        <div className="tool-row-wrap">
          {row}
          {preview && (
            // Плашка: сайт — с адресом, страница — «Открыть»; стрелка — откроется в панели справа
            <button className="open-chip" aria-label="Открыть в панели" onClick={open_}>
              <I.Globe size={14} className="open-chip-icon" />
              <span className="open-chip-label">{preview.url ? preview.title.replace(/\/$/, '') : 'Открыть'}</span>
              <I.Forward size={12} className="open-chip-go" />
            </button>
          )}
          {/* Документ: открыть в Word/PowerPoint/Excel или показать файл в папке */}
          {doc && (
            <>
              <button className="open-chip" onClick={() => openDoc(run)}>
                <I.External size={14} className="open-chip-icon" />
                <span className="open-chip-label">Открыть</span>
              </button>
              <button className="icon-btn small tool-open" aria-label="Показать в Проводнике" data-tip="" onClick={() => openFile(run.info!.folder!, run.info!.file!, true)}>
                <I.Folder size={16} />
              </button>
            </>
          )}
          {extras &&
            (expandable ? (
              <button className={'tool-more' + (open ? ' open' : '')} aria-label="Подробности" data-tip="" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                <I.Chevron size={16} className="tool-chevron" />
              </button>
            ) : (
              <span className="tool-chevron-space" />
            ))}
        </div>
        {body}
        {/* Картинка рисуется — карточка с «Волной» и процентами */}
        {kind === 'image' && (run.status === 'running' || run.status === 'queued') && (
          <DrawingCard stage={run.info?.stage} step={run.info?.step} steps={run.info?.steps} />
        )}
        {/* Нарисованная картинка — на том же месте и того же размера, по нажатию во весь экран */}
        {run.status === 'done' && run.info?.image && (
          <div className="tool-image" style={imageBox(parseArgs(run.arguments).shape)}>
            {broken ? (
              <span className="tool-image-gone">Изображение удалено</span>
            ) : (
              <>
                <button className="images-open" aria-label="Открыть изображение" onClick={() => openImage(api.imageUrl(run.info!.image!), run.info!.imageModel)}>
                  <img src={api.imageUrl(run.info.image)} alt="" onError={() => setBroken(true)} />
                </button>
                {/* В углу при наведении: посмотреть целиком и скачать — как на странице «Изображения» */}
                <button className="tile-eye second" aria-label="Посмотреть изображение" data-tip="" onClick={() => openImage(api.imageUrl(run.info!.image!), run.info!.imageModel)}>
                  <I.Eye size={16} />
                </button>
                <a className="tile-eye" aria-label="Скачать изображение" data-tip="" href={api.imageUrl(run.info.image)} download={`synapane-${run.info.image}.png`}>
                  <I.Download size={16} />
                </a>
              </>
            )}
          </div>
        )}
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
            : kind === 'page'
              ? ['Открыть', 'Не открывать']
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
        {expandable ? <I.Chevron size={16} className="tool-chevron" /> : <span className="tool-chevron-space" />}
      </button>
      {expandable && (
        <Reveal open={open}>
          <div className="tool-body tool-body-list">
            {runs.map((r) => (
              <RunBody key={r.id} run={r} />
            ))}
          </div>
        </Reveal>
      )}
    </div>
  );
}

const VERBS: Record<string, [done: string, busy: string]> = {
  write_file: ['Создал', 'Создаю'],
  edit_file: ['Изменил', 'Изменяю'],
  read_file: ['Прочитал', 'Читаю'],
};
const fileName = (r: ToolRun) => (runPath(r) || 'файл').split(/[\\/]/).pop()!;

/** Действия, которые сворачиваются вместе с файловыми. Документы, картинки и память — всегда своей строкой. */
const BATCH_KINDS = new Set<ToolKind>(['command', 'output', 'stop', 'list', 'grep', 'read', 'write', 'edit', 'delete', 'move', 'search', 'page']);

/** «Выполнил 17 команд, прочитал 2 файла, изменил 1»: слово «файл» — только у первого файлового действия. */
function batchTitle(runs: ToolRun[]): string {
  const kinds = new Map<ToolKind, ToolRun[]>();
  for (const r of runs) {
    const kind = toolKind(r.name);
    kinds.set(kind, [...(kinds.get(kind) ?? []), r]);
  }
  let named = false;
  const files = (verb: string, n: number) => {
    const text = `${verb} ${named ? n : plural(n, 'файл', 'файла', 'файлов')}`;
    named = true;
    return text;
  };
  const text = [...kinds]
    .map(([kind, list]) => {
      // Один файл, прочитанный по частям, — это один файл
      const n = new Set(list.map((r) => runPath(r) || 'файл')).size;
      if (kind === 'command') return `выполнил ${plural(list.length, 'команду', 'команды', 'команд')}`;
      if (kind === 'output') return 'посмотрел вывод';
      if (kind === 'stop') return `остановил ${plural(list.length, 'процесс', 'процесса', 'процессов')}`;
      if (kind === 'list') return 'посмотрел список файлов';
      if (kind === 'grep') return 'искал в файлах';
      if (kind === 'search') return list.length > 1 ? `искал ${plural(list.length, 'раз', 'раза', 'раз')}` : 'искал в интернете';
      if (kind === 'page') return `прочитал ${plural(new Set(list.map((r) => String(parseArgs(r.arguments).url))).size, 'страницу', 'страницы', 'страниц')}`;
      if (kind === 'delete') return files('удалил', n);
      if (kind === 'move') return files('переименовал', list.length);
      return files(kind === 'read' ? 'прочитал' : kind === 'edit' ? 'изменил' : 'создал', n);
    })
    .join(', ');
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * Несколько действий подряд — одна строка: «Создал 8 файлов, изменил 1 · accounts.ts, …»,
 * «Прочитал style.css · 2 части», «Выполнил 17 команд, прочитал 2 файла». По клику — те же подробные строки.
 */
function BatchRow({ runs }: { runs: ToolRun[] }) {
  const [open, setOpen] = useState(false);
  const current = runs.find((r) => r.status === 'running') ?? runs.find((r) => r.status === 'queued');
  const busy = !!current;
  const errors = runs.filter((r) => r.status === 'error').length;
  const onlyFiles = runs.every((r) => r.name in VERBS);
  const files = [...new Set(runs.map(fileName))];
  let title: string;
  let meta: string[] = [];
  if (!onlyFiles) {
    // Пока работает — видно, что делается сейчас и сколько уже набралось; потом — итог
    title = current ? describeRun(current).title : batchTitle(runs);
    if (current) meta.push(plural(runs.length, 'действие', 'действия', 'действий'));
  } else if (new Set(runs.map((r) => r.name)).size === 1) {
    const name = runs[0].name;
    const verb = VERBS[name][busy ? 1 : 0];
    const one = files.length === 1;
    title = one ? `${verb} ${runPath(runs[0]) || files[0]}` : `${verb} ${plural(files.length, 'файл', 'файла', 'файлов')}`;
    if (busy) title += '…';
    meta = [
      one ? (name === 'read_file' ? plural(runs.length, 'часть', 'части', 'частей') : plural(runs.length, 'правка', 'правки', 'правок')) : files.join(', '),
    ];
  } else {
    title = batchTitle(runs) + (busy ? '…' : '');
    meta = [files.join(', ')];
  }
  if (errors) meta.push(`ошибок: ${errors}`);
  // Файлы дописываются быстро, а команда может идти долго — уже готовое можно посмотреть, не дожидаясь конца
  const expandable = !busy || !onlyFiles;
  const status: ToolRun['status'] = busy ? 'running' : errors === runs.length ? 'error' : 'done';
  return (
    <div className="tool-item">
      <button
        className={'tool-row ' + status + (open ? ' open' : '')}
        onClick={() => expandable && setOpen((o) => !o)}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
      >
        <span className={'tool-icon' + (busy ? ' busy' : '')}>
          <RunIcon run={{ ...(current ?? runs[0]), status }} />
        </span>
        <span className={'tool-title' + (busy ? ' shimmer' : '')}>{title}</span>
        {!!meta.length && <span className="tool-meta">{meta.join(', ')}</span>}
        {expandable ? <I.Chevron size={16} className="tool-chevron" /> : <span className="tool-chevron-space" />}
      </button>
      {expandable && (
        <Reveal open={open}>
          <div className="tool-batch">
            {runs.map((r) => (
              <ToolRow key={r.id} run={r} />
            ))}
          </div>
        </Reveal>
      )}
    </div>
  );
}

type Item = { run: ToolRun } | { group: ToolRun[] } | { batch: ToolRun[] };

/** Можно ли свернуть с соседями: команды и работа с файлами, кроме ждущих ответа, отклонённых и остановленных. */
const batchable = (r: ToolRun) => BATCH_KINDS.has(toolKind(r.name)) && !['pending', 'denied', 'stopped'].includes(r.status);

/** Подряд идущие действия склеиваем: правки одного файла — с общим списком изменений, остальное — списком строк. */
function groupRuns(runs: ToolRun[]): Item[] {
  // Кнопка «Открыть» нужна одна на сайт или страницу: отдельной строкой остаётся последнее действие с ней
  const opens = new Map<string, ToolRun>();
  for (const r of runs) {
    const p = previewOf(r);
    if (p) opens.set(p.title, r);
  }
  const alone = new Set(opens.values());
  const joins = (r: ToolRun) => batchable(r) && !alone.has(r);
  const chunks: ToolRun[][] = [];
  for (const r of runs) {
    const last = chunks[chunks.length - 1];
    if (last && joins(r) && joins(last[0])) last.push(r);
    else chunks.push([r]);
  }
  return chunks.map((c): Item => {
    if (c.length === 1) return { run: c[0] };
    const sameFile = new Set(c.map((r) => runPath(r))).size === 1;
    return c.every((r) => r.name === 'edit_file') && sameFile ? { group: c } : { batch: c };
  });
}

export function ToolRuns({ runs }: { runs: ToolRun[] }) {
  if (!runs.length) return null;
  return (
    <div className="tool-runs">
      {groupRuns(runs).map((it) =>
        'group' in it ? (
          <EditGroupRow key={it.group[0].id} runs={it.group} />
        ) : 'batch' in it ? (
          <BatchRow key={it.batch[0].id} runs={it.batch} />
        ) : (
          <ToolRow key={it.run.id} run={it.run} />
        ),
      )}
    </div>
  );
}
