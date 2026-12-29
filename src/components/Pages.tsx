import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { quantOf } from '../api/logic';
import * as I from '../icons';
import { api, spaceOf, type ArtifactSummary, type ChatSummary, type ImageModel, type SearchResult, type SetupInfo, type VoiceModel } from '../api';
import { BuildPick, CatalogRow, ModelLink, DownloadRow, CapTags, FitLabel, ImageDesc, ImageFit, Size, VoiceDesc, catalogOf, jobActive, chatSize, gb, imageSize, useDownloads, voiceSize } from './SetupWizard';
import { ModelLogo, familyOf } from './ModelLogo';
import { LANG_LABEL } from '../artifacts';
import { ArtifactFrame } from './Artifact';
import { listTime } from '../utils';
import { ConfirmModal, useSlidingThumb } from './Overlays';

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
  const shown = new Set(recent.map((c) => c.id));
  const results: SearchResult[] = searching ? found.filter((r) => shown.has(r.id)) : recent;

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

  /** Ниже ещё есть чаты — низ списка мягко растворяется. */
  const [more, setMore] = useState(false);
  const checkMore = () => {
    const el = listRef.current;
    setMore(!!el && el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  };
  useEffect(checkMore, [results]);

  // Esc закрывает поиск, даже если щёлкнули мимо строки ввода
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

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
        <div className={'search-list' + (more ? ' more' : '')} ref={listRef} onScroll={checkMore}>
          {!q && results.length > 0 && <div className="menu-label">Недавние</div>}
          {results.map((r, i) => (
            <button
              key={r.id}
              className={'search-item' + (i === sel ? ' selected' : '')}
              onMouseEnter={() => setSel(i)}
              onClick={() => choose(r.id)}
            >
              {spaceOf(r) === 'api' ? (
                <I.Cloud size={16} className="search-item-icon" />
              ) : (
                <I.Chat size={16} className="search-item-icon" />
              )}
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

/** «Артефакты»: всё, что модель сделала в чатах. «Новый артефакт» открывает новый чат. */
export function ArtifactsPage({
  chats,
  onOpen,
  onNew,
}: {
  /** Чаты открытого режима: показываем артефакты только из них. */
  chats: ChatSummary[];
  onOpen: (a: ArtifactSummary) => void;
  onNew: () => void;
}) {
  const [all, setAll] = useState<ArtifactSummary[] | null>(null);
  useEffect(() => {
    api.listArtifacts().then(setAll);
  }, []);
  const ids = new Set(chats.map((c) => c.id));
  const list = all?.filter((a) => ids.has(a.chatId));
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header">
          <h1>Артефакты</h1>
          {!!list?.length && <span className="page-count">{list.length}</span>}
          {!!list?.length && (
            <button className="btn small primary" onClick={onNew}>
              <I.Plus size={14} /> Новый артефакт
            </button>
          )}
        </div>
        {list && !list.length && (
          <div className="page-empty">
            <I.Artifacts size={32} />
            <p>Артефактов пока нет</p>
            <button className="btn small" onClick={onNew}>
              <I.Plus size={14} /> Новый артефакт
            </button>
          </div>
        )}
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
                  <I.Chat size={14} /> {a.chatTitle}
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

export type ModelsTab = 'chat' | 'images' | 'voice' | 'translate';
const TAB_NAMES: Record<ModelsTab, string> = { chat: 'Языковые модели', images: 'Генерация изображений', voice: 'Распознавание речи', translate: 'Перевод' };

/** split — вкладка, перед которой стоит черта: слева модели для видеокарты, справа помощники на процессоре. */
export function ModelTabs({ ids, split, tab, onTab }: { ids: ModelsTab[]; split?: ModelsTab; tab: ModelsTab; onTab: (t: ModelsTab) => void }) {
  // Подложка переключателя плавно едет к выбранной вкладке, как в настройках
  const ref = useSlidingThumb<HTMLDivElement>(tab);
  return (
    <div className="segmented models-tabs" role="tablist" ref={ref}>
      {ids.map((id) => (
        <button key={id} role="tab" aria-selected={tab === id} className={(tab === id ? 'on' : '') + (id === split ? ' split' : '')} onClick={() => onTab(id)}>
          {TAB_NAMES[id]}
        </button>
      ))}
    </div>
  );
}

export function ModelsPage({
  tab,
  onTab,
  onSwitched,
  voiceModel,
  onVoiceModel,
  imageModel,
  onImageModel,
  translator,
  onTranslator,
}: {
  tab: ModelsTab;
  onTab: (t: ModelsTab) => void;
  onSwitched: () => void;
  voiceModel: string | null;
  onVoiceModel: (id: string | null) => void;
  imageModel: string | null;
  onImageModel: (id: string | null) => void;
  translator: string | null;
  onTranslator: (id: string | null) => void;
}) {
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header with-lead">
          <h1>Модели</h1>
        </div>
        <ModelTabs ids={['chat', 'images', 'voice', 'translate']} split="voice" tab={tab} onTab={onTab} />
        {/* key — при смене вкладки содержимое плавно появляется заново */}
        <div className="models-tab" key={tab}>
          {tab === 'chat' ? (
            <ChatModels onSwitched={onSwitched} />
          ) : tab === 'images' ? (
            <ImageModels current={imageModel} onPick={onImageModel} />
          ) : tab === 'translate' ? (
            <VoiceModels current={translator} onPick={onTranslator} source={api.getTranslators} lead="Некоторые модели для изображений лучше понимают английский. Скачайте переводчик, чтобы быстро переводить свои промпты. Он работает на CPU и не занимает видеопамять." />
          ) : (
            <VoiceModels current={voiceModel} onPick={onVoiceModel} />
          )}
        </div>
      </div>
    </div>
  );
}

/** Корзина у скачанной модели: спрашивает и стирает её с диска. */
function DeleteModel({ m, onDeleted, onError }: { m: { id: string; name: string; diskMb?: number }; onDeleted: () => void; onError: (text: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const mb = m.diskMb ?? 0;
  const remove = async () => {
    setAsking(false);
    setBusy(true);
    onError('');
    try {
      await api.deleteModel(m.id);
      onDeleted();
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <button className="icon-btn small" aria-label={`Удалить ${m.name}`} data-tip="Удалить модель" disabled={busy} onClick={() => setAsking(true)}>
        {busy ? <span className="spinner" /> : <I.Delete size={16} />}
      </button>
      {asking &&
        createPortal(
          <ConfirmModal
            title={`Удалить ${m.name}?`}
            text={`Освободится ${mb < 1024 ? `${mb} МБ` : `${gb(mb)} ГБ`}. Модель можно будет скачать снова.`}
            confirmLabel="Удалить"
            onConfirm={() => void remove()}
            onClose={() => setAsking(false)}
          />,
          document.body,
        )}
    </>
  );
}

/** Модели для картинок: скачать (вместе с первой — и движок), выбрать, показать в Проводнике. */
function ImageModels({ current, onPick }: { current: string | null; onPick: (id: string | null) => void }) {
  const [list, setList] = useState<ImageModel[] | null>(null);
  const [error, setError] = useState('');
  const load = () => api.getImageModels().then(setList, (e) => setError((e as Error).message));
  useEffect(() => {
    load();
  }, []);
  const { jobs, start, stop, discard, error: dlError } = useDownloads(undefined, (d) => {
    load();
    // Первая скачанная модель сразу становится рабочей
    if (!current && list?.some((v) => v.id === d.id)) onPick(d.id);
  });
  const have = (list ?? []).filter((v) => v.path);
  /** Все сборки той же модели (у модели с одной сборкой — она сама). */
  const builds = (v: ImageModel) => (list ?? []).filter((x) => (v.base ? x.base === v.base : x.id === v.id));
  /** Какую сборку выбрали в карточке: номер модели → номер сборки. */
  const [picked, setPicked] = useState<Record<string, string>>({});
  /** Карточка на модель: что качается, что выбрали, иначе самая точная из тех, что помещаются. */
  const best = (all: ImageModel[]) => all.filter((b) => b.fits).at(-1) ?? (all.every((b) => b.fits === undefined) ? all.find((b) => b.id === b.base) : undefined) ?? all[0];
  const more = [...new Set((list ?? []).map((v) => v.base ?? v.id))].flatMap((id) => {
    const all = (list ?? []).filter((v) => (v.base ?? v.id) === id);
    const busy = all.filter((v) => !v.path && jobActive(jobs[v.id]));
    if (busy.length) return busy;
    if (all.some((v) => v.path)) return [];
    return [all.find((v) => v.id === picked[id]) ?? best(all)];
  });
  const row = (v: ImageModel) => (
    <DownloadRow
      key={v.base ?? v.id}
      title={v.name}
      size={
        v.quant && !jobActive(jobs[v.id]) ? (
          <Size>
            {v.author} · <BuildPick value={v} builds={builds(v)} best={best(builds(v)).id} fit={(b) => <ImageFit v={b} />} onPick={(b) => setPicked((p) => ({ ...p, [v.base!]: b.id }))} />
          </Size>
        ) : (
          imageSize(v)
        )
      }
      icon={<ModelLogo family={v.family} />}
      link={v.link}
      desc={<ImageDesc v={v} />}
      job={jobs[v.id]}
      onStart={() => start(v.id)}
      onStop={() => stop(v.id)}
      onCancel={() => discard(v.id)}
    />
  );
  /** У скачанной модели докачивается файл для правки — вместо карточки полоска загрузки. */
  const adding = (v: ImageModel) => !!v.editMissingMb && !!jobs[v.id] && jobs[v.id].state !== 'done';
  return (
    <>
      <p className="page-lead">
        Диффузионные модели на stable-diffusion.cpp. При нехватке видеопамяти языковая модель на время генерации
        выгружается.
      </p>
      {!list ? (
        error ? (
          <p className="setup-error">{error}</p>
        ) : (
          <div className="models-list models-skeleton tall" aria-busy="true">
            {[0, 1].map((i) => (
              <div key={i} className="models-skel-row" />
            ))}
          </div>
        )
      ) : (
        <div className="models-content">
          {have.length > 0 && (
            <>
              <div className="menu-label models-label">Скачанные</div>
              <div className="models-list">
                {have.map((v) => adding(v) ? row(v) : (
                  <div key={v.id} className={'setup-dl' + (v.id === current ? ' current' : '')}>
                    <span className="setup-choice-icon">
                      <ModelLogo family={v.family} />
                    </span>
                    <span className="setup-choice-text">
                      <span className="setup-choice-title">
                        {v.name}
                        <Size>
                          {builds(v).some((b) => !b.path) ? (
                            <>
                              {v.author} · <BuildPick value={v} builds={builds(v).filter((b) => !b.path)} fit={(b) => <ImageFit v={b} />} download onPick={(b) => start(b.id)} />
                            </>
                          ) : (
                            imageSize(v)
                          )}
                        </Size>
                      </span>
                      <span className="setup-choice-desc">
                        <ImageDesc v={v} />
                      </span>
                    </span>
                    {!!v.editMissingMb && (
                      <button className="btn small" onClick={() => start(v.id)}>
                        Докачать правку, {gb(v.editMissingMb)} ГБ
                      </button>
                    )}
                    <ModelLink link={v.link} />
                    <button
                      className="icon-btn small"
                      aria-label="Показать в Проводнике" data-tip=""
                      onClick={() => api.revealModel(v.path!).catch((e) => setError((e as Error).message))}
                    >
                      <I.Folder size={16} />
                    </button>
                    <DeleteModel
                      m={v}
                      onError={setError}
                      onDeleted={() => {
                        // Удалили рабочую — включаем другую скачанную
                        if (v.id === current) onPick(have.find((x) => x.id !== v.id)?.id ?? null);
                        void load();
                      }}
                    />
                    {v.id === current ? (
                      <span className="models-current">
                        <I.Check size={14} />
                        Включена
                      </span>
                    ) : (
                      <button className="btn small" onClick={() => onPick(v.id)}>
                        Включить
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
          {more.length > 0 && (
            <>
              <div className="menu-label models-label">Можно скачать</div>
              <div className="models-list">
                {more.map((v) => row(v))}
              </div>
            </>
          )}
          {(error || dlError) && <p className="setup-error">{error || dlError}</p>}
        </div>
      )}
    </>
  );
}

/** Модели для голосового ввода (и так же — для перевода): скачать, выбрать, показать в Проводнике. Работают на процессоре. */
export function VoiceModels({
  current,
  onPick,
  source = api.getVoiceModels,
  lead = 'Модели для голосового ввода. Работают на CPU, видеопамять не занимают.',
}: {
  current: string | null;
  onPick: (id: string | null) => void;
  source?: () => Promise<VoiceModel[]>;
  lead?: string;
}) {
  const [list, setList] = useState<VoiceModel[] | null>(null);
  const [error, setError] = useState('');
  const load = () => source().then(setList, (e) => setError((e as Error).message));
  useEffect(() => {
    load();
  }, []);
  const { jobs, start, stop, discard, error: dlError } = useDownloads(undefined, (d) => {
    load();
    // Первая скачанная модель сразу становится рабочей — микрофон готов
    if (!current) onPick(d.id);
  });
  const have = (list ?? []).filter((v) => v.path);
  const more = (list ?? []).filter((v) => !v.path);
  return (
    <>
      <p className="page-lead">{lead}</p>
      {!list ? (
        error ? (
          <p className="setup-error">{error}</p>
        ) : (
          <div className="models-list models-skeleton tall" aria-busy="true">
            {[0, 1].map((i) => (
              <div key={i} className="models-skel-row" />
            ))}
          </div>
        )
      ) : (
        <div className="models-content">
          {have.length > 0 && (
            <>
              <div className="menu-label models-label">Скачанные</div>
              <div className="models-list">
                {have.map((v) => (
                  <div key={v.id} className={'setup-dl' + (v.id === current ? ' current' : '')}>
                    <span className="setup-choice-icon">
                      <ModelLogo family={v.family} />
                    </span>
                    <span className="setup-choice-text">
                      <span className="setup-choice-title">
                        {v.name}
                        <Size>{voiceSize(v)}</Size>
                      </span>
                      <span className="setup-choice-desc">
                        <VoiceDesc v={v} />
                      </span>
                    </span>
                    <ModelLink link={v.link} />
                    <button
                      className="icon-btn small"
                      aria-label="Показать в Проводнике" data-tip=""
                      onClick={() => api.revealModel(v.path!).catch((e) => setError((e as Error).message))}
                    >
                      <I.Folder size={16} />
                    </button>
                    <DeleteModel
                      m={v}
                      onError={setError}
                      onDeleted={() => {
                        // Удалили рабочую — включаем другую скачанную
                        if (v.id === current) onPick(have.find((x) => x.id !== v.id)?.id ?? null);
                        void load();
                      }}
                    />
                    {v.id === current ? (
                      <span className="models-current">
                        <I.Check size={14} />
                        Включена
                      </span>
                    ) : (
                      <button className="btn small" onClick={() => onPick(v.id)}>
                        Включить
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
          {more.length > 0 && (
            <>
              <div className="menu-label models-label">Можно скачать</div>
              <div className="models-list">
                {more.map((v) => (
                  <DownloadRow
                    key={v.id}
                    title={v.name}
                    size={voiceSize(v)}
                    icon={<ModelLogo family={v.family} />}
                    link={v.link}
                    desc={<VoiceDesc v={v} />}
                    job={jobs[v.id]}
                    onStart={() => start(v.id)}
                    onStop={() => stop(v.id)}
                    onCancel={() => discard(v.id)}
                  />
                ))}
              </div>
            </>
          )}
          {(error || dlError) && <p className="setup-error">{error || dlError}</p>}
        </div>
      )}
    </>
  );
}

function ChatModels({ onSwitched }: { onSwitched: () => void }) {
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
  const { jobs, start, stop, discard, error: dlError } = useDownloads(info?.downloads, () => load());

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
  /** Переключатель «V2»: модель перезапустится с дополнением или без него. */
  const toggleLora = async (on: boolean) => {
    setBusy('lora');
    setError('');
    try {
      await api.setLora(on);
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

  // Скачана любая сборка — модель уходит наверх, и другую сборку берут там же
  const catalog = (info?.catalog ?? []).filter((c) => !info?.models.some((m) => catalogOf([c], m)));

  return (
    <>
      <p className="page-lead">
        Локальные LLM в формате GGUF: проверенные сборки и любые ваши файлы.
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
            {info.models.length === 0 && <p className="models-empty">Скачанных моделей нет</p>}
            {info.models.map((m) => {
              const current = m.path.toLowerCase() === info.model?.toLowerCase();
              // Удаляем только то, что скачал Synapane: чужие файлы могут быть нужны другим программам
              const c = catalogOf(info.catalog, m);
              const saved = c?.builds.find((b) => b.path?.toLowerCase() === m.path.toLowerCase());
              const quant = quantOf(m.path);
              // Остальные сборки этой модели, которых ещё нет на компьютере
              const more = c?.builds.filter((b) => !b.path && b.quant !== quant && !jobActive(jobs[b.id])) ?? [];
              // Другая сборка качается — её строка сразу под последней скачанной
              const last = c && info.models.filter((x) => catalogOf([c], x)).at(-1) === m;
              const loading = last && c.builds.some((b) => jobActive(jobs[b.id]));
              return (
                <Fragment key={m.path}>
                <div className={'setup-dl' + (current ? ' current' : '')}>
                  <span className="setup-choice-icon">
                    <ModelLogo family={familyOf(m.name)} />
                  </span>
                  <span className="setup-choice-text">
                    <span className="setup-choice-title">
                      {m.name}
                      {c && more.length > 0 ? (
                        <BuildPick value={{ sizeMb: m.sizeMb, quant }} builds={more} fit={(b) => <FitLabel name={c.name} sizeMb={b.sizeMb} tableMb={b.tableMb} info={info} />} download onPick={(b) => start(b.id)} />
                      ) : (
                        <Size>{chatSize(m.sizeMb, quant)}</Size>
                      )}
                    </span>
                    <span className="setup-choice-desc">
                      <CapTags m={m} note={<FitLabel name={m.name} sizeMb={m.sizeMb} tableMb={m.tableMb} info={info} />} />
                    </span>
                  </span>
                  {current && m.lora && (
                    <button
                      className={'btn small models-lora' + (info.lora ? ' on' : '')}
                      aria-pressed={!!info.lora}
                      aria-label={info.lora ? 'Выключить V2' : 'Включить V2'}
                      disabled={!!busy}
                      onClick={() => toggleLora(!info.lora)}
                    >
                      {busy === 'lora' ? <span className="spinner" /> : info.lora ? <I.Check size={14} /> : <I.Plus size={14} />}
                      V2
                    </button>
                  )}
                  <button
                    className="icon-btn small"
                    aria-label="Показать в Проводнике" data-tip=""
                    onClick={() => api.revealModel(m.path).catch((e) => setError((e as Error).message))}
                  >
                    <I.Folder size={16} />
                  </button>
                  {saved && !current && (
                    <DeleteModel
                      m={{ ...saved, name: `${m.name} ${saved.quant}` }}
                      onError={setError}
                      onDeleted={() => {
                        setInfo((i) => i && (modelsCache = { ...i, models: i.models.filter((x) => x.path !== m.path) }));
                        void load();
                      }}
                    />
                  )}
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
                {loading && <CatalogRow c={c} info={info} jobs={jobs} onStart={start} onStop={stop} onCancel={discard} />}
                </Fragment>
              );
            })}
            <button className="btn small models-add" onClick={pick}>
              <I.Folder size={14} />
              Добавить свой файл .gguf
            </button>
          </div>
          {catalog.length > 0 && (
            <>
              <div className="menu-label models-label">Можно скачать</div>
              <div className="models-list">
                {catalog.map((c) => (
                  <CatalogRow key={c.id} c={c} info={info} jobs={jobs} onStart={start} onStop={stop} onCancel={discard} />
                ))}
              </div>
            </>
          )}
          {(error || dlError) && <p className="setup-error">{error || dlError}</p>}
        </div>
      )}
    </>
  );
}

/** Списки моделей без повторов (по пути). */
function merge<T extends { path: string }>(a: T[], b: T[]): T[] {
  const seen = new Set(a.map((m) => m.path.toLowerCase()));
  return [...a, ...b.filter((m) => !seen.has(m.path.toLowerCase()))];
}
