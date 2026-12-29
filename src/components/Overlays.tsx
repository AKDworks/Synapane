import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as I from '../icons';
import type { ModelStatus, OwnCommand } from '../api';
import { commandName } from '../commands';
import { Logo } from './Logo';

/** Подсказки во время загрузки: чередуются с этапом («Читаю модель с диска…»). */
const LOADING_HINTS = [
  'Игры занимают видеопамять и замедляют загрузку',
  'Первая загрузка после включения компьютера дольше обычной',
  'Чем больше контекст, тем дольше загрузка',
  'Модель останется в видеопамяти до простоя или закрытия окна',
  'Локальной модели интернет не нужен',
];

/** Запуск не удался: понятный текст, «Попробовать снова» и подробности для знающих — свёрнуты. */
function StartError({
  status,
  onRetry,
  onApi,
}: {
  status: Extract<ModelStatus, { state: 'error' }>;
  onRetry: () => Promise<void>;
  /** Есть режим «API»: он работает и без модели на компьютере. */
  onApi?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // Старый формат: подробности приклеены к тексту после переноса строки
  const [message, ...rest] = status.message.split('\n');
  const details = (status.details ?? rest.join('\n')).trim();
  return (
    <div className="start-error">
      <h1>{status.title ?? 'Не удалось запустить модель'}</h1>
      <p className="start-error-text">{message}</p>
      <div className="start-error-actions">
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onRetry().catch(() => setBusy(false));
          }}
        >
          <I.Retry size={14} />
          {busy ? 'Запускаю…' : 'Попробовать снова'}
        </button>
        {details && (
          <button className="btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Подробности
            <I.Caret size={12} className={'start-error-caret' + (open ? ' open' : '')} />
          </button>
        )}
        {onApi && (
          <button className="btn" onClick={onApi}>
            <I.Cloud size={14} />
            Перейти в API
          </button>
        )}
      </div>
      {open && details && (
        <div className="start-error-details">
          <button
            className="icon-btn small start-error-copy"
            aria-label="Скопировать подробности" data-tip=""
            onClick={async () => {
              await navigator.clipboard.writeText(details).catch(() => {});
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <I.Check size={14} /> : <I.Copy size={14} />}
          </button>
          <pre>{details}</pre>
        </div>
      )}
    </div>
  );
}

export function LoadingScreen({ status, onRetry, onApi }: { status: ModelStatus; onRetry: () => Promise<void>; onApi?: () => void }) {
  const progress = status.state === 'loading' ? (status.progress ?? 0) : 1;
  const loading = status.state === 'loading';
  // Такт раз в 4 секунды: чётный — этап загрузки, нечётный — очередная подсказка
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!loading) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 4000);
    return () => window.clearInterval(id);
  }, [loading]);
  const stage = status.state === 'loading' ? (status.message ?? 'Подождите немного…') : 'Готово';
  const line = loading && tick % 2 ? LOADING_HINTS[((tick - 1) / 2) % LOADING_HINTS.length] : stage;
  const percent = Math.round(progress * 100);
  return (
    <div className="loading-screen">
      <div className="loading-logo">
        <Logo size={88} tile />
      </div>
      {status.state === 'error' ? (
        <StartError status={status} onRetry={onRetry} onApi={onApi} />
      ) : (
        <>
          <h1>Запуск Synapane</h1>
          <div className="loading-box">
            <div className="progress">
              <div className="progress-fill" style={{ width: `${percent}%` }} />
            </div>
            {/* Этап слева, проценты справа. key — при смене строки она плавно появляется заново */}
            <div className="loading-row">
              <p key={line} className="loading-line">
                {line}
              </p>
              <span className="loading-percent">{percent} %</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Сколько длится закрытие (--dur-fast в теме) — столько меню или окно ещё остаётся на экране. */
const CLOSE_MS = 130;

/** Плавное закрытие меню и окон. Пока идёт анимация, показываем последнее содержимое
 *  в обёртке .presence.closing — стили закрытия для всех меню и окон в styles.css. */
export function Presence<T>({ when, children }: { when: T | null | undefined | false; children: (value: T) => ReactNode }) {
  const last = useRef<T | null>(null);
  if (when) last.current = when;
  const [shown, setShown] = useState(!!when);
  const open = !!when;
  useEffect(() => {
    if (open) {
      setShown(true);
      return;
    }
    const t = window.setTimeout(() => setShown(false), CLOSE_MS);
    return () => window.clearTimeout(t);
  }, [open]);
  // Меню у края узкого окна сдвигаем внутрь, чтобы его не обрезало
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const m = open ? box.current?.querySelector<HTMLElement>('.menu') : null;
    if (!m) return;
    m.style.translate = '';
    m.style.animation = 'none';
    const r = m.getBoundingClientRect();
    m.style.animation = '';
    const dx = r.left < 8 ? 8 - r.left : r.right > window.innerWidth - 8 ? window.innerWidth - 8 - r.right : 0;
    if (dx) m.style.translate = `${dx}px 0`;
  }, [open]);
  if ((!open && !shown) || last.current === null) return null;
  return (
    <div ref={box} className={'presence' + (open ? '' : ' closing')}>
      {children(last.current)}
    </div>
  );
}

/** Меню закрывается щелчком мимо и клавишей Esc — одинаково у всех меню. */
export function useDismiss(open: boolean, close: () => void, ...inside: RefObject<HTMLElement | null>[]) {
  const closeRef = useRef(close);
  closeRef.current = close;
  const insideRef = useRef(inside);
  insideRef.current = inside;
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!insideRef.current.some((r) => r.current?.contains(e.target as Node))) closeRef.current();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
}

export function Modal({ title, className = '', onClose, children }: { title: string; className?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${className}`} role="dialog" aria-label={title}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <I.Close size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Подложка переключателя из нескольких вариантов плавно переезжает к выбранному.
 *  Вешается на .segmented: меряет кнопку .on и кладёт её место в CSS-переменные. */
export function useSlidingThumb<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const place = () => {
      const on = box.querySelector<HTMLElement>('button.on');
      if (!on) {
        box.classList.remove('thumbed');
        return;
      }
      box.style.setProperty('--thumb-x', `${on.offsetLeft}px`);
      box.style.setProperty('--thumb-w', `${on.offsetWidth}px`);
      box.classList.add('thumbed');
    };
    place();
    // Первое положение — без анимации, дальше подложка едет
    const raf = requestAnimationFrame(() => box.classList.add('thumb-ready'));
    const ro = new ResizeObserver(place);
    ro.observe(box);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [dep]);
  return ref;
}

export function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      className={'toggle' + (checked ? ' on' : '')}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  );
}

export function ConfirmModal({
  title,
  text,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <p className="confirm-text">{text}</p>
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Отмена
        </button>
        <button className="btn danger" onClick={onConfirm} autoFocus>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function PromptModal({
  title,
  initial,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  initial: string;
  confirmLabel: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const submit = () => value.trim() && onConfirm(value.trim());
  return (
    <Modal title={title} onClose={onClose}>
      <input
        className="text-input"
        autoFocus
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>
          Отмена
        </button>
        <button className="btn primary" onClick={submit} disabled={!value.trim()}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/** Картинка во весь экран. model — её нарисовала нейросеть: в углу пометка с названием модели, true — без названия. */
/** Своя команда: новая (name пустое) или уже сохранённая. */
export function CommandModal({
  initial,
  taken,
  onSave,
  onClose,
}: {
  initial: OwnCommand;
  /** Занятые имена: встроенные команды и остальные свои. */
  taken: string[];
  onSave: (c: OwnCommand) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [text, setText] = useState(initial.text);
  const busy = taken.includes(name);
  const ready = !!name && !!text.trim() && !busy;
  const submit = () => ready && onSave({ name, text: text.trim() });
  return (
    <Modal title={initial.name ? 'Изменить команду' : 'Новая команда'} onClose={onClose}>
      <div className="command-form">
        <label className="command-name">
          <span>/</span>
          <input
            className="text-input"
            autoFocus
            value={name}
            placeholder="имя"
            aria-label="Имя команды"
            onChange={(e) => setName(commandName(e.target.value))}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </label>
        <textarea
          className="text-input text-area"
          rows={6}
          value={text}
          placeholder="Что отправить модели"
          aria-label="Текст команды"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && submit()}
        />
      </div>
      <div className="modal-actions">
        {busy && <span className="command-busy">Команда /{name} уже есть</span>}
        <button className="btn" onClick={onClose}>
          Отмена
        </button>
        <button className="btn primary" onClick={submit} disabled={!ready}>
          Сохранить
        </button>
      </div>
    </Modal>
  );
}

export function Lightbox({ src, model, onClose }: { src: string; model?: string | true; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="lightbox" onClick={onClose}>
      <button className="icon-btn lightbox-close" aria-label="Закрыть" onClick={onClose}>
        <I.Close size={20} />
      </button>
      {model ? (
        <div className="image-view">
          <img src={src} alt="" />
          <span className="image-view-ai">
            <I.Thinking size={14} />
            Создано нейросетью{model !== true && ` · ${model}`}
          </span>
        </div>
      ) : (
        <img src={src} alt="" />
      )}
    </div>
  );
}

export function DropOverlay() {
  return (
    <div className="drop-overlay">
      <div className="drop-frame" />
      <div className="drop-sheets" aria-hidden="true">
        <span>
          <I.ImageAdd size={28} />
        </span>
        <span>
          <I.File size={28} />
        </span>
        <span>
          <I.Folder size={28} />
        </span>
      </div>
      <h2>Отпустите, чтобы прикрепить</h2>
    </div>
  );
}

export interface Note {
  id: string;
  text: string;
  kind: 'info' | 'ok' | 'error';
}
const NOTE_ICON = { info: I.Info, ok: I.Done, error: I.Warning };

/** Плашка уведомления: сама исчезает, пока на ней нет мыши; крестик закрывает сразу. */
function Toast({ note, onClose }: { note: Note; onClose: (id: string) => void }) {
  const [closing, setClosing] = useState(false);
  const [hover, setHover] = useState(false);
  const Icon = NOTE_ICON[note.kind];
  useEffect(() => {
    if (closing) {
      const t = window.setTimeout(() => onClose(note.id), 140);
      return () => window.clearTimeout(t);
    }
    if (hover) return;
    // Длинный текст и ошибка висят дольше: их надо успеть прочитать
    const ms = Math.min(10_000, Math.max(note.kind === 'error' ? 6000 : 3500, note.text.length * 70));
    const t = window.setTimeout(() => setClosing(true), ms);
    return () => window.clearTimeout(t);
  }, [closing, hover, note, onClose]);
  return (
    <div
      className={'toast ' + note.kind + (closing ? ' closing' : '')}
      role={note.kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <Icon size={18} />
      <span>{note.text}</span>
      <button className="icon-btn small" aria-label="Закрыть" onClick={() => setClosing(true)}>
        <I.Close size={14} />
      </button>
    </div>
  );
}

/** Уведомления в правом верхнем углу. offline — связь с сервером пропала: висит, пока не вернётся. */
export function Toasts({ notes, offline, onClose }: { notes: Note[]; offline: boolean; onClose: (id: string) => void }) {
  return (
    <div className="toasts">
      {offline && (
        <div className="toast error" role="alert">
          <I.Warning size={18} />
          <span>Нет связи с Synapane. Запустите его ярлык ещё раз.</span>
        </div>
      )}
      {notes.map((n) => (
        <Toast key={n.id} note={n} onClose={onClose} />
      ))}
    </div>
  );
}
