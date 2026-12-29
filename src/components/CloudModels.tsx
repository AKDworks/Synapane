/*
 * Модели по API: подключить сервис по ключу, найти и включить модель. Страница «Модели» и шаги первой настройки.
 */
import { useEffect, useRef, useState } from 'react';
import * as I from '../icons';
import { CLOUD_FULL, MAX_CLOUD_MODELS, api, type CloudModel, type CloudService, type CloudState } from '../api';
import { CapTags } from './SetupWizard';
import { Compare } from './Compare';
import { CloudLogo } from './ModelLogo';
import { ModelTabs, VoiceModels, type ModelsTab } from './Pages';
import { Option } from './Composer';
import { Collapse } from './ToolRuns';
import { ConfirmModal, Presence, useDismiss } from './Overlays';

const SERVICES: { id: CloudService; title: string; desc: string; keys?: string }[] = [
  { id: 'openrouter', title: 'OpenRouter', desc: 'Сотни моделей, есть бесплатные', keys: 'https://openrouter.ai/settings/keys' },
  { id: 'openai', title: 'OpenAI', desc: 'Модели GPT напрямую', keys: 'https://platform.openai.com/api-keys' },
  { id: 'custom', title: 'Другой адрес', desc: 'Любой OpenAI-совместимый сервис' },
];
/** Сколько моделей показываем сразу и добавляем кнопкой. */
const PAGE = 20;

export const cents = (n: number) => `${String(n).replace('.', ',')} $`;
/** Цена за 1 млн токенов двумя строками: на странице стоит справа, в мастере рядом с названием. */
export function Price({ m }: { m: CloudModel }) {
  if (m.priceIn === undefined || m.priceOut === undefined) return null;
  return isFree(m) ? (
    <span className="cloud-price setup-fit ok">Бесплатно</span>
  ) : (
    <span className="cloud-price">
      <span>
        Запрос <b>{cents(m.priceIn)}</b>
      </span>
      <span>
        Ответ <b>{cents(m.priceOut)}</b>
      </span>
    </span>
  );
}
export const isFree = (m: CloudModel) => m.priceIn === 0 && m.priceOut === 0;
/** Для «Сначала дешёвые»: в чате запрос обычно втрое длиннее ответа. Цена неизвестна — в конец списка. */
const weight = (m: CloudModel) => (m.priceIn === undefined || m.priceOut === undefined ? Number.MAX_VALUE : m.priceIn * 3 + m.priceOut);

/** Кнопки у поиска: бесплатные отдельно, платные от дешёвых к дорогим. Кнопка есть, только если в списке найдётся подходящая модель. */
const FILTERS = [
  { id: 'free', label: 'Только бесплатные', when: isFree },
  { id: 'cheap', label: 'Сначала дешёвые', when: (m: CloudModel) => !!m.priceIn || !!m.priceOut },
] as const;

const Disconnect = ({ name, onConfirm, onClose }: { name: string; onConfirm: () => void; onClose: () => void }) => (
  <ConfirmModal
    title={`Отключить ${name}?`}
    text="Ключ и добавленные модели этого сервиса удалятся из Synapane."
    confirmLabel="Отключить"
    onConfirm={onConfirm}
    onClose={onClose}
  />
);

/** Строка сервиса: подключить (поля открываются тут же) или отключить. */
function Service({ s, connected, onState }: { s: (typeof SERVICES)[number]; connected?: string; onState: (c: CloudState) => void }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [peek, setPeek] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  // Без прокрутки: форма ещё раскрывается, и браузер сдвинул бы её внутри
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (open) form.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [open]);
  const run = async (job: Promise<CloudState>) => {
    setBusy(true);
    setError('');
    try {
      onState(await job);
      setOpen(false);
      setKey('');
      setPeek(false);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const ready = s.id === 'custom' ? !!url.trim() : !!key.trim();
  return (
    <div className="setup-dl cloud-service">
      <div className="cloud-service-row">
        <span className="setup-choice-text">
          <span className="setup-choice-title">
            {connected && s.id === 'custom' ? connected : s.title}
            {connected && <span className="setup-fit ok">Подключено</span>}
          </span>
          <span className="setup-choice-desc">{s.desc}</span>
        </span>
        {connected ? (
          <button className="btn small" disabled={busy} onClick={() => setAsking(true)}>
            Отключить
          </button>
        ) : (
          <button
            className="btn small"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
              setPeek(false);
            }}
          >
            {open ? 'Отмена' : 'Подключить'}
          </button>
        )}
      </div>
      <Collapse open={open && !connected}>
        <form
          ref={form}
          inert={!open}
          className="cloud-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) void run(api.connectCloud(s.id, key, url));
          }}
        >
          {s.id === 'custom' && (
            <input className="text-input" aria-label="Адрес сервиса" placeholder="https://api.example.com/v1" value={url} onChange={(e) => setUrl(e.target.value)} />
          )}
          <div className="cloud-key">
            <div className="cloud-secret">
              <input
                className="text-input"
                type={peek ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                aria-label="Ключ"
                placeholder={s.id === 'custom' ? 'Ключ, если нужен' : 'Вставьте ключ'}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              {key && (
                <button type="button" className="cloud-peek" aria-label={peek ? 'Скрыть ключ' : 'Показать ключ'} data-tip="" onClick={() => setPeek(!peek)}>
                  {peek ? <I.EyeOff size={16} /> : <I.Eye size={16} />}
                </button>
              )}
            </div>
            {s.keys && (
              <button type="button" className="btn small" onClick={() => window.open(s.keys, '_blank', 'noopener')}>
                Получить ключ
              </button>
            )}
            <button className="btn small primary" disabled={!ready || busy}>
              {busy ? 'Проверяю…' : 'Подключить'}
            </button>
          </div>
          {error && <p className="setup-error">{error}</p>}
        </form>
      </Collapse>
      {asking && connected && (
        <Disconnect
          name={connected}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void run(api.disconnectCloud(s.id));
          }}
        />
      )}
    </div>
  );
}

/** Строки сервисов: в мастере все, на странице «Модели» только неподключённые. */
export function Services({ cloud, onCloud, all }: { cloud: CloudState; onCloud: (c: CloudState) => void; all?: boolean }) {
  const name = (id: CloudService) => cloud.connections.find((c) => c.service === id)?.name;
  return (
    <div className="models-list">
      {SERVICES.filter((s) => all || !name(s.id)).map((s) => (
        <Service key={s.id} s={s} connected={name(s.id)} onState={onCloud} />
      ))}
    </div>
  );
}

/** Списки, которые уже загружали: при возвращении на страницу они видны сразу, свежие подтягиваются следом. */
const loaded: Record<string, CloudModel[]> = {};

/** Все модели сервиса: поиск, кнопки «Только бесплатные» и «Сначала дешёвые», показ порциями. skip — какие не показывать. */
export function useCloudSearch(service: CloudState['connections'][number] | undefined, skip?: Set<string>) {
  const [lists, setLists] = useState(loaded);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<'free' | 'cheap' | null>(null);
  const [count, setCount] = useState(PAGE);
  const [error, setError] = useState('');
  // Сервис могли подключить заново с другим адресом — тогда и список другой
  const key = service && `${service.service} ${service.name}`;
  const list = key ? lists[key] : undefined;
  const id = service?.service;
  useEffect(() => {
    if (!key || !id) return;
    setError('');
    let alive = true;
    api.listCloudModels(id).then(
      (l) => {
        loaded[key] = l;
        if (alive) setLists({ ...loaded });
      },
      (e) => alive && !loaded[key] && setError((e as Error).message),
    );
    return () => {
      alive = false;
    };
  }, [key, id]);
  useEffect(() => {
    setOnly(null);
    setCount(PAGE);
  }, [key]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (list ?? []).filter((m) => !skip?.has(m.id) && (!only || isFree(m) === (only === 'free')) && words.every((w) => `${m.name} ${m.id}`.toLowerCase().includes(w)));
  if (only === 'cheap') found.sort((a, b) => weight(a) - weight(b));
  const bar = (
    <div className="cloud-filter">
      <label className="cloud-search">
        <I.Search size={16} />
        <input
          placeholder="Найти модель"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCount(PAGE);
          }}
        />
      </label>
      {FILTERS.filter((f) => list?.some(f.when)).map((f) => (
        <button
          key={f.id}
          className={'btn small cloud-free' + (only === f.id ? ' on' : '')}
          aria-pressed={only === f.id}
          onClick={() => {
            setOnly(only === f.id ? null : f.id);
            setCount(PAGE);
          }}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
  /** Под списком: «Показать ещё», «Ничего не нашлось» или заготовки строк, пока список едет. */
  const rest = list ? (
    found.length ? (
      found.length > count && (
        <button className="btn small cloud-more" onClick={() => setCount(count + PAGE)}>
          Показать ещё
        </button>
      )
    ) : (
      <p className="models-empty">Ничего не нашлось</p>
    )
  ) : (
    !error && (
      <div className="models-list models-skeleton tall cloud-skeleton" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="models-skel-row" />
        ))}
      </div>
    )
  );
  return { bar, all: list, found: found.slice(0, count), rest, ready: !!list, error, searching: !!words.length || !!only };
}

/** Кнопка сервиса справа от заголовка: переключиться на другой, подключить ещё один, отключить. */
function ServiceMenu({
  cloud,
  shown,
  onShow,
  onAdd,
  onCopyKey,
  onDisconnect,
}: {
  cloud: CloudState;
  shown: CloudState['connections'][number];
  onShow: (s: CloudService) => void;
  onAdd: () => void;
  onCopyKey: () => void;
  onDisconnect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  const then = (job: () => void) => () => {
    setOpen(false);
    job();
  };
  return (
    <div className="cloud-menu" ref={ref}>
      <button className={'btn small' + (open ? ' open' : '')} aria-expanded={open} onClick={() => setOpen(!open)}>
        {/* Сервисов несколько: галочка читалась бы как «включён этот», а кнопка только выбирает, чей список виден */}
        {cloud.connections.length < 2 && <I.Check size={14} className="cloud-menu-ok" />}
        {shown.name}
        <I.Caret size={12} className="chip-caret" />
      </button>
      <Presence when={open}>
        {() => (
          <div className="menu">
            {cloud.connections.length > 1 && (
              <>
                {cloud.connections.map((c) => (
                  <Option key={c.service} active={c === shown} title={c.name} onClick={then(() => onShow(c.service))} />
                ))}
                <div className="menu-sep" />
              </>
            )}
            {shown.hasKey && (
              <button onClick={then(onCopyKey)}>
                <I.Copy size={14} /> Скопировать ключ
              </button>
            )}
            {cloud.connections.length < SERVICES.length && (
              <button onClick={then(onAdd)}>
                <I.Plus size={14} /> Добавить сервис
              </button>
            )}
            <button className="danger" onClick={then(onDisconnect)}>
              <I.Close size={14} /> Отключить {shown.name}
            </button>
          </div>
        )}
      </Presence>
    </div>
  );
}

/** Страница «Модели» в режиме «API». */
export function CloudPage({
  cloud,
  current,
  onCloud,
  onPick,
  onNotice,
  tab,
  onTab,
  voiceModel,
  onVoiceModel,
}: {
  cloud: CloudState;
  /** Модель открытого чата, а если чат новый — модель для новых. */
  current?: string;
  onCloud: (c: CloudState) => void;
  /** Включить модель: она становится моделью новых чатов и открытого сейчас. */
  onPick: (id: string) => Promise<void>;
  onNotice: (text: string, kind?: 'ok' | 'error') => void;
  tab: ModelsTab;
  onTab: (t: ModelsTab) => void;
  voiceModel: string | null;
  onVoiceModel: (id: string | null) => void;
}) {
  const [service, setService] = useState<CloudService | null>(null);
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const shown = cloud.connections.find((c) => c.service === service) ?? cloud.connections.at(-1);
  // Добавленные стоят выше своим списком
  const models = useCloudSearch(shown, new Set(cloud.models.map((m) => m.id)));
  const run = async (id: string, job: () => Promise<unknown>) => {
    setBusy(id);
    setError('');
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  };

  /** Чей счёт тратит модель: видно, когда сервисов несколько. */
  const via = (m: CloudModel) => (cloud.connections.length > 1 ? cloud.connections.find((c) => c.service === m.service)?.name : undefined);
  const full = cloud.models.length >= MAX_CLOUD_MODELS;
  // Добавленные могли сохраниться раньше, чем список узнал о модели новое
  const added = cloud.models.map((m) => models.all?.find((x) => x.id === m.id) ?? m);
  const everything = [...added, ...(models.all ?? []).filter((m) => !added.some((x) => x.id === m.id))];
  /** «Включить» или «Включена»: в карточке и под моделью в сравнении. */
  const power = (m: CloudModel) => {
    const locked = full && !added.some((x) => x.id === m.id);
    return m.id === current ? (
      <span className="models-current">
        <I.Check size={14} />
        Включена
      </span>
    ) : (
      <button
        className={'btn small' + (locked ? ' locked' : '')}
        aria-disabled={locked}
        disabled={!!busy}
        onClick={() => (locked ? onNotice(CLOUD_FULL) : void run(m.id, () => onPick(m.id)))}
      >
        {busy === m.id ? 'Включаю…' : 'Включить'}
      </button>
    );
  };
  const row = (m: CloudModel, added: boolean) => {
    const on = m.id === current;
    return (
      <div key={m.id} className={'setup-dl' + (on ? ' current' : '')}>
        <span className="setup-choice-icon">
          <CloudLogo id={m.id} />
        </span>
        <span className="setup-choice-text">
          <span className="setup-choice-title">
            {m.name}
            {via(m) && <span className="spend-via cloud-via">{via(m)}</span>}
          </span>
          <span className="setup-choice-desc">
            {(m.contextSize || m.size) && <CapTags m={{ ...m, maxContext: m.contextSize }} />}
          </span>
        </span>
        <Price m={m} />
        {added && (
          <button
            className="icon-btn small"
            aria-label={`Убрать ${m.name}`}
            data-tip="Убрать из меню"
            disabled={!!busy}
            onClick={() => void run('remove', async () => onCloud(await api.removeCloudModel(m.id)))}
          >
            <I.Close size={16} />
          </button>
        )}
        {power(m)}
      </div>
    );
  };

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header with-lead">
          <h1>Модели</h1>
          {tab === 'chat' && shown && (
            <div className="cloud-tools">
              <button className="btn small" disabled={everything.length < 2} onClick={() => setComparing(true)}>
                <I.Compare size={14} />
                Сравнить модели
              </button>
              <ServiceMenu cloud={cloud} shown={shown} onShow={setService} onAdd={() => setAdding(true)} onCopyKey={() => void api.copyCloudKey(shown.service).then(() => onNotice('Ключ скопирован', 'ok'), (e: Error) => onNotice(e.message, 'error'))} onDisconnect={() => setAsking(true)} />
            </div>
          )}
        </div>
        <ModelTabs ids={['chat', 'voice']} tab={tab} onTab={onTab} />
        <div className="models-tab" key={tab}>
          {tab === 'voice' ? (
            <VoiceModels current={voiceModel} onPick={onVoiceModel} />
          ) : (
            <>
              <p className="page-lead">
                Облачные модели по вашему ключу. Ключ зашифрован и хранится локально, запросы идут напрямую провайдеру.
              </p>
              <Collapse open={adding || !shown}>
                <div className="menu-label models-label models-head">
                  Подключить сервис
                  {shown && (
                    <button className="icon-btn small" aria-label="Закрыть" onClick={() => setAdding(false)}>
                      <I.Close size={16} />
                    </button>
                  )}
                </div>
                <Services
                  cloud={cloud}
                  onCloud={(c) => {
                    setService(null);
                    setAdding(false);
                    onCloud(c);
                    // Ключ сам ничего не переключает: чаты остаются на прежней модели
                    const added = c.connections.at(-1);
                    if (added) onNotice(`${added.name} подключён. Теперь включите его модель`, 'ok');
                  }}
                />
              </Collapse>
              {cloud.models.length > 0 && (
                <>
                  <div className="menu-label models-label models-head">
                    Добавленные
                    <span>
                      {cloud.models.length} из {MAX_CLOUD_MODELS}
                    </span>
                  </div>
                  <div className="models-list">{added.map((m) => row(m, true))}</div>
                </>
              )}
              {shown && (
                <>
                  <div className="menu-label models-label models-head">
                    Все модели{cloud.connections.length > 1 && ` ${shown.name}`}
                    <span>Цены за 1 млн токенов</span>
                  </div>
                  {models.bar}
                  <div className={'models-list' + (models.ready ? ' cloud-found' : '')} key={String(models.ready)}>
                    {models.found.map((m) => row(m, false))}
                    {models.rest}
                  </div>
                </>
              )}
              {(error || models.error) && <p className="setup-error cloud-error">{error || models.error}</p>}
            </>
          )}
        </div>
      </div>
      {comparing && <Compare models={everything} current={current} action={power} onClose={() => setComparing(false)} />}
      {asking && shown && (
        <Disconnect
          name={shown.name}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void run('disconnect', async () => onCloud(await api.disconnectCloud(shown.service)));
          }}
        />
      )}
    </div>
  );
}
