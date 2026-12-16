import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as I from '../icons';
import { api, CONTEXT_SCALES, DEFAULT_SETTINGS, REASONING_LEVELS, type Settings } from '../api';
import { Toggle, useSlidingThumb } from './Overlays';
import { MODE_DESC, MODE_LABEL } from '../permissions';
import { version } from '../../package.json';

export type SettingsTab = 'general' | 'look' | 'model' | 'voice' | 'data' | 'about';
type Tab = SettingsTab;

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'general', label: 'Общие', icon: <I.User size={17} /> },
  { id: 'look', label: 'Внешний вид', icon: <I.Palette size={17} /> },
  { id: 'model', label: 'Модель', icon: <I.Cpu size={17} /> },
  { id: 'voice', label: 'Голос', icon: <I.Mic size={17} /> },
  { id: 'data', label: 'Данные', icon: <I.Database size={17} /> },
  { id: 'about', label: 'О программе', icon: <I.Info size={17} /> },
];

const HOTKEYS: [string, string][] = [
  ['Ctrl+Shift+O', 'Новый чат'],
  ['Ctrl+K', 'Поиск по чатам'],
  ['Ctrl+U', 'Прикрепить файлы'],
  ['Ctrl+B', 'Скрыть или показать боковую панель'],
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
  soon,
  stacked,
  children,
}: {
  label: string;
  desc?: ReactNode;
  /** Настройка появится позже: показываем, но не даём менять. */
  soon?: boolean;
  /** Элемент управления под текстом, а не справа (для полей ввода). */
  stacked?: boolean;
  children?: ReactNode;
}) {
  const query = useContext(SearchQuery);
  if (query && !`${label} ${textOf(desc)}`.toLowerCase().includes(query)) return null;
  return (
    <div className={'set-row' + (soon ? ' soon' : '') + (stacked ? ' stacked' : '')}>
      <div className="set-text">
        <div className="set-label">
          {label}
          {soon && <span className="set-soon">Скоро</span>}
        </div>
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

// ---------- Окно ----------

export function SettingsModal({
  initialTab = 'general',
  settings,
  chatCount,
  contextSize,
  baseContextSize,
  maxContextSize,
  onChange,
  onExport,
  onDeleteAll,
  onRunSetup,
  onOpenVoiceModels,
  onClose,
}: {
  initialTab?: SettingsTab;
  settings: Settings;
  chatCount: number;
  contextSize: number;
  /** Обычный размер памяти из config.json — от него считаются ×2 и ×4. */
  baseContextSize: number;
  /** Предел памяти модели: размеры больше — серые. */
  maxContextSize?: number;
  onChange: (s: Settings) => void;
  /** Скачать все чаты одним файлом. */
  onExport: () => void;
  onDeleteAll: () => void;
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

  useEffect(() => setConfirmWipe(false), [tab]);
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
              className={'set-nav-item' + (tab === t.id && !query ? ' active' : '')}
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

          {shown('general') && (
            <>
              <Section title="Профиль">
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
                <Row label="Тема" desc="Пока доступна только тёмная.">
                  <Segmented
                    value={s.ui.theme}
                    options={[
                      { value: 'dark', label: 'Тёмная' },
                      { value: 'light', label: 'Светлая', disabled: true },
                      { value: 'system', label: 'Как в системе', disabled: true },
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

          {shown('model') && (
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
              </Section>
              <Section title="Рабочая папка">
                <Row label="Разрешения" desc={MODE_DESC[s.agent.mode]} stacked>
                  <Segmented
                    value={s.agent.mode}
                    options={(['ask', 'auto', 'full'] as const).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
                    onChange={(v) => set('agent', { mode: v })}
                  />
                </Row>
              </Section>
              <Section title="Запуск модели">
                <Row label="Модель и llama-server" desc="Сменить модель, программу запуска или размер памяти.">
                  <button className="btn" onClick={onRunSetup}>
                    Пройти настройку заново
                  </button>
                </Row>
                <Row
                  label="Память модели (контекст)"
                  desc={`Сейчас ${contextSize.toLocaleString('ru-RU')} токенов. Чем больше память, тем длиннее разговор без сжатия и тем больше нужно видеопамяти. Размеры сверх предела модели недоступны. После смены модель перезапустится, а если не поместится в видеокарту, Synapane вернёт обычный размер.`}
                  stacked
                >
                  <Segmented
                    value={s.model.contextScale}
                    options={CONTEXT_SCALES.map((n) => ({
                      value: n,
                      label: `${Math.round((baseContextSize * n) / 1024)} тыс.`,
                      disabled: !!maxContextSize && n > 1 && baseContextSize * n > maxContextSize,
                    }))}
                    onChange={(v) => set('model', { contextScale: v })}
                  />
                </Row>
                <Row
                  label="Сжимать разговор само"
                  desc="Когда память почти заполнена, модель кратко перескажет начало разговора и продолжит с этим пересказом. Сжать вручную можно в кружке памяти под полем ввода или командой /compact."
                >
                  <Toggle checked={s.chat.autoCompact} onChange={(v) => set('chat', { autoCompact: v })} />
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
            </Section>
          )}

          {shown('data') && (
            <>
              <Section title="Хранение">
                <Row
                  label="Где лежат чаты"
                  desc="Только на этом компьютере, в папке data рядом с программой. В интернет ничего не уходит."
                  soon
                />
              </Section>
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

          {shown('about') && (
            <>
              <Section title="Synapane">
                <div className="set-facts">
                  <div>
                    <span>Версия</span>
                    <span>{version}</span>
                  </div>
                  <div>
                    <span>Движок</span>
                    <span>llama.cpp</span>
                  </div>
                </div>
              </Section>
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
        </div>
        </SearchQuery.Provider>
      </div>
    </div>
  );
}
