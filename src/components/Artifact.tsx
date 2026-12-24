import { createContext, useContext, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import * as I from '../icons';
import { buildSrcDoc, downloadArtifact, LANG_LABEL, type Artifact } from '../artifacts';
import { copyText, updateStick } from '../utils';
import { Presence, useDismiss, useSlidingThumb } from './Overlays';
import type { ChatResult } from './Activity';
import { CHAT_MIN, PANEL_MIN, PANEL_SNAP } from '../config';

// ---------- Связь карточек в чате с панелью ----------

export interface OpenArtifactRef {
  messageId: string;
  start: number;
}

interface Ctx {
  open: (ref: OpenArtifactRef) => void;
  active: OpenArtifactRef | null;
  /** Все артефакты текущего чата с версиями и применёнными правками. */
  resolved: Map<string, Artifact>;
  /** Отправить модели сообщение (например, «пришли файл целиком»). */
  ask: (text: string) => void;
}
export const ArtifactContext = createContext<Ctx>({ open: () => {}, active: null, resolved: new Map(), ask: () => {} });

/** 1 правка, 2 правки, 5 правок */
function editsLabel(n: number): string {
  const d = n % 10;
  const h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? 'правка' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'правки' : 'правок'}`;
}

// ---------- Карточка в сообщении ----------

/** 1 строка, 2 строки, 5 строк */
export function linesLabel(n: number): string {
  const d = n % 10;
  const h = n % 100;
  const word = d === 1 && h !== 11 ? 'строка' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'строки' : 'строк';
  return `${n} ${word}`;
}

export function ArtifactCard({ artifact, messageId }: { artifact: Artifact; messageId: string }) {
  const { open, active, ask } = useContext(ArtifactContext);
  if (artifact.hidden) return null;
  const isActive = active?.messageId === messageId && active.start === artifact.start;
  const lines = artifact.code.split('\n').length;
  const building = !artifact.closed;
  const failed = !!artifact.error;
  const isEdit = artifact.kind === 'edit';
  const askFull = () =>
    ask(`Часть правок артефакта «${artifact.title}» не применилась — не нашёл эти места в коде. Пришли, пожалуйста, артефакт целиком одним блоком.`);

  let meta: string;
  if (building) meta = isEdit ? `Вношу правки${artifact.changes ? ` · ${artifact.changes}` : ''}` : `Пишу код · ${linesLabel(lines)}`;
  else if (artifact.truncated) meta = isEdit ? 'Правка не дописана — ответ остановлен' : `Не дописан · ${linesLabel(lines)}`;
  else if (failed) meta = 'Правка не применилась — нажмите, чтобы попросить файл целиком';
  else {
    const parts = [LANG_LABEL[artifact.lang]];
    if ((artifact.versions ?? 1) > 1) parts.push(`v${artifact.version}`);
    parts.push(isEdit && artifact.changes ? editsLabel(artifact.changes) : linesLabel(lines));
    meta = parts.join(' · ');
  }

  // Список «что поменялось» не показываем — только предупреждение, если часть правок не применилась
  const missed = !building && !failed ? (artifact.failed ?? []) : [];

  return (
    <div className="artifact-wrap">
      <button
        className={
          'artifact-card' +
          (isActive && !building && !failed ? ' active' : '') +
          (building ? ' building' : '') +
          (failed ? ' failed' : '')
        }
        onClick={() => (failed ? askFull() : open({ messageId, start: artifact.start }))}
      >
        <span className="artifact-card-icon">
          {building ? <span className="spinner" /> : failed ? <I.Info size={18} /> : isEdit ? <I.Rename size={17} /> : <I.Artifacts size={18} />}
        </span>
        <span className="artifact-card-text">
          <span className="artifact-card-title">{artifact.title}</span>
          <span className={'artifact-card-meta' + (building ? ' shimmer' : '')}>{meta}</span>
        </span>
      </button>
      {missed.length > 0 && (
        <ul className="artifact-changes">
          <li className="missed">
            <button onClick={askFull}>
              {missed.length === 1 ? '1 правка не применилась' : `${missed.length} правки не применились`} — попросить файл целиком
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

// ---------- Окно просмотра (песочница без интернета) ----------

export function ArtifactFrame({ artifact, className }: { artifact: Pick<Artifact, 'code' | 'lang'>; className?: string }) {
  // Показываем окно только когда страница внутри загрузилась — без белой вспышки
  const [loaded, setLoaded] = useState(false);
  return (
    <iframe
      className={(className ?? '') + ' frame-fade' + (loaded ? ' loaded' : '')}
      onLoad={() => setLoaded(true)}
      aria-label="Артефакт"
      sandbox="allow-scripts allow-modals"
      srcDoc={buildSrcDoc(artifact)}
    />
  );
}

// ---------- Панель справа ----------

/** Вкладка правой панели: что показать в полосе вкладок. */
export interface PaneTabInfo {
  id: string;
  title: string;
  icon: ReactNode;
  /** Модель ещё пишет — название с бегущим бликом. */
  busy?: boolean;
}

/**
 * Правая панель как маленький браузер: вкладки сверху, под ними строка с адресом.
 * Каждый открытый результат — своя вкладка; «+» открывает любой результат чата.
 */
export function SidePanel({
  tabs,
  active,
  results,
  width,
  full,
  sideWidth,
  closing,
  onPick,
  onCloseTab,
  onResize,
  children,
}: {
  tabs: PaneTabInfo[];
  active: string | null;
  results: ChatResult[];
  width: number;
  /** Панель на всю ширину, чат спрятан. */
  full: boolean;
  /** Ширина левой панели — от неё считаем, сколько места у чата и панели вместе. */
  sideWidth: number;
  /** Панель закрывается (идёт анимация сворачивания). */
  closing?: boolean;
  onPick: (id: string) => void;
  onCloseTab: (id: string) => void;
  onResize: (w: number, full: boolean) => void;
  children: ReactNode;
}) {
  const [resizing, setResizing] = useState(false);
  // Окно меняет размер — пересчитываем упор, чтобы чат не сжимался в полоску
  const [winW, setWinW] = useState(window.innerWidth);
  useEffect(() => {
    const on = () => setWinW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  // «Магнит»: на время перехода к полной ширине и обратно ширина меняется плавно, а не скачком
  const [snap, setSnap] = useState(false);
  const fullRef = useRef(full);
  fullRef.current = full;
  const snapTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(snapTimer.current), []);
  const avail = winW - sideWidth;
  const maxW = Math.max(PANEL_MIN, avail - CHAT_MIN);
  const shown = full ? avail : Math.min(width, maxW);
  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  useDismiss(addOpen, () => setAddOpen(false), addRef);

  const startResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = shown;
    setResizing(true);
    document.body.classList.add('col-resizing');
    // До упора — обычная ширина; дальше упора ещё на PANEL_SNAP — на всю ширину; потянули обратно — снова рядом с чатом
    // Из «на всю ширину» выходим, протянув вправо на PANEL_SNAP
    const snapAt = full ? avail - PANEL_SNAP : maxW + PANEL_SNAP;
    const move = (ev: MouseEvent) => {
      const want = startW - (ev.clientX - startX);
      const f = want > snapAt;
      if (f !== fullRef.current) {
        fullRef.current = f;
        setSnap(true);
        window.clearTimeout(snapTimer.current);
        snapTimer.current = window.setTimeout(() => setSnap(false), 320);
      }
      if (f) onResize(width, true);
      else onResize(Math.min(maxW, Math.max(PANEL_MIN, want)), false);
    };
    const up = () => {
      setResizing(false);
      document.body.classList.remove('col-resizing');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <aside className={'artifact-panel' + (resizing ? ' resizing' : '') + (closing ? ' closing' : '') + (full ? ' full' : '') + (snap ? ' snap' : '')} style={{ width: shown }}>
      <div className="artifact-resizer" onMouseDown={startResize} />
      {/* Внутренний слой всегда полной ширины: пока панель раскрывается, содержимое не сжимается */}
      <div className="artifact-panel-inner" style={{ width: shown }}>
        <div className="pane-tabs" role="tablist">
          {tabs.map((t) => (
            <div
              key={t.id}
              className={'pane-tab' + (t.id === active ? ' on' : '')}
              role="tab"
              tabIndex={0}
              aria-selected={t.id === active}
              onClick={() => onPick(t.id)}
              onKeyDown={(e) => e.key === 'Enter' && onPick(t.id)}
              // Средняя кнопка мыши закрывает вкладку, как в браузере
              onAuxClick={(e) => e.button === 1 && onCloseTab(t.id)}
            >
              <span className="pane-tab-icon">{t.icon}</span>
              <span className={'pane-tab-title' + (t.busy ? ' shimmer' : '')}>{t.title}</span>
              <button
                className="pane-tab-close"
                aria-label="Закрыть вкладку"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(t.id);
                }}
              >
                <I.Close size={12} />
              </button>
            </div>
          ))}
          <div className="pane-add" ref={addRef}>
            <button className={'icon-btn small' + (addOpen ? ' on' : '')} aria-label="Открыть результат" data-tip="" aria-expanded={addOpen} onClick={() => setAddOpen((o) => !o)}>
              <I.Plus size={15} />
            </button>
            <Presence when={addOpen}>
              {() => (
                <div className="menu pane-add-menu">
                  <div className="menu-label">Результаты чата</div>
                  {results.length === 0 && <div className="activity-empty">Пока ничего нет</div>}
                  {results.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => {
                        setAddOpen(false);
                        r.open();
                      }}
                    >
                      {r.icon}
                      <span className="activity-name">{r.title}</span>
                      {r.meta && <span className="activity-meta">{r.meta}</span>}
                    </button>
                  ))}
                </div>
              )}
            </Presence>
          </div>
        </div>
        {children}
      </div>
    </aside>
  );
}

/** Строка под вкладками: кнопки слева, адрес посередине, действия справа. */
export function PaneBar({ left, address, busy, right }: { left?: ReactNode; address: string; busy?: boolean; right?: ReactNode }) {
  return (
    <div className="pane-bar">
      {left && <div className="pane-bar-group">{left}</div>}
      <div className="pane-address">
        <span className={busy ? 'shimmer' : ''}>{address}</span>
      </div>
      {right && <div className="pane-bar-group">{right}</div>}
    </div>
  );
}

/** Артефакт во вкладке: ← → — версии, ⟳ — перезапуск, справа «Просмотр / Код», копировать, скачать. */
export function ArtifactView({
  artifact,
  versions,
  onSwitch,
}: {
  artifact: Artifact;
  /** Все версии этого артефакта по порядку. */
  versions: { key: string; artifact: Artifact }[];
  /** Открыть другую версию. */
  onSwitch: (key: string) => void;
}) {
  const [tab, setTab] = useState<'preview' | 'code'>(artifact.closed && !artifact.truncated ? 'preview' : 'code');
  const segRef = useSlidingThumb<HTMLDivElement>(tab);
  const [copied, setCopied] = useState(false);
  const [reload, setReload] = useState(0);
  const codeRef = useRef<HTMLPreElement>(null);
  const wasClosed = useRef(artifact.closed);

  // Пока модель пишет — показываем код, когда дописала — переключаемся на просмотр
  useEffect(() => {
    // Дописал — показываем результат; остановили посреди кода — остаёмся на коде
    if (!wasClosed.current && artifact.closed && !artifact.truncated) setTab('preview');
    wasClosed.current = artifact.closed;
  }, [artifact.closed]);

  // Пока код пишется — держимся внизу, но только если человек сам не листает выше
  const stick = useRef(true);
  const lastTop = useRef(0);
  useEffect(() => {
    const el = codeRef.current;
    if (!artifact.closed && el && stick.current) {
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
    }
  }, [artifact.code, artifact.closed]);

  const v = artifact.version ?? 1;
  const many = versions.length > 1 && !!artifact.version;
  const file = `${artifact.title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'artifact'}.${artifact.lang}`;
  const address = !artifact.closed
    ? artifact.kind === 'edit'
      ? 'Вношу правки…'
      : 'Пишу код…'
    : many
      ? `${file} · версия ${v} из ${versions.length}`
      : file;

  return (
    <>
      <PaneBar
        busy={!artifact.closed}
        address={address}
        left={
          <>
            <button className="icon-btn small" aria-label="Предыдущая версия" data-tip="" disabled={!many || v <= 1} onClick={() => onSwitch(versions[v - 2].key)}>
              <I.Back size={15} />
            </button>
            <button className="icon-btn small" aria-label="Следующая версия" data-tip="" disabled={!many || v >= versions.length} onClick={() => onSwitch(versions[v].key)}>
              <I.Forward size={15} />
            </button>
            <button className="icon-btn small" aria-label="Перезапустить" data-tip="" disabled={tab !== 'preview'} onClick={() => setReload((n) => n + 1)}>
              <I.Retry size={15} />
            </button>
          </>
        }
        right={
          <>
            <div className="segmented" ref={segRef}>
              <button className={tab === 'preview' ? 'on' : ''} disabled={!artifact.closed} onClick={() => setTab('preview')}>
                Просмотр
              </button>
              <button className={tab === 'code' ? 'on' : ''} onClick={() => setTab('code')}>
                Код
              </button>
            </div>
            <button
              className="icon-btn small"
              aria-label="Копировать код" data-tip=""
              onClick={async () => {
                await copyText(artifact.code);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <I.Check size={15} /> : <I.Copy size={15} />}
            </button>
            <button className="icon-btn small" aria-label="Скачать файл" data-tip="" disabled={!artifact.closed} onClick={() => downloadArtifact(artifact)}>
              <I.Download size={15} />
            </button>
          </>
        }
      />
      <div className="artifact-body">
        {tab === 'preview' && artifact.closed ? (
          <ArtifactFrame key={reload} artifact={artifact} className="artifact-frame" />
        ) : (
          <pre className="artifact-code" ref={codeRef} onScroll={(e) => updateStick(e.currentTarget, lastTop, stick)}>
            <code>{artifact.code}</code>
          </pre>
        )}
      </div>
    </>
  );
}

/**
 * Сайт из рабочей папки агента во вкладке: файл через помощника (/preview/…) или запущенный dev-сервер (localhost:5173).
 * Файлы папки открываются без доступа к Synapane (sandbox без allow-same-origin), dev-сервер — это другой адрес,
 * ему same-origin нужен для его собственных модулей и обновления на лету.
 */
export function SiteView({ url, title }: { url: string; title: string }) {
  const [reload, setReload] = useState(0);
  const local = url.startsWith('/');
  const absolute = local ? window.location.origin + url : url;
  return (
    <>
      <PaneBar
        address={absolute}
        left={
          <button className="icon-btn small" aria-label="Обновить" data-tip="" onClick={() => setReload((n) => n + 1)}>
            <I.Retry size={15} />
          </button>
        }
        right={
          <button className="icon-btn small" aria-label="Открыть в браузере" data-tip="" onClick={() => window.open(absolute, '_blank', 'noopener')}>
            <I.External size={15} />
          </button>
        }
      />
      <div className="artifact-body">
        <iframe
          key={reload}
          className="artifact-frame site-frame"
          src={url}
          title={title}
          sandbox={'allow-scripts allow-forms allow-modals allow-popups allow-downloads' + (local ? '' : ' allow-same-origin')}
        />
      </div>
    </>
  );
}
