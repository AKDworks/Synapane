import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { api, CONTEXT_SCALES, DEFAULT_SETTINGS, REASONING_LEVELS, type Settings } from '../api';
import { Toggle, useSlidingThumb } from './Overlays';
import { MODE_DESC, MODE_LABEL } from '../permissions';
import { askNotify, notifyBlocked, setNotify } from '../notify';
import { version } from '../../package.json';
import { checkForUpdate, installUpdate, useUpdate } from '../update';

export type SettingsTab = 'profile' | 'general' | 'look' | 'answers' | 'model' | 'voice' | 'chats' | 'keys' | 'about';
type Tab = SettingsTab;

/** Три группы: вы и вид, модель, остальное (first — перед разделом линия). */
const TABS: { id: Tab; label: string; icon: ReactNode; first?: boolean }[] = [
  { id: 'profile', label: 'Профиль', icon: <I.User size={17} /> },
  { id: 'general', label: 'Общие', icon: <I.Settings size={17} /> },
  { id: 'look', label: 'Внешний вид', icon: <I.Palette size={17} /> },
  { id: 'answers', label: 'Ответы', icon: <I.Sliders size={17} />, first: true },
  { id: 'model', label: 'Модель', icon: <I.Cpu size={17} /> },
  { id: 'voice', label: 'Голос', icon: <I.Mic size={17} /> },
  { id: 'chats', label: 'Чаты', icon: <I.Chat size={17} />, first: true },
  { id: 'keys', label: 'Горячие клавиши', icon: <I.Keyboard size={17} /> },
  { id: 'about', label: 'О программе', icon: <I.Info size={17} /> },
];

const HOTKEYS: [string, string][] = [
  ['Ctrl+Shift+O', 'Новый чат'],
  ['Ctrl+K', 'Поиск по чатам'],
  ['Ctrl+U', 'Прикрепить файлы'],
  ['Ctrl+B', 'Скрыть или показать боковую панель'],
  ['Ctrl+клик', 'Выбрать несколько чатов'],
  ['Shift+клик', 'Выбрать чаты подряд'],
  ['Delete', 'Удалить выбранные чаты'],
  ['Ctrl+V', 'Вставить картинку из буфера'],
  ['Shift+Enter', 'Новая строка в сообщении'],
  ['/', 'Слеш-команды в поле ввода'],
];

// ---------- Кирпичики ----------

/** Текст из поиска по настройкам: строки, где его нет, прячутся. */
const SearchQuery = createContext('');

const textOf = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join(' ') : '';

function Row({
  label,
  desc,
  stacked,
  children,
}: {
  label: string;
  desc?: ReactNode;
  /** Элемент управления под текстом, а не справа (для полей ввода). */
  stacked?: boolean;
  children?: ReactNode;
}) {
  const query = useContext(SearchQuery);
  if (query && !`${label} ${textOf(desc)}`.toLowerCase().includes(query)) return null;
  return (
    <div className={'set-row' + (stacked ? ' stacked' : '')}>
      <div className="set-text">
        <div className="set-label">{label}</div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      {children && <div className="set-control">{children}</div>}
    </div>
  );
}

function Segmented<T extends string | number>({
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

// ---------- Окно ----------

export function SettingsModal({
  initialTab = 'profile',
  settings,
  chatCount,
  baseContextSize,
  maxContextSize,
  boost,
  onChange,
  onExport,
  onDeleteAll,
  hasMemory,
  onClearMemory,
  onRunSetup,
  onOpenVoiceModels,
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
  onChange: (s: Settings) => void;
  /** Скачать все чаты одним файлом. */
  onExport: () => void;
  onDeleteAll: () => void;
  /** Модели что-то помнят о пользователе (что именно, не показываем). */
  hasMemory: boolean;
  onClearMemory: () => void;
  /** «Пройти настройку заново»: модель, llama-server, память. */
  onRunSetup: () => void;
  /** Страница «Модели», раздел «Для голоса». */
  onOpenVoiceModels: () => void;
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
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setConfirmWipe(false);
    setConfirmForget(false);
  }, [tab]);
  // Поиск ничего не нашёл — так и пишем
  useLayoutEffect(() => setNothing(!!query && !bodyRef.current?.querySelector('.set-row')), [query]);

  const shown = (t: Tab) => (query ? true : tab === t);

  const modelChanged =
    s.chat.temperature !== DEFAULT_SETTINGS.chat.temperature || s.chat.maxTokens !== DEFAULT_SETTINGS.chat.maxTokens;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="settings-modal" role="dialog" aria-label="Настройки">
        <div className="set-head">
          <h2>Настройки</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <I.Close size={18} />
          </button>
        </div>
        <nav className="set-nav">
          <label className="set-search">
            <I.Search size={15} />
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
          {TABS.map((t) => (
            <button
              key={t.id}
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
                <Row label="Как к вам обращаться" desc="Имя появится в приветствии на главной." stacked>
                  <input
                    className="text-input"
                    placeholder="Например: Кирилл"
                    value={s.profile.name}
                    maxLength={40}
                    onChange={(e) => set('profile', { name: e.target.value })}
                  />
                </Row>
                <Row
                  label="Пожелания к ответам"
                  desc="Модель учитывает их в каждом чате. Расскажите о себе и о том, как вам удобнее получать ответы."
                  stacked
                >
                  <textarea
                    className="text-input text-area"
                    rows={4}
                    placeholder="Например: я не программист, объясняй простыми словами и коротко."
                    value={s.profile.instructions}
                    onChange={(e) => set('profile', { instructions: e.target.value })}
                  />
                </Row>
              </Section>
              <Section title="Память">
                <Row label="Память о вас" desc="Модели сами запоминают важное из разговоров. Память общая для всех чатов.">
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

          {shown('general') && (
            <>
              <Section title="Поле ввода">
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
              </Section>
              <Section title="Уведомления">
                <Row
                  label="Уведомления Windows"
                  desc={
                    s.ui.notify && notifyBlocked()
                      ? 'Браузер их запретил. Разрешите уведомления для Synapane в его настройках.'
                      : 'Ответ или картинка готовы либо агент ждёт разрешения, а окно свёрнуто.'
                  }
                >
                  <Toggle
                    checked={s.ui.notify}
                    onChange={(v) => {
                      setNotify(v);
                      askNotify();
                      set('ui', { notify: v });
                    }}
                  />
                </Row>
              </Section>
              <Section title="Запуск">
                <Row
                  label="Как открывать Synapane"
                  desc="Отдельным окном или вкладкой браузера. Сработает при следующем запуске."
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
              </Section>
            </>
          )}

          {shown('look') && (
            <>
              <Section title="Оформление">
                <Row label="Тема">
                  <Segmented
                    value={s.ui.theme}
                    options={[
                      { value: 'dark', label: 'Synapane' },
                      { value: 'black', label: 'Dark' },
                      { value: 'light', label: 'White' },
                    ]}
                    onChange={(v) => set('ui', { theme: v })}
                  />
                </Row>
                <Row label="Шрифт ответов" desc="Каким шрифтом показаны ответы модели.">
                  <Segmented
                    value={s.ui.chatFont}
                    options={[
                      { value: 'serif', label: 'С засечками' },
                      { value: 'sans', label: 'Без засечек' },
                    ]}
                    onChange={(v) => set('ui', { chatFont: v })}
                  />
                </Row>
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
                <Row label="Ширина чата" desc="Широкая удобнее для кода и таблиц.">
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
              <div className={`set-preview font-${s.ui.chatFont} size-${s.ui.textSize}`}>
                <div className="set-preview-label">Так будет выглядеть ответ</div>
                <p>
                  Локальная модель работает прямо на вашем компьютере: без интернета, без подписки, и переписка никуда не
                  уходит.
                </p>
              </div>
            </>
          )}

          {shown('answers') && (
            <>
              <Section
                title="Ответы"
                action={
                  // Место под кнопку есть всегда — появление не сдвигает страницу
                  <button
                    className={'set-reset' + (modelChanged ? '' : ' hidden')}
                    tabIndex={modelChanged ? 0 : -1}
                    onClick={() =>
                      set('chat', { temperature: DEFAULT_SETTINGS.chat.temperature, maxTokens: DEFAULT_SETTINGS.chat.maxTokens })
                    }
                  >
                    <I.Retry size={13} /> Вернуть как было
                  </button>
                }
              >
                <Row
                  label="Размышления"
                  desc="Сколько модель думает перед ответом."
                >
                  <Segmented
                    value={s.chat.reasoning}
                    options={REASONING_LEVELS.map((l) => ({ value: l.id, label: l.label }))}
                    onChange={(v) => set('chat', { reasoning: v })}
                  />
                </Row>
                <Row
                  label="Креативность"
                  desc="Чем ниже, тем ответы точнее и предсказуемее. Чем выше, тем разнообразнее, но и ошибок больше."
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
                    <span className="slider-value">{s.chat.temperature.toFixed(2)}</span>
                  </div>
                </Row>
                <Row label="Длина ответа" desc="Длинный ответ остановится на этом пределе.">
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
                  label="Сжимать разговор само"
                  desc="Когда память почти заполнена, модель кратко перескажет начало разговора и продолжит с этим пересказом. Сжать вручную можно в кружке памяти под полем ввода или командой /compact."
                >
                  <Toggle checked={s.chat.autoCompact} onChange={(v) => set('chat', { autoCompact: v })} />
                </Row>
              </Section>
              <Section title="Рабочая папка">
                <Row label="Разрешения" desc={MODE_DESC[s.agent.mode]}>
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
                <Row label="Модель и llama-server" desc="Сменить модель, программу запуска или размер памяти.">
                  <button className="btn" onClick={onRunSetup}>
                    Пройти настройку заново
                  </button>
                </Row>
                <Row
                  label="Память модели, тыс. токенов"
                  desc="Чем больше контекст, тем длиннее разговор и тем больше нужно видеопамяти. После смены модель перезапустится, а если не поместится, вернётся обычный размер."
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
                  desc={
                    s.model.boost && boost?.why
                      ? `Сейчас не работает. ${boost.why}`
                      : 'Для моделей с A в названии, которые не помещаются в видеопамять. После смены модель перезапустится.'
                  }
                >
                  <Toggle checked={s.model.boost} onChange={(v) => set('model', { boost: v })} />
                </Row>
              </Section>
              <Section title="Видеокарта">
                <Row
                  label="Сон модели"
                  desc="Если долго ничего не писать, модель освободит видеокарту. С новым сообщением она загрузится снова."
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
                <Row
                  label="Выгрузка модели"
                  desc="Когда окно Synapane закрыто, модель выгружается из видеокарты через несколько секунд."
                />
              </Section>
            </>
          )}

          {shown('voice') && (
            <Section title="Голосовой ввод">
              <Row
                label="Модель распознавания"
                desc={
                  s.voice.model
                    ? `${voiceName ?? s.voice.model}. Работает на процессоре и не занимает видеопамять.`
                    : 'Пока не скачана. Микрофон в поле ввода предложит скачать GigaAM v4.'
                }
              >
                <button className="btn" onClick={onOpenVoiceModels}>
                  {s.voice.model ? 'Сменить модель' : 'Выбрать модель'}
                </button>
              </Row>
              <Row label="Приглушать звук во время диктовки" desc="Пока вы говорите, музыка, видео и остальные звуки компьютера играют тише.">
                <Toggle checked={s.voice.hush} onChange={(v) => set('voice', { hush: v })} />
              </Row>
            </Section>
          )}

          {shown('chats') && (
            <>
              <Section title="Чаты">
                <Row label="Скачать все чаты" desc={`Один файл со всей перепиской (${chatCount} шт.).`}>
                  <button className="btn" onClick={onExport} disabled={chatCount === 0}>
                    <I.Download size={14} /> Скачать
                  </button>
                </Row>
                <Row label="Удалить все чаты" desc="Проекты, их инструкции и файлы останутся. Восстановить чаты будет нельзя.">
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

          {shown('keys') && (
            <>
              <Section title="Горячие клавиши">
                <div className="set-facts">
                  {HOTKEYS.map(([k, d]) => (
                    <div key={k}>
                      <span>{d}</span>
                      <kbd>{k}</kbd>
                    </div>
                  ))}
                </div>
              </Section>
            </>
          )}

          {shown('about') && (
            <>
              <Section title="Synapane">
                <UpdateRow />
                <Row label="Движок">
                  <span className="set-value">llama.cpp</span>
                </Row>
              </Section>
            </>
          )}
        </div>
        </SearchQuery.Provider>
      </div>
    </div>
  );
}
