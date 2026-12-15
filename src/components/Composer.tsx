import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import * as I from '../icons';
import { REASONING_LEVELS, type AttachedFile, type Settings } from '../api';
import { COMMANDS, type SlashCommand } from '../commands';
import { formatBytes, type ContextPart } from '../utils';
import { GpuMeter } from './GpuMeter';
import { Presence, useDismiss } from './Overlays';
import { cachedModels, refreshModels } from './Pages';
import type { SetupInfo } from '../api';

interface Props {
  images: string[];
  files: AttachedFile[];
  onAddFiles: (files: File[]) => void;
  /** Открыть окно выбора файлов / папки. */
  onPickFiles: () => void;
  onPickFolder: () => void;
  onRemoveImage: (index: number) => void;
  /** Убрать файл (по имени) или целую папку (folder). */
  onRemoveFile: (name: string, folder?: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onCommand: (name: string) => void;
  streaming: boolean;
  voiceEnabled: boolean;
  onMic: () => void;
  autoFocusKey: string;
  /** Из чего состоит контекст модели (без текста черновика). */
  context: { parts: ContextPart[]; exact: boolean };
  chat: Settings['chat'];
  onChatChange: (c: Settings['chat']) => void;
  /** Проект чата (рабочая папка + чаты в ней); null — обычный чат без папки. */
  project: { id: string; name: string } | null;
  /** Все проекты — для меню под полем ввода. */
  projects: { id: string; name: string; folder?: string }[];
  onProjectChange: (projectId: string | null) => void;
  /** Окно Windows «Выбор папки». */
  onPickWorkFolder: () => void;
  /** «Начать с нуля» — новая пустая папка. */
  onNewWorkFolder: () => void;
  /** Сжать контекст (нет — сейчас сжимать нечего или модель занята). */
  onCompact?: () => void;
  /** Открыть прикреплённую картинку на весь экран. */
  onOpenImage: (src: string) => void;
  sendKey: 'enter' | 'ctrl-enter';
  /** Название модели и размер её памяти — от сервера. */
  modelName: string;
  /** Включить другую скачанную модель (путь к файлу). */
  onSwitchModel: (path: string) => void;
  /** Открыть страницу «Модели». */
  onOpenModels: () => void;
  contextSize: number;
  /** Видеокарта: скорость ответа, модель выгружена, «Освободить» и «Загрузить». */
  gpu: { tps?: number; asleep: boolean; locked?: boolean; onUnload: () => Promise<void>; onWake: () => void };
}

/** Кнопка-переключатель под полем ввода с выпадающим списком вверх. */
function Chip({
  icon,
  label,
  muted,
  tone,
  children,
}: {
  icon?: ReactNode;
  label: string;
  muted?: string;
  /** danger — красный (режим «Полный доступ»). */
  tone?: 'danger';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  return (
    <div className="chip-wrap" ref={ref}>
      <button className={'chip' + (open ? ' open' : '') + (tone ? ' ' + tone : '')} onClick={() => setOpen((o) => !o)}>
        {icon}
        <span>{label}</span>
        {muted && <span className="chip-muted">{muted}</span>}
        <I.Caret size={12} className="chip-caret" />
      </button>
      <Presence when={open}>{() => <div className="menu chip-menu">{children(() => setOpen(false))}</div>}</Presence>
    </div>
  );
}

function Option({
  active,
  title,
  description,
  disabled,
  onClick,
}: {
  active: boolean;
  title: string;
  description?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={'option' + (active ? ' active' : '')} disabled={disabled} onClick={onClick}>
      <span className="option-text">
        <span className="option-title">{title}</span>
        {description && <span className="option-desc">{description}</span>}
      </span>
      {active && <I.Check size={15} className="option-check" />}
    </button>
  );
}

/** Скачанные модели в меню под полем ввода. Пока список не пришёл, видна только текущая. */
function ModelList({ current, locked, onPick }: { current: string; locked?: boolean; onPick: (path: string) => void }) {
  const [info, setInfo] = useState<SetupInfo | null>(cachedModels());
  useEffect(() => {
    refreshModels().then(setInfo, () => {});
  }, []);
  const models = info?.models ?? [];
  const isCurrent = (m: { path: string; name: string }) =>
    info?.model ? m.path.toLowerCase() === info.model.toLowerCase() : m.name === current;
  if (!models.some(isCurrent)) return <Option active title={current} onClick={() => {}} />;
  return (
    <>
      {models.map((m) => (
        <Option
          key={m.path}
          active={isCurrent(m)}
          disabled={locked && !isCurrent(m)}
          title={m.name}
          onClick={() => !isCurrent(m) && onPick(m.path)}
        />
      ))}
    </>
  );
}

/** Меню проекта — как в Claude Code: недавние проекты (папки), «Открыть папку», «Начать с нуля». */
function ProjectMenu({
  projects,
  current,
  onPick,
  onOpen,
  onNew,
}: {
  projects: { id: string; name: string; folder?: string }[];
  current: string | null;
  onPick: (id: string | null) => void;
  onOpen: () => void;
  onNew: () => void;
}) {
  const recent = projects.slice(0, 6);
  return (
    <div className="pmenu">
      {recent.length > 0 && (
        <>
          <div className="menu-label">Проекты</div>
          {recent.map((pr) => (
            <button key={pr.id} className="pmenu-item" onClick={() => onPick(pr.id)}>
              {pr.folder ? <I.Folder size={15} /> : <I.Projects size={15} />}
              <span className="pmenu-name">{pr.name}</span>
              {current === pr.id && <I.Check size={15} className="option-check" />}
            </button>
          ))}
          <div className="menu-sep" />
        </>
      )}
      <button className="pmenu-item" onClick={onOpen}>
        <I.WorkFolder size={15} />
        <span className="pmenu-name">Открыть папку</span>
      </button>
      <button className="pmenu-item" onClick={onNew}>
        <I.NewFolder size={15} />
        <span className="pmenu-name">Начать с нуля</span>
      </button>
      {current && (
        <button className="pmenu-item" onClick={() => onPick(null)}>
          <I.Close size={15} />
          <span className="pmenu-name">Без проекта</span>
        </button>
      )}
    </div>
  );
}

const PART_COLOR: Record<ContextPart['id'], string> = {
  rules: 'var(--ctx-rules)',
  profile: 'var(--ctx-profile)',
  summary: 'var(--ctx-summary)',
  messages: 'var(--ctx-messages)',
  attachments: 'var(--ctx-attachments)',
};

const fmtK = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(1).replace('.', ',')} тыс.` : n.toLocaleString('ru-RU'));
const fmtPct = (x: number) => `${(x * 100).toFixed(x > 0 && x < 0.1 ? 1 : 0).replace('.', ',')} %`;

/** Кольцо заполненности и подробное окно: что именно занимает память модели. */
function ContextRing({ parts, size, onCompact }: { parts: ContextPart[]; size: number; onCompact?: () => void }) {
  const used = parts.reduce((s, x) => s + x.tokens, 0);
  const pct = Math.min(1, used / size);
  const free = Math.max(0, size - used);
  const r = 7;
  const c = 2 * Math.PI * r;
  const level = pct > 0.9 ? 'danger' : pct > 0.7 ? 'warn' : '';
  const shown = parts.filter((x) => x.tokens > 0);
  return (
    <div className={'context-ring ' + level} tabIndex={0} aria-label={`Контекст занят на ${Math.round(pct * 100)} %`}>
      <svg width="20" height="20" viewBox="0 0 20 20">
        <circle cx="10" cy="10" r={r} className="ring-bg" />
        <circle
          cx="10"
          cy="10"
          r={r}
          className="ring-fg"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          transform="rotate(-90 10 10)"
        />
      </svg>
      <div className="context-pop">
        <div className="ctx-title">Контекст</div>
        <div className="ctx-sub">
          <span className="ctx-used">Использовано: {fmtPct(pct)}</span>
          <span className="ctx-total">
            {fmtK(used)} / {fmtK(size)}
          </span>
        </div>
        <div className="ctx-bar">
          {shown.map((x) => (
            <div key={x.id} style={{ width: `${(x.tokens / size) * 100}%`, background: PART_COLOR[x.id] }} />
          ))}
        </div>
        <div className="ctx-rows">
          {parts.map((x) => (
            <div key={x.id} className={'ctx-row' + (x.tokens ? '' : ' zero')}>
              <span className="ctx-dot" style={{ background: PART_COLOR[x.id] }} />
              <span className="ctx-label">{x.label}</span>
              <span className="ctx-num">{fmtK(x.tokens)}</span>
              <span className="ctx-pct">{fmtPct(x.tokens / size)}</span>
            </div>
          ))}
          <div className="ctx-row free">
            <span className="ctx-dot" />
            <span className="ctx-label">Свободно</span>
            <span className="ctx-num">{fmtK(free)}</span>
            <span className="ctx-pct">{fmtPct(free / size)}</span>
          </div>
        </div>
        <button className="btn small ctx-compact" disabled={!onCompact} onClick={onCompact}>
          <I.Compress size={14} />
          Сжать контекст
        </button>
      </div>
    </div>
  );
}

/** Для какой модели уже подтянут список: меню модели открывается сразу, без задержки. */
let modelsFor = '';

export function Composer(p: Props) {
  useEffect(() => {
    if (!p.modelName || modelsFor === p.modelName) return;
    modelsFor = p.modelName;
    refreshModels().catch(() => {});
  }, [p.modelName]);
  const [text, setText] = useState('');
  const [plusOpen, setPlusOpen] = useState(false);
  const [cmdSel, setCmdSel] = useState(0);
  const [cmdDismissed, setCmdDismissed] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const plusBtnRef = useRef<HTMLButtonElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);

  const hasAttachments = p.images.length > 0 || p.files.length > 0;
  const canSend = !p.streaming && (text.trim().length > 0 || hasAttachments);

  // ---- Слеш-команды ----
  const slashMatch = /^\/(\S*)$/.exec(text);
  const commands: SlashCommand[] = useMemo(
    () => (slashMatch ? COMMANDS.filter((c) => c.name.startsWith(slashMatch[1].toLowerCase())) : []),
    [slashMatch?.[1]],
  );
  const cmdOpen = !!slashMatch && !cmdDismissed && commands.length > 0;
  useEffect(() => setCmdSel(0), [slashMatch?.[1]]);

  const runCommand = (c: SlashCommand) => {
    setText('');
    p.onCommand(c.name);
  };

  // Высота поля подстраивается под текст; полоса прокрутки — только если текст не влезает
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    const max = window.innerHeight * 0.4;
    el.style.height = Math.min(el.scrollHeight, max) + 'px';
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  }, [text]);

  useEffect(() => {
    ta.current?.focus();
  }, [p.autoFocusKey]);


  useDismiss(plusOpen, () => setPlusOpen(false), plusBtnRef, plusMenuRef);

  const send = () => {
    if (!canSend) return;
    p.onSend(text.trim());
    setText('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (cmdOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setCmdSel((s) => (s + 1) % commands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setCmdSel((s) => (s - 1 + commands.length) % commands.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        runCommand(commands[cmdSel]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setCmdDismissed(true);
        return;
      }
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (p.sendKey === 'enter' || ctrl) {
      e.preventDefault();
      send();
    }
  };

  // Файлы из папок показываем одной «плашкой» на папку
  const looseFiles = p.files.filter((f) => !f.folder);
  const folders = [...new Set(p.files.filter((f) => f.folder).map((f) => f.folder!))].map((name) => {
    const list = p.files.filter((f) => f.folder === name);
    return { name, count: list.length, size: list.reduce((s, f) => s + f.size, 0) };
  });

  return (
    <div className="composer-wrap">
      <div className="composer-box">
        {cmdOpen && (
          <div className="slash-menu">
            <div className="menu-label">Команды</div>
            {commands.map((c, i) => (
              <button
                key={c.name}
                className={'slash-item' + (i === cmdSel ? ' selected' : '')}
                onMouseEnter={() => setCmdSel(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  runCommand(c);
                }}
              >
                <span className="slash-name">/{c.name}</span>
                <span className="slash-desc">{c.description}</span>
              </button>
            ))}
          </div>
        )}

        <Presence when={plusOpen}>{() => (
          <div className="menu plus-menu" ref={plusMenuRef}>
            <button
              onClick={() => {
                setPlusOpen(false);
                p.onPickFiles();
              }}
            >
              <I.Attach size={16} /> Добавить файлы или фото <kbd>Ctrl+U</kbd>
            </button>
            <button
              onClick={() => {
                setPlusOpen(false);
                p.onPickFolder();
              }}
            >
              <I.AddFolder size={16} /> Добавить папку
            </button>
            <button
              onClick={() => {
                setPlusOpen(false);
                setText('/');
                setCmdDismissed(false);
                ta.current?.focus();
              }}
            >
              <I.Commands size={16} /> Слеш-команды
            </button>
          </div>
        )}</Presence>

        <div className="composer">
          {hasAttachments && (
            <div className="composer-attachments">
              {p.images.map((src, i) => (
                <div key={'i' + i} className="attach-thumb">
                  <img src={src} alt="" aria-label="Открыть" onClick={() => p.onOpenImage(src)} />
                  <button className="attach-remove" aria-label="Убрать" onClick={() => p.onRemoveImage(i)}>
                    <I.Close size={12} />
                  </button>
                </div>
              ))}
              {folders.map((f) => (
                <div key={'d' + f.name} className="attach-chip">
                  <span className="attach-chip-icon">
                    <I.Folder size={16} />
                  </span>
                  <div className="attach-chip-text">
                    <div className="attach-chip-name">{f.name}</div>
                    <div className="attach-chip-meta">
                      {f.count} файлов · {formatBytes(f.size)}
                    </div>
                  </div>
                  <button className="attach-remove" aria-label="Убрать" onClick={() => p.onRemoveFile('', f.name)}>
                    <I.Close size={12} />
                  </button>
                </div>
              ))}
              {looseFiles.map((f) => (
                <div key={'f' + f.name} className="attach-chip">
                  <span className="attach-chip-icon">
                    <I.File size={16} />
                  </span>
                  <div className="attach-chip-text">
                    <div className="attach-chip-name">{f.name}</div>
                    <div className="attach-chip-meta">{formatBytes(f.size)}</div>
                  </div>
                  <button className="attach-remove" aria-label="Убрать" onClick={() => p.onRemoveFile(f.name)}>
                    <I.Close size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="composer-row">
            <button
              ref={plusBtnRef}
              className={'icon-btn' + (plusOpen ? ' pressed' : '')}
              aria-label="Добавить"
              onClick={() => setPlusOpen((o) => !o)}
            >
              <I.Plus size={18} className="plus-icon" />
            </button>
            <textarea
              ref={ta}
              rows={1}
              value={text}
              placeholder="Напишите сообщение или «/» для команд"
              onChange={(e) => {
                setText(e.target.value);
                setCmdDismissed(false);
              }}
              onKeyDown={onKeyDown}
              onPaste={(e) => {
                const files = [...e.clipboardData.files];
                if (files.length) {
                  e.preventDefault();
                  p.onAddFiles(files);
                }
              }}
            />
            {/* Как в Claude: тихие кнопки справа — «отправить» (↵) или «стоп» (■), и микрофон */}
            {p.streaming ? (
              <button className="icon-btn ctl-btn stop" aria-label="Остановить ответ" onClick={p.onStop}>
                <I.Stop size={15} emphasis="fill" />
              </button>
            ) : (
              <button
                className={'icon-btn ctl-btn send' + (canSend ? ' ready' : '')}
                aria-label="Отправить"
                disabled={!canSend}
                onClick={send}
              >
                <I.Enter size={18} />
              </button>
            )}
            <button
              className={'icon-btn ctl-btn mic' + (p.voiceEnabled ? '' : ' off')}
              aria-label="Голосовой ввод"
              onClick={p.onMic}
            >
              <I.Mic size={18} />
            </button>
          </div>
        </div>
      </div>

      <div className="composer-toolbar">
        <Chip
          icon={p.project ? <I.WorkFolder size={15} /> : <I.Folder size={15} />}
          label={p.project ? p.project.name : 'Без проекта'}
        >
          {(close) =>
            p.streaming ? (
              <div className="chip-note">Проект можно сменить, когда модель закончит.</div>
            ) : (
              <ProjectMenu
                projects={p.projects}
                current={p.project?.id ?? null}
                onPick={(id) => {
                  p.onProjectChange(id);
                  close();
                }}
                onOpen={() => {
                  close();
                  p.onPickWorkFolder();
                }}
                onNew={() => {
                  close();
                  p.onNewWorkFolder();
                }}
              />
            )
          }
        </Chip>
        <div className="composer-spacer" />
        <Chip
          label={p.modelName}
          muted={REASONING_LEVELS.find((l) => l.id === p.chat.reasoning)?.label}
        >
          {(close) => (
            <>
              <ModelList
                current={p.modelName}
                locked={p.streaming}
                onPick={(path) => {
                  close();
                  p.onSwitchModel(path);
                }}
              />
              <div className="menu-sep" />
              <div className="menu-note">Чем глубже размышления, тем точнее ответ, но дольше ожидание.</div>
              {REASONING_LEVELS.map((l) => (
                <Option
                  key={l.id}
                  active={p.chat.reasoning === l.id}
                  title={l.label}
                  onClick={() => {
                    p.onChatChange({ ...p.chat, reasoning: l.id });
                    close();
                  }}
                />
              ))}
              <div className="menu-sep" />
              <button
                className="option"
                onClick={() => {
                  close();
                  p.onOpenModels();
                }}
              >
                <span className="option-text">
                  <span className="option-title">Другие модели</span>
                </span>
                <I.CaretRight size={14} className="option-go" />
              </button>
            </>
          )}
        </Chip>
        <GpuMeter {...p.gpu} />
        <ContextRing parts={p.context.parts} size={p.contextSize} onCompact={p.onCompact} />
      </div>
    </div>
  );
}
