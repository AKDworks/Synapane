import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import * as I from '../icons';
import type { AgentStep, StoredMessage } from '../api';
import type { AttachedView } from './FileDoc';
import { Markdown } from './Markdown';
import { Thinking } from './Thinking';
import { ToolRuns } from './ToolRuns';
import { TaskList } from './Tasks';
import { TASKS, shownTasks } from '../tasks';
import { WRITE_TOOLS, canResume, plural } from '../agent';
import { copyText, formatBytes, formatSeconds, messageTime, usd } from '../utils';

export interface LiveInfo {
  /** Идёт генерация этого сообщения. */
  streaming: boolean;
  /** Модель ещё в фазе размышлений. */
  thinking: boolean;
  /** С какого момента идёт время в «Размышлениях», по performance.now(). */
  since: number;
  liveTps?: number;
  /** Модель чата грузится в видеокарту (например, после рисования) — сколько процентов. */
  wake?: number;
}

interface Props {
  message: StoredMessage;
  live?: LiveInfo;
  onOpenImage: (url: string) => void;
  onOpenFiles: (view: AttachedView) => void;
  /** Последнее сообщение в чате (только у него есть «Повторить»). */
  isLast: boolean;
  /** Модель сейчас отвечает — править и повторять нельзя. */
  busy: boolean;
  /** Список задач этого ответа уже показан ниже, в продолжении. */
  listMoved: boolean;
  /** «Продолжить» прерванную работу. */
  onResume: () => void;
  onRegenerate: () => void;
  /** Показать другой вариант ответа. */
  onVersion: (j: number) => void;
  onEdit: (text: string) => void;
  /** Своё сообщение — в свои команды. */
  onCommand: (text: string) => void;
  /** «Откатить изменения» файлов этого ответа агента. */
  onUndo: () => void;
}

function EditBox({ initial, onCancel, onSave }: { initial: string; onCancel: () => void; onSave: (t: string) => void }) {
  const [value, setValue] = useState(initial);
  const save = () => value.trim() && onSave(value.trim());
  return (
    <div className="edit-box">
      <textarea
        autoFocus
        value={value}
        rows={Math.min(10, Math.max(2, value.split('\n').length))}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          }
          if (e.key === 'Escape') onCancel();
        }}
      />
      <div className="edit-actions">
        <span className="edit-hint">Ответ ниже будет создан заново</span>
        <button className="btn small" onClick={onCancel}>
          Отмена
        </button>
        <button className="btn small primary" disabled={!value.trim()} onClick={save}>
          Отправить
        </button>
      </div>
    </div>
  );
}

/** copy — скопировать не текст, а что-то своё (картинку). */
export function CopyButton({ text = '', label = 'Копировать', copy }: { text?: string; label?: string; copy?: () => Promise<void> }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="icon-btn small"
      aria-label={label} data-tip=""
      onClick={async () => {
        await (copy ? copy() : copyText(text));
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <I.Check size={16} /> : <I.Copy size={16} />}
    </button>
  );
}

function FileChips({ files, onOpen }: { files: NonNullable<StoredMessage['files']>; onOpen: (view: AttachedView) => void }) {
  const loose = files.filter((f) => !f.folder);
  const folders = [...new Set(files.filter((f) => f.folder).map((f) => f.folder!))];
  return (
    <div className="msg-files">
      {folders.map((name) => {
        const list = files.filter((f) => f.folder === name);
        return (
          <button key={'d' + name} className="attach-chip" onClick={() => onOpen({ name, files: list, folder: true })}>
            <span className="attach-chip-icon">
              <I.Folder size={16} />
            </span>
            <div className="attach-chip-text">
              <div className="attach-chip-name">{name}</div>
              <div className="attach-chip-meta">{plural(list.length, 'файл', 'файла', 'файлов')}</div>
            </div>
          </button>
        );
      })}
      {loose.map((f, i) => (
        <button key={'f' + i} className="attach-chip" onClick={() => onOpen({ name: f.name, files: [f] })}>
          <span className="attach-chip-icon">
            <I.FileKind name={f.name} size={16} />
          </span>
          <div className="attach-chip-text">
            <div className="attach-chip-name">{f.name}</div>
            <div className="attach-chip-meta">{formatBytes(f.size)}</div>
          </div>
        </button>
      ))}
    </div>
  );
}

/** «32 минуты назад» — само обновляется раз в минуту (сообщение целиком не перерисовывается). */
/** «Ответ за 2 мин 14 с» — сколько модель работала над ответом; у старых ответов — хотя бы время размышлений. */
function spentLabel(m: StoredMessage): string | undefined {
  if (m.stats?.durationMs) return `Ответ за ${formatSeconds(m.stats.durationMs)}`;
  const think = (m.reasoningMs ?? 0) + (m.steps ?? []).reduce((s, x) => s + (x.reasoningMs ?? 0), 0);
  return think >= 1000 ? `Размышления ${formatSeconds(think)}` : undefined;
}

function TimeAgo({ t }: { t: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className="msg-time">
      {messageTime(t)}
    </span>
  );
}

/** Файлы папки, выбранные через «@», — цветом. */
const MENTION = /(^|\s)(@(?:"[^"\n]+"|[^\s@"]*\.[\w-]+))(?=$|[\s,.;:!?)])/g;
function withMentions(t: string): ReactNode {
  if (!t.includes('@')) return t;
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of t.matchAll(MENTION)) {
    const from = m.index + m[1].length;
    out.push(t.slice(at, from), <span key={from} className="mention">{m[2]}</span>);
    at = from + m[2].length;
  }
  return [...out, t.slice(at)];
}

/** Ваше сообщение. Длиннее дюжины строк — показано начало, остальное по кнопке. */
function UserText({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current!;
    setLong(el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * 12.5);
  }, [text]);
  const cut = long && !open;
  const toggle = () => {
    flushSync(() => setOpen(!open));
    // Свернули снизу длинного текста — возвращаемся к его началу, а не проваливаемся дальше по чату
    if (open) ref.current!.parentElement!.scrollIntoView({ block: 'nearest' });
  };
  return (
    <div className="msg-user-bubble">
      <div ref={ref} className={'msg-user-text' + (cut ? ' cut' : '')}>
        {withMentions(text)}
      </div>
      {long && (
        <button className="msg-more" aria-expanded={open} onClick={toggle}>
          {open ? 'Свернуть' : 'Показать ещё'}
        </button>
      )}
    </div>
  );
}

export const Message = memo(function Message({ message: m, live, onOpenImage, onOpenFiles, isLast, busy, listMoved, onResume, onRegenerate, onVersion, onEdit, onCommand, onUndo }: Props) {
  const [editing, setEditing] = useState(false);
  // Агент в этом ответе что-то записал, изменил, удалил или переименовал — это можно откатить
  const changedFiles = !!m.steps?.some((s) => s.calls.some((c) => WRITE_TOOLS.has(c.name) && c.status === 'done'));
  if (m.role === 'user') {
    return (
      <div className="msg msg-user">
        {m.images && m.images.length > 0 && (
          <div className="msg-images">
            {m.images.map((src, i) => (
              <button key={i} className="msg-image" onClick={() => onOpenImage(src)}>
                <img src={src} alt="" />
              </button>
            ))}
          </div>
        )}
        {m.files && m.files.length > 0 && <FileChips files={m.files} onOpen={onOpenFiles} />}
        {editing ? (
          <EditBox
            initial={m.content}
            onCancel={() => setEditing(false)}
            onSave={(t) => {
              setEditing(false);
              onEdit(t);
            }}
          />
        ) : (
          <>
            {m.content && <UserText text={m.content} />}
            <div className="msg-user-actions">
              <TimeAgo t={m.createdAt} />
              {m.content && <CopyButton text={m.content} />}
              {m.content && (
                <button className="icon-btn small" aria-label="Сохранить как команду" data-tip="" onClick={() => onCommand(m.content)}>
                  <I.Commands size={16} />
                </button>
              )}
              {!busy && (
                <button className="icon-btn small" aria-label="Изменить" data-tip="" onClick={() => setEditing(true)}>
                  <I.Rename size={16} />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  const streaming = live?.streaming ?? false;
  // Список задач — отдельно, среди действий его не повторяем
  const steps = (m.steps ?? []).map((s) => ({
    ...s,
    calls: s.calls
      .filter((c) => c.name !== TASKS)
      // Окно закрыли посреди действия: оно уже не идёт, крутиться нечему
      .map((c) => (!streaming && ['queued', 'running', 'pending'].includes(c.status) ? { ...c, status: 'stopped' as const } : c)),
  }));
  const draftCalls = m.draftCalls?.filter((c) => c.name !== TASKS);
  const tasks = listMoved ? [] : shownTasks(m);
  // Написали по ходу работы — дальше всё идёт как новый ответ: сообщение, под ним свои размышления и действия
  const parts: AgentStep[][] = [[]];
  for (const s of steps) {
    parts[parts.length - 1].push(s);
    if (s.note) parts.push([]);
  }
  const tail = parts[parts.length - 1];
  // Шаги без текста склеиваем с предыдущим — получается один ровный список действий
  const grouped = parts.map((part) => {
    const out: AgentStep[] = [];
    for (const s of part) {
      const last = out[out.length - 1];
      if (!s.content && !s.calls.length) continue;
      if (last && !s.content) last.calls = [...last.calls, ...s.calls];
      else out.push({ ...s });
    }
    return out;
  });
  const groups = grouped[grouped.length - 1];
  // Модель пишет вызов сразу после действий, без слов — строка встаёт в тот же список
  const tailCalls = !m.content && groups.length ? (draftCalls ?? []) : [];
  if (tailCalls.length) groups[groups.length - 1].calls = [...groups[groups.length - 1].calls, ...tailCalls];
  // Ждём модель (или результат инструмента) — точки; но не когда ждём ответа «Записать?» от пользователя
  const pendingConfirm = steps.some((s) => s.calls.some((c) => c.status === 'pending'));
  // Рисуется картинка — у неё своя карточка с процентами, «Готовлю ответ…» под ней лишнее
  const drawing = steps.some((s) => s.calls.some((c) => c.name === 'draw_image' && (c.status === 'running' || c.status === 'queued')));
  const waiting = streaming && (!m.reasoning || tail.length > 0) && !m.content && !draftCalls?.length && !pendingConfirm && !drawing;
  const taskList = tasks.length > 0 && <TaskList tasks={tasks} live={streaming} />;
  // Размышляет модель перед каждым действием, часто по секунде. В чате это один блок на весь ответ — сверху
  // Ответ из одних слов — сколько модель думала. Работа с действиями — сколько заняла вся: думает модель и пока пишет файлы
  const working = steps.length > 0 || !!draftCalls?.length;
  const thinkingOf = (part: AgentStep[], k: number) => {
    const own = k === parts.length - 1 ? [...part, m] : part;
    const text = own.map((s) => s.reasoning?.trim()).filter(Boolean).join('\n\n');
    if (!text) return null;
    const live1 = streaming && k === parts.length - 1;
    const from = k ? parts[k - 1].at(-1)?.noteMs : 0;
    const to = k === parts.length - 1 ? m.stats?.durationMs : part.at(-1)?.noteMs;
    const whole = working && from !== undefined && to !== undefined ? to - from : 0;
    return (
      <Thinking
        text={text}
        active={live1 && !part.length && !!live?.thinking}
        since={live && live1 && (working || live.thinking) ? live.since + (from ?? 0) : undefined}
        durationMs={whole || own.reduce((n, s) => n + (s.reasoningMs ?? 0), 0)}
      />
    );
  };

  return (
    <div className="msg msg-assistant">
      {parts.map((part, k) => (
        <Fragment key={k}>
          {thinkingOf(part, k)}
          {grouped[k].map((s, i) => (
            <div key={i} className="agent-step">
              {s.content && <Markdown text={s.content} streaming={false} />}
              <ToolRuns runs={s.calls} />
            </div>
          ))}
          {/* Написали агенту, пока он работал */}
          {part.at(-1)?.note && (
            <div className="msg msg-user agent-note">
              <UserText text={part.at(-1)!.note!} />
              <div className="msg-user-actions">
                <CopyButton text={part.at(-1)!.note!} />
              </div>
            </div>
          )}
        </Fragment>
      ))}
      {taskList}
      {waiting && (
        <div className="waiting">
          <span className="shimmer">{live?.wake !== undefined ? `Загружаю модель в видеокарту… ${live.wake} %` : m.reasoning ? 'Размышляю…' : 'Готовлю ответ…'}</span>
        </div>
      )}
      {/* Мигающий курсор — только пока текст правда дописывается, а не когда модель уже готовит действия с файлами */}
      {m.content && <Markdown text={m.content} streaming={streaming && !live?.thinking && !m.draftCalls?.length} messageId={m.id} />}
      {draftCalls && !tailCalls.length && <ToolRuns runs={draftCalls} />}
      {streaming && live?.liveTps !== undefined && !waiting && (
        <div className="msg-footer live">
          <span className="msg-stat">
            <I.Speed size={14} />
            {live.liveTps.toFixed(1).replace('.', ',')} ток/с
          </span>
        </div>
      )}
      {!streaming && (
        <div className="msg-footer">
          {/* Действия — одинаковые тихие значки */}
          <CopyButton text={m.content} />
          {isLast && !busy && (
            <button className="icon-btn small" aria-label="Повторить ответ" data-tip="" onClick={onRegenerate}>
              <I.Retry size={16} />
            </button>
          )}
          {isLast && !!m.versions?.length && (
            <span className="msg-versions">
              <button
                className="icon-btn small"
                aria-label="Предыдущий вариант" data-tip=""
                disabled={busy || (m.versionIdx ?? 0) === 0}
                onClick={() => onVersion((m.versionIdx ?? 0) - 1)}
              >
                <I.Prev size={14} />
              </button>
              <span className="msg-versions-count">
                {(m.versionIdx ?? 0) + 1} / {m.versions.length + 1}
              </span>
              <button
                className="icon-btn small"
                aria-label="Следующий вариант" data-tip=""
                disabled={busy || (m.versionIdx ?? 0) === m.versions.length}
                onClick={() => onVersion((m.versionIdx ?? 0) + 1)}
              >
                <I.Next size={14} />
              </button>
            </span>
          )}
          {isLast && !busy && canResume(m) && (
            <button className="msg-undo" onClick={onResume}>
              <I.Forward size={14} />
              Продолжить
            </button>
          )}
          {changedFiles && !m.undone && !busy && (
            // С подписью: значок «повторить» рядом тоже круглый — без слова их легко спутать
            <button className="msg-undo" onClick={onUndo}>
              <I.Undo size={14} />
              Откатить
            </button>
          )}
          {/* Сведения — одной тихой строкой через точку. «Остановлено» видно всегда,
              время и скорость — только при наведении на ответ */}
          <span className="msg-meta">
            {m.stopped && <span>Остановлено</span>}
            {m.undone && <span>Изменения откачены</span>}
            {[spentLabel(m), m.stats && `${m.stats.tokensPerSecond.toFixed(1).replace('.', ',')} ток/с`, m.stats?.cost && usd(m.stats.cost)]
              .filter(Boolean)
              .map((x, i) => (
                <span key={i} className="msg-hover">
                  {x}
                </span>
              ))}
            <span className="msg-hover">
              <TimeAgo t={m.createdAt} />
            </span>
          </span>
        </div>
      )}
    </div>
  );
});
