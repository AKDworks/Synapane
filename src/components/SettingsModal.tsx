import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { api, FONTS, type FontId, CONTEXT_SCALES, DEFAULT_SETTINGS, REASONING_LEVELS, THEMES, type EngineInfo, type NavLayout, type OwnCommand, type Settings } from '../api';
import { Toggle, useSlidingThumb } from './Overlays';
import { MODE_DESC, MODE_LABEL } from '../permissions';
import { askNotify, notifyBlocked, setNotify } from '../notify';
import { version } from '../../package.json';
import { checkForUpdate, installUpdate, useUpdate } from '../update';
import { navInOrder } from '../nav';
import { InfoTip } from './Tooltip';
import { StatsTab } from './StatsTab';
import { NavEditor } from './NavEditor';
import { useDownloads } from './SetupWizard';

export type SettingsTab = 'profile' | 'stats' | 'general' | 'look' | 'answers' | 'model' | 'commands' | 'about';
type Tab = SettingsTab;

/** Три группы: вы и вид, модель, остальное (first — перед разделом линия). */
const TABS: { id: Tab; label: string; icon: ReactNode; first?: boolean }[] = [
  { id: 'profile', label: 'Профиль', icon: <I.User size={18} /> },
  { id: 'stats', label: 'Статистика', icon: <I.Stats size={18} /> },
  { id: 'general', label: 'Общие', icon: <I.Settings size={18} /> },
  { id: 'look', label: 'Внешний вид', icon: <I.Palette size={18} /> },
  { id: 'answers', label: 'Ответы', icon: <I.Sliders size={18} />, first: true },
  { id: 'model', label: 'Локальная модель', icon: <I.ModelFile size={18} /> },
  { id: 'commands', label: 'Свои команды', icon: <I.Commands size={18} />, first: true },
  { id: 'about', label: 'Справка', icon: <I.Info size={18} /> },
];

const HOTKEYS: [string, string][] = [
  ['Ctrl+Shift+O', 'Новый чат'],
  ['Ctrl+K', 'Поиск по чатам'],
  ['Ctrl+U', 'Прикрепить файлы'],
  ['Ctrl+B', 'Скрыть или показать боковую панель'],
  ['Ctrl+.', 'Скрыть или показать панель справа'],
  ['Ctrl+Shift+D', 'Изменения агента в проекте'],
  ['Ctrl+Shift+F', 'Файлы проекта'],
  ['Ctrl+клик', 'Выбрать несколько чатов'],
  ['Shift+клик', 'Выбрать чаты подряд'],
  ['Delete', 'Удалить выбранные чаты'],
  ['Ctrl+V', 'Вставить картинку из буфера'],
  ['Shift+Enter', 'Новая строка в сообщении'],
  ['/', 'Команды в поле ввода'],
];

// ---------- Кирпичики ----------

/** Текст из поиска по настройкам: строки, где его нет, прячутся. */
const SearchQuery = createContext('');

const textOf = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join(' ') : '';

function Row({
  label,
  desc,
  info,
  stacked,
  children,
}: {
  label: string;
  desc?: ReactNode;
  /** Значок «i» рядом с названием: только там, где без пояснения действительно непонятно. */
  info?: string;
  /** Элемент управления под текстом, а не справа (для полей ввода). */
  stacked?: boolean;
  children?: ReactNode;
}) {
  const query = useContext(SearchQuery);
  if (query && !`${label} ${textOf(desc)} ${info ?? ''}`.toLowerCase().includes(query)) return null;
  return (
    <div className={'set-row' + (stacked ? ' stacked' : '')}>
      <div className="set-text">
        <div className="set-label">
          {label}
          {info && <InfoTip about={label} text={info} />}
        </div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      {children && <div className="set-control">{children}</div>}
    </div>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  const ref = useSlidingThumb<HTMLDivElement>(value);
  return (
    <div className="segmented" role="radiogroup" ref={ref}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'on' : ''}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Сброс раздела. Место под значок есть всегда — появление не сдвигает страницу. */
function ResetButton({ shown, onClick }: { shown: boolean; onClick: () => void }) {
  return (
    <button className={'icon-btn small set-reset' + (shown ? '' : ' hidden')} tabIndex={shown ? 0 : -1} aria-label="Вернуть как было" data-tip="" onClick={onClick}>
      <I.Undo size={16} />
    </button>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-section">
      <div className="set-section-head">
        <h3>{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

/** Ряд карточек со шрифтами: буквы на каждой написаны её шрифтом. */
function FontPick({ title, value, onChange }: { title: string; value: FontId; onChange: (v: FontId) => void }) {
  const query = useContext(SearchQuery);
  const list = FONTS.filter((f) => !query || `${title} ${f.name}`.toLowerCase().includes(query));
  if (!list.length) return null;
  return (
    <Section title={title}>
      <div className="themes fonts" role="radiogroup" aria-label={title}>
        {list.map((f) => (
          <button key={f.id} className="theme" role="radio" aria-checked={value === f.id} onClick={() => onChange(f.id)}>
            <span className="theme-view font-view" style={{ fontFamily: f.css }}>
              <b>Аа</b>
            </span>
            <span className="theme-name">
              {f.name}
              {value === f.id && <I.Check size={12} />}
            </span>
          </button>
        ))}
      </div>
    </Section>
  );
}

const UPDATE_STEPS = {
  download: 'Скачиваю новую версию',
  install: 'Готовлю библиотеки, это может занять пару минут',
  build: 'Собираю новую версию',
  wait: 'Жду, пока модель закончит отвечать',
};

/** Версия и кнопка «Проверить обновление», она же «Обновить». */
function UpdateRow() {
  const u = useUpdate();
  const found = u.phase === 'checked' && u.info?.newer ? u.info : null;
  const busy = u.phase === 'checking' || u.phase === 'working' || u.phase === 'restarting';
  const desc = found ? (
    <>
      {found.git ? `Вышла ${found.latest}. Эта копия связана с Git, обновите её командой git pull.` : `Вышла ${found.latest}.`}{' '}
      <a href={found.page} target="_blank" rel="noreferrer">
        Что нового
      </a>
    </>
  ) : u.phase === 'checked' ? (
    'Это последняя версия.'
  ) : u.phase === 'working' ? (
    UPDATE_STEPS[u.step ?? 'download']
  ) : u.phase === 'restarting' ? (
    'Перезапускаю Synapane'
  ) : (
    u.error
  );
  return (
    <Row label={`Версия ${version}`} desc={desc}>
      {busy ? (
        <span className="spinner" role="status" aria-label="Подождите" />
      ) : found && !found.git ? (
        <button className="btn primary" onClick={() => void installUpdate()}>
          Обновить
        </button>
      ) : (
        <button className="btn" onClick={() => void checkForUpdate()}>
          Проверить обновление
        </button>
      )}
    </Row>
  );
}

/** Сборка llama.cpp и её обновление. Новая встаёт в папку Synapane, поставленную вручную не трогаем. */
function EngineRow() {
  const [build, setBuild] = useState<number | null>(null);
  const [found, setFound] = useState<EngineInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const load = () => api.getEngine().then((e) => setBuild(e.build), () => {});
  const { jobs, watch } = useDownloads(undefined, () => {
    setFound(null);
    void load();
  });
  useEffect(() => {
    void load();
    // Обновление могло начаться до того, как открыли настройки
    void watch();
  }, []);
  const job = jobs.server;
  const working = job?.state === 'running';
  const run = async (f: () => Promise<unknown>) => {
    setChecking(true);
    setError('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    }
    setChecking(false);
  };
  const newer = found && (!found.build || found.latest > found.build);
  const desc = working
    ? job.doneMb < job.totalMb
      ? `Скачиваю: ${Math.round(job.doneMb)} из ${Math.round(job.totalMb)} МБ`
      : 'Распаковываю'
    : error || (job?.state === 'error' && job.error) || (newer ? `Вышла сборка ${found.latest}, ${found.sizeMb} МБ. Модель перезапустится.` : found ? 'Это последняя сборка.' : undefined);
  return (
    <Row label={build ? `llama.cpp, сборка ${build}` : 'llama.cpp'} desc={desc}>
      {working || checking ? (
        <span className="spinner" role="status" aria-label="Подождите" />
      ) : newer ? (
        <button className="btn primary" onClick={() => void run(async () => (await api.updateEngine(), await watch()))}>
          Обновить
        </button>
      ) : (
        <button className="btn" onClick={() => void run(async () => setFound(await api.checkEngine()))}>
          Проверить обновление
        </button>
      )}
    </Row>
  );
}

// ---------- Окно ----------

export function SettingsModal({
  initialTab = 'profile',
  settings,
  chatCount,
  baseContextSize,
  maxContextSize,
  boost,
  hasLocal,
  onChange,
  onExport,
  onImport,
  onDeleteAll,
  hasMemory,
  onClearMemory,
  onRunSetup,
  onNight,
  onOpenVoiceModels,
  onOpenSpending,
  onCommand,
  onClose,
}: {
  initialTab?: SettingsTab;
  settings: Settings;
  chatCount: number;
  /** Обычный размер памяти из config.json — от него считаются ×2 и ×4. */
  baseContextSize: number;
  /** Предел памяти модели: размеры больше — серые. */
  maxContextSize?: number;
  /** Работает ли ускорение с загруженной моделью. */
  boost?: { on: boolean; why?: string };
  /** Модель на компьютере настроена; нет — раздел «Локальная модель» не нужен. */
  hasLocal: boolean;
  onChange: (s: Settings) => void;
  /** Скачать все чаты одним файлом. */
  onExport: () => void;
  /** Вернуть чаты из скачанного файла. */
  onImport: (file: File) => void;
  onDeleteAll: () => void;
  /** Модели что-то помнят о пользователе (что именно, не показываем). */
  hasMemory: boolean;
  onClearMemory: () => void;
  /** «Пройти настройку заново»: модель, llama-server, память. */
  onRunSetup: () => void;
  onNight: () => void;
  /** Страница «Модели», раздел «Для голоса». */
  onOpenVoiceModels: () => void;
  /** Страница «Расходы» режима «API»; нет — ни один сервис не подключён. */
  onOpenSpending?: () => void;
  /** Окно своей команды: новой (name пустое) или этой. */
  onCommand: (c: OwnCommand) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  // Имя выбранной модели для голоса (в настройках хранится только id)
  const [voiceName, setVoiceName] = useState<string | null>(null);
  useEffect(() => {
    const id = settings.voice.model;
    if (!id) return;
    api.getVoiceModels().then((l) => setVoiceName(l.find((v) => v.id === id)?.name ?? null), () => {});
  }, [settings.voice.model]);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [nothing, setNothing] = useState(false);
  const s = settings;
  const set = <K extends keyof Settings>(key: K, patch: Partial<Settings[K]>) =>
    onChange({ ...s, [key]: { ...(s[key] as object), ...patch } });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.modal') && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setConfirmWipe(false);
    setConfirmForget(false);
  }, [tab]);
  // Поиск ничего не нашёл — так и пишем
  // Другая вкладка открывается с начала, а не с места прошлой
  useLayoutEffect(() => void bodyRef.current?.scrollTo(0, 0), [tab]);
  useLayoutEffect(() => setNothing(!!query && !bodyRef.current?.querySelector('.set-row, .theme, .set-facts > div')), [query]);

  const shown = (t: Tab) => (t !== 'model' || hasLocal) && (query ? true : tab === t);

  // Меню у режимов разное, поэтому настраивается по отдельности; сначала показан открытый режим
  const [navSpace, setNavSpace] = useState(s.ui.space);
  const nav = s.ui.nav[navSpace];
  const setNav = (next: NavLayout) => set('ui', { nav: { ...s.ui.nav, [navSpace]: next } });
  const navChanged = nav.hidden.length > 0 || navInOrder(nav.order, navSpace).some((n, i) => n !== navInOrder([], navSpace)[i]);
  const modelChanged =
    s.chat.temperature !== DEFAULT_SETTINGS.chat.temperature || s.chat.maxTokens !== DEFAULT_SETTINGS.chat.maxTokens;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="settings-modal" role="dialog" aria-label="Настройки">
        <div className="set-head">
          <h2>Настройки</h2>
          <button className="icon-btn small" onClick={onClose} aria-label="Закрыть">
            <I.Close size={16} />
          </button>
        </div>
        <nav className="set-nav">
          <label className="set-search">
            <I.Search size={16} />
            <input
              value={search}
              placeholder="Поиск"
              aria-label="Поиск по настройкам"
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && search) {
                  e.stopPropagation();
                  e.nativeEvent.stopImmediatePropagation();
                  setSearch('');
                }
              }}
            />
          </label>
          {TABS.filter((t) => t.id !== 'model' || hasLocal).map((t) => (
            <button
              key={t.id}
              ref={tab === t.id ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}
              className={'set-nav-item' + (tab === t.id && !query ? ' active' : '') + (t.first ? ' first' : '')}
              onClick={() => {
                setTab(t.id);
                setSearch('');
              }}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>

        <SearchQuery.Provider value={query}>
        <div className={'set-body' + (query ? ' searching' : '')} ref={bodyRef}>
          {nothing && <div className="set-nothing">Ничего не нашлось</div>}

          {shown('profile') && (
            <>
              <Section title="О вас">
                <Row
                  label="Как Synapane к вам обращаться?"
                >
                  <input
                    className="text-input"
                    aria-label="Как Synapane к вам обращаться?"
                    placeholder="Ваше имя"
                    value={s.profile.name}
                    maxLength={40}
                    onChange={(e) => set('profile', { name: e.target.value })}
                  />
                </Row>
                <Row label="Приветствовать вас по имени">
                  <Toggle checked={s.profile.greet} onChange={(v) => set('profile', { greet: v })} />
                </Row>
                <Row
                  label="Пожелания к ответам"
                  desc="Действуют во всех чатах."
                  stacked
                >
                  <textarea
                    className="text-input text-area"
                    rows={6}
                    placeholder="Например: отвечай кратко, код комментируй на русском."
                    value={s.profile.instructions}
                    onChange={(e) => set('profile', { instructions: e.target.value })}
                  />
                </Row>
              </Section>
              <Section title="Память">
                <Row label="Память о вас" desc="Модель помнит важное и учитывает в новых чатах.">
                  {confirmForget ? (
                    <div className="set-confirm">
                      <button className="btn" onClick={() => setConfirmForget(false)}>
                        Отмена
                      </button>
                      <button
                        className="btn danger"
                        onClick={() => {
                          onClearMemory();
                          setConfirmForget(false);
                        }}
                      >
                        Очистить
                      </button>
                    </div>
                  ) : (
                    <button className="btn danger-outline" onClick={() => setConfirmForget(true)} disabled={!hasMemory}>
                      <I.Delete size={14} /> Очистить
                    </button>
                  )}
                </Row>
              </Section>
            </>
          )}

          {tab === 'stats' && !query && <StatsTab />}
          {shown('stats') && onOpenSpending && (
            <Section title="Модели по API">
              <Row label="Расходы" desc="Сколько потрачено на модели по API.">
                <button className="btn" onClick={onOpenSpending}>
                  Открыть
                </button>
              </Row>
            </Section>
          )}

          {shown('general') && (
            <>
              <Section title="Программа">
                <Row
                  label="Отправка сообщения"
                  desc="Другое сочетание переносит строку."
                >
                  <Segmented
                    value={s.ui.sendKey}
                    options={[
                      { value: 'enter', label: 'Enter' },
                      { value: 'ctrl-enter', label: 'Ctrl+Enter' },
                    ]}
                    onChange={(v) => set('ui', { sendKey: v })}
                  />
                </Row>
                <Row
                  label="Уведомления Windows"
                  desc={
                    notifyBlocked()
                      ? 'Запрещены в настройках браузера.'
                      : 'Когда окно Synapane не на виду.'
                  }
                >
                  <Toggle
                    checked={s.ui.notify && !notifyBlocked()}
                    onChange={(v) => {
                      setNotify(v);
                      askNotify();
                      set('ui', { notify: v });
                    }}
                  />
                </Row>
                <Row
                  label="Как открывать Synapane"
                  desc="Со следующего запуска."
                >
                  <Segmented
                    value={s.ui.openIn}
                    options={[
                      { value: 'app', label: 'Приложение' },
                      { value: 'browser', label: 'В браузере' },
                    ]}
                    onChange={(v) => set('ui', { openIn: v })}
                  />
                </Row>
                <Row
                  label="Не давать компьютеру уснуть"
                  desc="Пока модель отвечает или рисует."
                >
                  <Toggle checked={s.ui.keepAwake} onChange={(v) => set('ui', { keepAwake: v })} />
                </Row>
              </Section>
              <Section title="Голосовой ввод">
                <Row
                  label="Модель распознавания"
                  desc={
                    s.voice.model
                      ? `${voiceName ?? s.voice.model}, работает на CPU.`
                      : 'Не скачана.'
                  }
                >
                  <button className="btn" onClick={onOpenVoiceModels}>
                    {s.voice.model ? 'Сменить модель' : 'Выбрать модель'}
                  </button>
                </Row>
                <Row label="Приглушать звук во время диктовки">
                  <Toggle checked={s.voice.hush} onChange={(v) => set('voice', { hush: v })} />
                </Row>
              </Section>
              <Section title="Чаты">
                <Row label="Скачать все чаты" desc={`Одним файлом, чатов: ${chatCount}.`}>
                  <button className="btn" onClick={onExport} disabled={chatCount === 0}>
                    <I.Download size={14} /> Скачать
                  </button>
                </Row>
                <Row label="Вернуть чаты из файла" desc="Добавятся к тем, что уже есть.">
                  <label className="btn">
                    <I.Upload size={14} /> Выбрать файл
                    <input
                      type="file"
                      accept=".json,application/json"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) onImport(f);
                      }}
                    />
                  </label>
                </Row>
                <Row label="Удалить все чаты" desc="В обоих режимах. Восстановить не получится.">
                  {confirmWipe ? (
                    <div className="set-confirm">
                      <button className="btn" onClick={() => setConfirmWipe(false)}>
                        Отмена
                      </button>
                      <button
                        className="btn danger"
                        onClick={() => {
                          onDeleteAll();
                          setConfirmWipe(false);
                        }}
                      >
                        Удалить {chatCount}
                      </button>
                    </div>
                  ) : (
                    <button className="btn danger-outline" onClick={() => setConfirmWipe(true)} disabled={chatCount === 0}>
                      <I.Delete size={14} /> Удалить
                    </button>
                  )}
                </Row>
              </Section>
            </>
          )}

          {shown('look') && (
            <>
              <Section title="Тема">
                <div className="themes" role="radiogroup" aria-label="Тема">
                  {THEMES.filter((t) => !query || `тема ${t.name}`.toLowerCase().includes(query)).map((t) => (
                    <button key={t.id} className="theme" role="radio" aria-checked={s.ui.theme === t.id} onClick={() => set('ui', { theme: t.id })}>
                      <span className="theme-view" data-theme={t.id}>
                        <i />
                        <span>
                          <i />
                          <i />
                          <i />
                        </span>
                      </span>
                      <span className="theme-name">
                        {t.name}
                        {s.ui.theme === t.id && <I.Check size={12} />}
                      </span>
                    </button>
                  ))}
                </div>
              </Section>
              <FontPick title="Шрифт интерфейса" value={s.ui.uiFont} onChange={(v) => set('ui', { uiFont: v })} />
              <FontPick title="Шрифт ответов" value={s.ui.chatFont} onChange={(v) => set('ui', { chatFont: v })} />
              <Section title="Чат">
                <Row label="Размер текста">
                  <Segmented
                    value={s.ui.textSize}
                    options={[
                      { value: 'sm', label: 'Мелкий' },
                      { value: 'md', label: 'Обычный' },
                      { value: 'lg', label: 'Крупный' },
                    ]}
                    onChange={(v) => set('ui', { textSize: v })}
                  />
                </Row>
                <Row label="Ширина чата">
                  <Segmented
                    value={s.ui.chatWidth}
                    options={[
                      { value: 'normal', label: 'Обычная' },
                      { value: 'wide', label: 'Широкая' },
                    ]}
                    onChange={(v) => set('ui', { chatWidth: v })}
                  />
                </Row>
              </Section>
              <div className={`set-preview size-${s.ui.textSize}`}>
                <div className="set-preview-label">Так будет выглядеть ответ</div>
                <p>
                  MoE-модель состоит из множества экспертов, но на каждый токен использует лишь часть из них. Поэтому она
                  быстрее плотной модели того же размера.
                </p>
              </div>
              {(!query || 'левое меню порядок пунктов скрыть'.includes(query)) && (
                <Section
                  title="Левое меню"
                  action={
                    <div className="nav-edit-head">
                      <ResetButton shown={navChanged} onClick={() => setNav({ order: [], hidden: [] })} />
                      <Segmented
                        value={navSpace}
                        options={[
                          { value: 'local', label: 'Локально' },
                          { value: 'api', label: 'API' },
                        ]}
                        onChange={setNavSpace}
                      />
                    </div>
                  }
                >
                  <div className="set-row" id="nav-edit">
                    <NavEditor space={navSpace} layout={nav} onChange={setNav} />
                  </div>
                </Section>
              )}
            </>
          )}

          {shown('answers') && (
            <>
              <Section
                title="Ответы"
                action={
                  <ResetButton
                    shown={modelChanged}
                    onClick={() =>
                      set('chat', { temperature: DEFAULT_SETTINGS.chat.temperature, maxTokens: DEFAULT_SETTINGS.chat.maxTokens })
                    }
                  />
                }
              >
                <Row
                  label="Размышления"
                  desc="Время на раздумья."
                >
                  <Segmented
                    value={s.chat.reasoning}
                    options={REASONING_LEVELS.map((l) => ({ value: l.id, label: l.label }))}
                    onChange={(v) => set('chat', { reasoning: v })}
                  />
                </Row>
                <Row
                  label="Креативность"
                  desc="Температура модели."
                  stacked
                >
                  <div className="slider-row">
                    <span>Точнее</span>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={s.chat.temperature}
                      onChange={(e) => set('chat', { temperature: Number(e.target.value) })}
                      style={{ ['--fill' as string]: `${(s.chat.temperature / 1.5) * 100}%` }}
                    />
                    <span>Свободнее</span>
                    <span className="slider-value">{s.chat.temperature.toFixed(2).replace('.', ',')}</span>
                  </div>
                </Row>
                <Row label="Длина ответа" desc="Предел в токенах.">
                  <Segmented
                    value={s.chat.maxTokens}
                    options={[
                      { value: 0, label: 'Без предела' },
                      { value: 4096, label: '4096' },
                      { value: 2048, label: '2048' },
                      { value: 1024, label: '1024' },
                    ]}
                    onChange={(v) => set('chat', { maxTokens: v })}
                  />
                </Row>
                <Row
                  label="Автосжатие разговора"
                  desc="Начало длинного чата заменяется пересказом."
                >
                  <Toggle checked={s.chat.autoCompact} onChange={(v) => set('chat', { autoCompact: v })} />
                </Row>
              </Section>
              <Section title="Рабочая папка">
                <Row
                  label="Разрешения"
                  desc={MODE_DESC[s.agent.mode]}
                >
                  <Segmented
                    value={s.agent.mode}
                    options={(['ask', 'auto', 'full'] as const).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
                    onChange={(v) => set('agent', { mode: v })}
                  />
                </Row>
              </Section>
            </>
          )}

          {shown('model') && (
            <>
              <Section title="Запуск модели">
                <Row label="Модель и llama-server" desc="Модель, движок и размер контекста.">
                  <button className="btn" onClick={onRunSetup}>
                    Пройти настройку заново
                  </button>
                </Row>
                <EngineRow />
                <Row
                  label="Контекст, тыс. токенов"
                  desc="Чем больше, тем больше нужно видеопамяти."
                >
                  <Segmented
                    value={s.model.contextScale}
                    options={CONTEXT_SCALES.map((n) => ({
                      value: n,
                      label: String(Math.round((baseContextSize * n) / 1024)),
                      disabled: !!maxContextSize && n > 1 && baseContextSize * n > maxContextSize,
                    }))}
                    onChange={(v) => set('model', { contextScale: v })}
                  />
                </Row>
                <Row
                  label="Ускорение MoE Cache"
                  info="Для MoE-моделей, которые не помещаются в видеопамять целиком. Самые нужные части остаются на видеокарте, поэтому ответы приходят быстрее. После переключения модель перезапустится."
                  desc={
                    s.model.boost && boost?.why
                      ? `Сейчас не работает. ${boost.why}`
                      : 'Быстрее ответы больших моделей.'
                  }
                >
                  <Toggle checked={s.model.boost} onChange={(v) => set('model', { boost: v })} />
                </Row>
              </Section>
              <Section title="Видеокарта">
                <Row
                  label="Сон модели"
                  desc="Освобождает видеокарту, пока вы не пишете."
                >
                  <Segmented
                    value={s.model.sleepMinutes}
                    options={[
                      { value: 15, label: '15 мин' },
                      { value: 30, label: '30 мин' },
                      { value: 60, label: '1 час' },
                      { value: 0, label: 'Никогда' },
                    ]}
                    onChange={(v) => set('model', { sleepMinutes: v })}
                  />
                </Row>
              </Section>
              <Section title="Долгая работа">
                <Row label="Ночной режим" desc="Модель работает, пока вы спите." info="Компьютер не уснёт, пока модель работает. Программы, которые вы отметите, закроются и освободят память. Когда всё готово, компьютер может уснуть или выключиться.">
                  <button className="btn" onClick={onNight}>
                    Открыть
                  </button>
                </Row>
              </Section>
            </>
          )}

          {shown('commands') && (
            <Section
              title="Свои команды"
              action={
                <button className="btn small" onClick={() => onCommand({ name: '', text: '' })}>
                  <I.Plus size={14} /> Создать
                </button>
              }
            >
              {s.commands
                .filter((c) => !query || `свои команды /${c.name} ${c.text}`.toLowerCase().includes(query))
                .map((c) => (
                  <div key={c.name} className="set-row command-row">
                    <button className="command-open" onClick={() => onCommand(c)}>
                      <span className="slash-name">/{c.name}</span>
                      <span className="slash-desc">{c.text}</span>
                    </button>
                    <button
                      className="icon-btn small"
                      aria-label="Удалить команду" data-tip=""
                      onClick={() => onChange({ ...s, commands: s.commands.filter((x) => x.name !== c.name) })}
                    >
                      <I.Delete size={16} />
                    </button>
                  </div>
                ))}
            </Section>
          )}

          {shown('about') && (
            <>
              <Section title="Synapane">
                <UpdateRow />
              </Section>
              <Section title="Горячие клавиши">
                <div className="set-facts">
                  {HOTKEYS.filter(([k, d]) => !query || `горячие клавиши ${k} ${d}`.toLowerCase().includes(query)).map(([k, d]) => (
                    <div key={k}>
                      <span>{d}</span>
                      <kbd>{k}</kbd>
                    </div>
                  ))}
                </div>
              </Section>
            </>
          )}
        </div>
        </SearchQuery.Provider>
      </div>
    </div>
  );
}
