import { memo, useEffect, useState } from 'react';
import * as I from '../icons';
import type { AgentStep, StoredMessage } from '../api';
import { Markdown } from './Markdown';
import { Thinking } from './Thinking';
import { ToolRuns } from './ToolRuns';
import { WRITE_TOOLS, plural } from '../agent';
import { copyText, formatBytes, formatSeconds, messageTime } from '../utils';

export interface LiveInfo {
  /** Идёт генерация этого сообщения. */
  streaming: boolean;
  /** Модель ещё в фазе размышлений. */
  thinking: boolean;
  liveTps?: number;
  /** Модель чата грузится в видеокарту (например, после рисования) — сколько процентов. */
  wake?: number;
}

interface Props {
  message: StoredMessage;
  live?: LiveInfo;
  onOpenImage: (url: string) => void;
  /** Последнее сообщение в чате (только у него есть «Повторить»). */
  isLast: boolean;
  /** Модель сейчас отвечает — править и повторять нельзя. */
  busy: boolean;
  onRegenerate: () => void;
  /** Показать другой вариант ответа. */
  onVersion: (j: number) => void;
  onEdit: (text: string) => void;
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

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="icon-btn small"
      aria-label="Копировать" data-tip=""
      onClick={async () => {
        await copyText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <I.Check size={16} /> : <I.Copy size={16} />}
    </button>
  );
}

function FileChips({ files }: { files: NonNullable<StoredMessage['files']> }) {
  const loose = files.filter((f) => !f.folder);
  const folders = [...new Set(files.filter((f) => f.folder).map((f) => f.folder!))];
  return (
    <div className="msg-files">
      {folders.map((name) => {
        const list = files.filter((f) => f.folder === name);
        return (
          <div key={'d' + name} className="attach-chip">
            <span className="attach-chip-icon">
              <I.Folder size={16} />
            </span>
            <div className="attach-chip-text">
              <div className="attach-chip-name">{name}</div>
              <div className="attach-chip-meta">{plural(list.length, 'файл', 'файла', 'файлов')}</div>
            </div>
          </div>
        );
      })}
      {loose.map((f, i) => (
        <div key={'f' + i} className="attach-chip">
          <span className="attach-chip-icon">
            <I.File size={16} />
          </span>
          <div className="attach-chip-text">
            <div className="attach-chip-name">{f.name}</div>
            <div className="attach-chip-meta">{formatBytes(f.size)}</div>
          </div>
        </div>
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

export const Message = memo(function Message({ message: m, live, onOpenImage, isLast, busy, onRegenerate, onVersion, onEdit, onUndo }: Props) {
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
        {m.files && m.files.length > 0 && <FileChips files={m.files} />}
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
            {m.content && <div className="msg-user-bubble">{m.content}</div>}
            <div className="msg-user-actions">
              <TimeAgo t={m.createdAt} />
              {m.content && <CopyButton text={m.content} />}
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
  const steps = m.steps ?? [];
  // Шаги без текста и размышлений склеиваем с предыдущим — получается один ровный список действий
  const groups: AgentStep[] = [];
  for (const s of steps) {
    const last = groups[groups.length - 1];
    if (last && !last.note && !s.content && !s.reasoning) {
      last.calls = [...last.calls, ...s.calls];
      // Написанное по ходу работы тоже переезжает в склеенный шаг, иначе оно пропадёт из чата
      last.note = s.note;
    } else groups.push({ ...s });
  }
  // Модель пишет вызов сразу после действий, без слов — строка встаёт в тот же список
  const tailCalls = !m.reasoning && !m.content && groups.length ? (m.draftCalls ?? []) : [];
  if (tailCalls.length) groups[groups.length - 1].calls = [...groups[groups.length - 1].calls, ...tailCalls];
  // Ждём модель (или результат инструмента) — точки; но не когда ждём ответа «Записать?» от пользователя
  const pendingConfirm = steps.some((s) => s.calls.some((c) => c.status === 'pending'));
  // Рисуется картинка — у неё своя карточка с процентами, «Готовлю ответ…» под ней лишнее
  const drawing = steps.some((s) => s.calls.some((c) => c.name === 'draw_image' && (c.status === 'running' || c.status === 'queued')));
  const waiting = streaming && !m.reasoning && !m.content && !m.draftCalls?.length && !pendingConfirm && !drawing;

  return (
    <div className="msg msg-assistant">
      {groups.map((s, i) => (
        <div key={i} className="agent-step">
          {s.reasoning && <Thinking text={s.reasoning} active={false} durationMs={s.reasoningMs} />}
          {s.content && <Markdown text={s.content} streaming={false} />}
          <ToolRuns runs={s.calls} />
          {/* Написали агенту, пока он работал */}
          {s.note && (
            <div className="msg msg-user agent-note">
              <div className="msg-user-bubble">{s.note}</div>
            </div>
          )}
        </div>
      ))}
      {waiting && (
        <div className="waiting">
          <span className="shimmer">{live?.wake !== undefined ? `Загружаю модель в видеокарту… ${live.wake} %` : 'Готовлю ответ…'}</span>
        </div>
      )}
      {m.reasoning && <Thinking text={m.reasoning} active={live?.thinking ?? false} durationMs={m.reasoningMs} />}
      {/* Мигающий курсор — только пока текст правда дописывается, а не когда модель уже готовит действия с файлами */}
      {m.content && <Markdown text={m.content} streaming={streaming && !live?.thinking && !m.draftCalls?.length} messageId={m.id} />}
      {m.draftCalls && !tailCalls.length && <ToolRuns runs={m.draftCalls} />}
      {streaming && live?.liveTps !== undefined && !waiting && (
        <div className="msg-footer live">
          <span className="msg-stat">
            <I.Speed size={14} />
            {live.liveTps.toFixed(1)} ток/с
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
            {[spentLabel(m), m.stats && `${m.stats.tokensPerSecond.toFixed(1).replace('.', ',')} ток/с`]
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
