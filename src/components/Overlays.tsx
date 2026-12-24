import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as I from '../icons';
import type { ModelStatus } from '../api';
import { Logo } from './Logo';

/** Подсказки во время загрузки: чередуются с этапом («Читаю модель с диска…»). */
const LOADING_HINTS = [
  'Пока модель грузится, лучше не запускать игры',
  'Первый запуск после включения компьютера дольше обычного',
  'Чем больше память модели, тем дольше загрузка',
  'Модель грузится один раз, дальше ответы приходят сразу',
  'Всё работает на вашем компьютере, без интернета',
];

/** Запуск не удался: понятный текст, «Попробовать снова» и подробности для знающих — свёрнуты. */
function StartError({ status, onRetry }: { status: Extract<ModelStatus, { state: 'error' }>; onRetry: () => Promise<void> }) {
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

export function LoadingScreen({ status, onRetry }: { status: ModelStatus; onRetry: () => Promise<void> }) {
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
        <StartError status={status} onRetry={onRetry} />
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
  if ((!open && !shown) || last.current === null) return null;
  return <div className={'presence' + (open ? '' : ' closing')}>{children(last.current)}</div>;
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

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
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
            <I.Thinking size={13} />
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
      <div className="drop-box">
        <I.ImageAdd size={36} />
        <div>Отпустите, чтобы прикрепить</div>
        <div className="drop-hint">Картинки, текст и код, PDF, Word или целая папка</div>
      </div>
    </div>
  );
}

/** Уведомление сверху посередине области чата (offset — ширина левой панели). */
export function Toast({ text, offset = 0 }: { text: string; offset?: number }) {
  return (
    <div className="toast" role="status" style={{ left: `calc(50% + ${offset / 2}px)` }}>
      <I.Info size={16} />
      <span>{text}</span>
    </div>
  );
}
