import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { api, type ArtifactSummary, type ChatSummary, type SearchResult, type SetupInfo } from '../api';
import { DownloadRow, FitLabel, gb, useDownloads } from './SetupWizard';
import { ModelLogo, familyOf } from './ModelLogo';
import { LANG_LABEL } from '../artifacts';
import { ArtifactFrame } from './Artifact';
import { listTime } from '../utils';

// ---------- Поиск по чатам (Ctrl+K) ----------

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

export function SearchModal({
  recent,
  onOpen,
  onClose,
}: {
  /** Недавние чаты — показываем сразу, без ожидания, чтобы окно не дёргалось. */
  recent: ChatSummary[];
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<SearchResult[]>([]);
  /** Ищем прямо сейчас — «Ничего не нашлось» не показываем, пока нет ответа. */
  const [pending, setPending] = useState(false);
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const searching = q.trim().length > 0;
  const results: SearchResult[] = searching ? found : recent;

  useEffect(() => {
    setSel(0);
    if (!searching) return;
    let alive = true;
    setPending(true);
    const t = setTimeout(async () => {
      const r = await api.searchChats(q);
      if (!alive) return;
      setFound(r);
      setPending(false);
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, searching]);

  useEffect(() => {
    listRef.current?.querySelector('.search-item.selected')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const choose = (id?: string) => {
    if (!id) return;
    onOpen(id);
    onClose();
  };

  return (
    <div className="modal-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-modal" role="dialog" aria-label="Поиск">
        <div className="search-input">
          <I.Search size={18} />
          <input
            autoFocus
            placeholder="Поиск по чатам…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, results.length - 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              }
              if (e.key === 'Enter') choose(results[sel]?.id);
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="search-list" ref={listRef}>
          {!q && results.length > 0 && <div className="menu-label">Недавние</div>}
          {results.map((r, i) => (
            <button
              key={r.id}
              className={'search-item' + (i === sel ? ' selected' : '')}
              onMouseEnter={() => setSel(i)}
              onClick={() => choose(r.id)}
            >
              <I.Chat size={16} className="search-item-icon" />
              <div className="search-item-text">
                <div className="search-item-title">
                  <Highlight text={r.title} q={q} />
                </div>
                {r.snippet && (
                  <div className="search-item-snippet">
                    <Highlight text={r.snippet} q={q} />
                  </div>
                )}
              </div>
              <span className="search-item-time">{listTime(r.updatedAt)}</span>
            </button>
          ))}
          {searching && !pending && results.length === 0 && <div className="search-empty">Ничего не нашлось</div>}
        </div>
      </div>
    </div>
  );
}

// ---------- Страницы-заглушки ----------

export function Placeholder({
  icon,
  title,
  lead,
  features,
  action,
  onAction,
}: {
  icon: ReactNode;
  title: string;
  lead: string;
  features: { icon: ReactNode; title: string; text: string }[];
  action: string;
  /** Без обработчика кнопка выключена и показывается «Скоро». */
  onAction?: () => void;
}) {
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header">
          <h1>{title}</h1>
          <button className="btn primary" disabled={!onAction} aria-label={onAction ? undefined : 'Появится после MVP'} onClick={onAction}>
            <I.Plus size={16} /> {action}
          </button>
        </div>
        <div className="page-empty">
          <div className="page-empty-icon">{icon}</div>
          {!onAction && <div className="page-soon">Скоро</div>}
          <p>{lead}</p>
          <div className="page-features">
            {features.map((f) => (
              <div key={f.title} className="page-feature">
                <span className="page-feature-icon">{f.icon}</span>
                <div>
                  <div className="page-feature-title">{f.title}</div>
                  <div className="page-feature-text">{f.text}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ArtifactsPage({ onOpen }: { onOpen: (a: ArtifactSummary) => void }) {
  const [list, setList] = useState<ArtifactSummary[] | null>(null);
  useEffect(() => {
    api.listArtifacts().then(setList);
  }, []);
  if (list && list.length === 0) {
    return (
      <Placeholder
        icon={<I.Artifacts size={30} />}
        title="Артефакты"
        action="Новый артефакт"
        lead="Попросите модель сделать страницу, мини-игру, калькулятор или рисунок — он откроется справа от чата и будет работать прямо здесь, без интернета. Все созданные артефакты соберутся на этой странице."
        features={[
          { icon: <I.Code size={16} />, title: 'Страницы и приложения', text: 'HTML, CSS и JavaScript запускаются в окне рядом с чатом.' },
          { icon: <I.Shapes size={16} />, title: 'Рисунки и схемы', text: 'SVG-картинки и диаграммы.' },
          { icon: <I.File size={16} />, title: 'Можно скачать', text: 'Любой артефакт сохраняется файлом в один клик.' },
        ]}
      />
    );
  }
  return (
    <div className="page">
      <div className="page-inner wide">
        <div className="page-header">
          <h1>Артефакты</h1>
          {list && <span className="page-count">{list.length}</span>}
        </div>
        <div className="artifact-grid">
          {(list ?? []).map((a) => (
            <button key={`${a.messageId}:${a.start}`} className="artifact-tile" onClick={() => onOpen(a)}>
              <div className="artifact-thumb">
                <ArtifactFrame artifact={a} className="artifact-thumb-frame" />
              </div>
              <div className="artifact-tile-text">
                <div className="artifact-tile-title">{a.title}</div>
                <div className="artifact-tile-meta">
                  {LANG_LABEL[a.lang]} · {listTime(a.updatedAt)}
                </div>
                <div className="artifact-tile-chat">
                  <I.Chat size={13} /> {a.chatTitle}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Страница «Модели»: что лежит на компьютере (включить одним нажатием) и каталог проверенных моделей для скачивания.
 */
/** Последний список моделей: страница открывается сразу, а свежий список подтягивается следом. */
let modelsCache: SetupInfo | null = null;
export const cachedModels = () => modelsCache;
/** Свежий список моделей (для меню под полем ввода) — заодно обновляет кэш страницы. */
export async function refreshModels() {
  const s = await api.getSetup();
  modelsCache = modelsCache ? { ...s, models: merge(s.models, modelsCache.models) } : s;
  return modelsCache;
}

export function ModelsPage({ onSwitched }: { onSwitched: () => void }) {
  const [info, setInfo] = useState<SetupInfo | null>(modelsCache);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = () =>
    api.getSetup().then(
      (s) =>
        setInfo((old) => {
          const next = old ? { ...s, models: merge(s.models, old.models) } : s;
          modelsCache = next;
          return next;
        }),
      (e) => setError((e as Error).message),
    );
  useEffect(() => {
    load();
  }, []);
  // Скачалась — перечитываем список: она появится среди моделей на компьютере
  const { jobs, start, stop, error: dlError } = useDownloads(info?.downloads, () => load());

  const switchTo = async (path: string) => {
    setBusy(path);
    setError('');
    try {
      await api.switchModel(path);
      onSwitched();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const pick = async () => {
    setError('');
    try {
      const r = await api.pickSetupFile('model', info?.model ?? undefined);
      if (r) setInfo((i) => i && { ...i, models: merge(i.models, r.models) });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const installed = new Set(info?.models.map((m) => m.path.toLowerCase()));
  const catalog = (info?.catalog ?? []).filter((c) => !(c.path && installed.has(c.path.toLowerCase())));

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header with-lead">
          <h1>Модели</h1>
        </div>
        <p className="page-lead">
          Здесь собраны модели, с которыми Synapane работает качественно и стабильно. Выберите подходящую по размеру
          видеокарты. Подойдут и другие модели в формате GGUF: добавьте свой файл или найдите нужную версию на Hugging Face.
        </p>
        {!info ? (
          error ? (
            <p className="setup-error">{error}</p>
          ) : (
            // Пока ищем модели на дисках — заготовки строк, чтобы страница не прыгала
            <div className="models-list models-skeleton" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="models-skel-row" />
              ))}
            </div>
          )
        ) : (
          <div className="models-content">
            <div className="menu-label models-label">Скачанные</div>
            <div className="models-list">
              {info.models.length === 0 && <p className="models-empty">Пока ни одной — скачайте модель ниже или добавьте свой файл.</p>}
              {info.models.map((m) => {
                const current = m.path.toLowerCase() === info.model?.toLowerCase();
                return (
                  <div key={m.path} className={'setup-dl' + (current ? ' current' : '')}>
                    <span className="setup-choice-icon">
                      <ModelLogo family={familyOf(m.name)} />
                    </span>
                    <span className="setup-choice-text">
                      <span className="setup-choice-title">{m.name}</span>
                      <span className="setup-choice-desc">
                        {gb(m.sizeMb)} ГБ
                        <FitLabel name={m.name} sizeMb={m.sizeMb} info={info} />
                      </span>
                    </span>
                    <button
                      className="icon-btn small"
                      aria-label="Показать в Проводнике"
                      onClick={() => api.revealModel(m.path).catch((e) => setError((e as Error).message))}
                    >
                      <I.Folder size={16} />
                    </button>
                    {current ? (
                      <span className="models-current">
                        <I.Check size={14} />
                        Включена
                      </span>
                    ) : (
                      <button className="btn small" disabled={!!busy} onClick={() => switchTo(m.path)}>
                        {busy === m.path ? 'Включаю…' : 'Включить'}
                      </button>
                    )}
                  </div>
                );
              })}
              <button className="btn small models-add" onClick={pick}>
                <I.Folder size={13} />
                Добавить свой файл .gguf
              </button>
            </div>
            {catalog.length > 0 && (
              <>
                <div className="menu-label models-label">Можно скачать</div>
                <div className="models-list">
                  {catalog.map((c) => (
                    <DownloadRow
                      key={c.id}
                      title={c.name}
                      icon={<ModelLogo family={c.family} />}
                      link={c.link}
                      desc={
                        <>
                          {gb(c.sizeMb)} ГБ · {c.desc}
                          <FitLabel name={c.name} sizeMb={c.sizeMb} info={info} />
                        </>
                      }
                      job={jobs[c.id]}
                      onStart={() => start(c.id)}
                      onStop={() => stop(c.id)}
                    />
                  ))}
                </div>
              </>
            )}
            {(error || dlError) && <p className="setup-error">{error || dlError}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

/** Списки моделей без повторов (по пути). */
function merge<T extends { path: string }>(a: T[], b: T[]): T[] {
  const seen = new Set(a.map((m) => m.path.toLowerCase()));
  return [...a, ...b.filter((m) => !seen.has(m.path.toLowerCase()))];
}
