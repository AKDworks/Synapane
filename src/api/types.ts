/*
 * Форматы данных Synapane.
 * И заглушка (mock.ts), и будущий настоящий сервер работают ровно с этими типами.
 */
import type { TextDiff } from '../diff.ts';

// ---------- Формат OpenAI /v1/chat/completions (как у llama-server) ----------

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

/** Вызов инструмента моделью (формат OpenAI): arguments — строка JSON. */
export interface ApiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ApiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ContentPart[];
  /** Ответ модели с вызовами инструментов (режим рабочей папки). */
  tool_calls?: ApiToolCall[];
  /** Результат инструмента: к какому вызову относится. */
  tool_call_id?: string;
}

/** Описание инструмента для модели (формат OpenAI tools). */
export interface ApiTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatCompletionRequest {
  messages: ApiMessage[];
  stream: true;
  /** Инструменты рабочей папки — только когда к чату привязана папка. */
  tools?: ApiTool[];
  /** Можно вызвать несколько инструментов за один ответ. */
  parallel_tool_calls?: boolean;
  /** Параметры шаблона Qwen (llama-server с --jinja): enable_thinking=false выключает размышления. */
  chat_template_kwargs?: { enable_thinking?: boolean };
  temperature?: number;
  /** Предел размышлений в токенах (llama-server): когда кончится — модель переходит к ответу. */
  thinking_budget_tokens?: number;
  reasoning_budget_tokens?: number;
  /** Что вставить в конец размышлений, когда предел исчерпан. */
  reasoning_budget_message?: string;
  /** Не больше стольких токенов в ответе. */
  max_tokens?: number;
}

/** Один кусочек стрима (строка `data: {...}` в SSE). */
export interface ChatCompletionChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: {
    index: number;
    delta: {
      role?: 'assistant';
      content?: string | null;
      reasoning_content?: string | null;
      /** Вызовы инструментов приходят кусочками: имя и аргументы дописываются по index. */
      tool_calls?: { index: number; id?: string; type?: 'function'; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason: 'stop' | 'length' | 'tool_calls' | null;
  }[];
  /** llama-server присылает в последнем кусочке. */
  timings?: {
    prompt_n: number;
    /** Сколько токенов запроса взято из кэша (их нет в prompt_n). */
    cache_n?: number;
    prompt_ms: number;
    prompt_per_second: number;
    predicted_n: number;
    predicted_ms: number;
    predicted_per_second: number;
  };
  /** Модель по API: сколько стоил ответ, в долларах (если сервис сообщил). */
  cost?: number;
  /** Модель по API: ошибка посреди ответа. */
  error?: { message: string };
}

// ---------- Сохранённые чаты (формат файлов на диске) ----------

/** Где отвечает модель чата: на этом компьютере или у сервиса по API. */
export type Space = 'local' | 'api';
/** Какими режимами пользуется человек. both — в боковой панели есть переключатель. */
export type Use = Space | 'both';
/** Режим чата. Записан только у чатов по API: все остальные — на компьютере. */
export const spaceOf = (c: { space?: Space } | null | undefined): Space => c?.space ?? 'local';
/** Проект виден в этом режиме? Папка одна, а чаты у режимов разные. */
export const inSpace = (p: { spaces?: Space[] }, s: Space) => (p.spaces ?? ['local']).includes(s);

export interface MessageStats {
  /** Какая модель отвечала. */
  model?: string;
  tokens: number;
  tokensPerSecond: number;
  /** Точный размер запроса в токенах (сообщила модель) — по нему уточняется окно «Контекст». */
  promptTokens?: number;
  /** Сколько модель работала над ответом целиком: размышления, текст, шаги агента. */
  durationMs?: number;
  /** Модель по API: сколько стоил ответ, в долларах. */
  cost?: number;
}

/** Прикреплённый текстовый файл (содержимое уходит в модель как текст). */
export interface AttachedFile {
  /** Имя файла или путь внутри папки. */
  name: string;
  size: number;
  text: string;
  /** Если файл пришёл из папки — имя этой папки. */
  folder?: string;
  /** Сам документ (PDF, Word, Excel, PowerPoint) на диске: «хеш.pdf». Нет — есть только текст. */
  doc?: string;
}

export interface StoredMessage {
  id: string;
  /** Чат рисования: стиль, выбранный к этому описанию (id из imageStyles). */
  imageStyle?: string;
  /** Изменения файлов этого ответа агента откачены кнопкой «Откатить». */
  undone?: boolean;
  role: 'user' | 'assistant';
  content: string;
  /** Картинки: ссылка на файл помощника, у только что приложенных — data:URL. */
  images?: string[];
  files?: AttachedFile[];
  reasoning?: string;
  /** Сколько миллисекунд модель «думала». */
  reasoningMs?: number;
  stats?: MessageStats;
  /** Ответ остановлен кнопкой «стоп». */
  stopped?: boolean;
  /** Работа оборвалась не по своей воле: ошибка, предел шагов; full — кончился контекст, сначала нужно сжать. */
  cut?: true | 'full';
  /** Незаконченный список задач из прошлого ответа, с ним этот ответ начался. */
  tasks?: { text: string; status: 'todo' | 'doing' | 'done' }[];
  /** Попросили продолжить: список из прошлого ответа виден сразу. */
  resumed?: boolean;
  /**
   * Режим рабочей папки: шаги до итогового ответа. В каждом шаге модель что-то сказала (или подумала)
   * и вызвала инструменты. Итоговый текст — как обычно, в content/reasoning.
   */
  steps?: AgentStep[];
  /** Вызовы, которые модель пишет прямо сейчас (только на экране, не сохраняются). */
  draftCalls?: ToolRun[];
  /** Другие варианты этого ответа («Повторить ответ»): все, кроме показанного. */
  versions?: MessageVersion[];
  /** Номер показанного варианта среди всех, с нуля. */
  versionIdx?: number;
  createdAt: number;
}

export type MessageVersion = Omit<StoredMessage, 'versions' | 'versionIdx' | 'draftCalls'>;

// ---------- Рабочая папка (режим агента) ----------

export interface AgentStep {
  content: string;
  reasoning?: string;
  reasoningMs?: number;
  calls: ToolRun[];
  /** Что пользователь написал, пока агент работал: модель получила это после этого шага. */
  note?: string;
  /** Сколько ответ уже шёл, когда это написали: дальше время считается заново. */
  noteMs?: number;
}

/** Один вызов инструмента и его судьба. */
export interface ToolRun {
  /** id вызова от модели (tool_call_id). */
  id: string;
  name: string;
  /** Аргументы как прислала модель (строка JSON) — так же уходят ей обратно в истории. */
  arguments: string;
  /**
   * queued — ждёт своей очереди; running — выполняется (или модель его ещё пишет);
   * pending — ждёт «Записать?» от пользователя; done/error — готово;
   * denied — пользователь не разрешил запись; stopped — нажали «стоп».
   */
  status: 'queued' | 'running' | 'pending' | 'done' | 'error' | 'denied' | 'stopped';
  /** Почему спросили разрешение в режиме «Авто» («удаляет файлы»); пусто — режим «Спрашивать». */
  askReason?: string;
  /** Что ушло модели в ответ (текст результата или ошибки). */
  output?: string;
  /** Для строки в чате: сколько строк в файле, новый ли он, сколько замен. */
  info?: ToolInfo;
}

export interface ToolInfo {
  lines?: number;
  created?: boolean;
  replaced?: number;
  /** Прочитана часть файла (read_file): строки from–to из lines. */
  from?: number;
  to?: number;
  /** Сколько файлов и папок показано (list_files) или ссылок найдено (web_search). */
  entries?: number;
  /** Интернет: что нашлось или какая страница открыта. */
  links?: { title: string; url: string }[];
  /** Команда: код выхода, найденный адрес (http://localhost:5173), id фоновой команды. */
  exitCode?: number;
  url?: string;
  processId?: string;
  /** Созданный документ (путь в папке folder) — для «Открыть» и «Показать в папке». */
  file?: string;
  folder?: string;
  /** Картинка (draw_image): id в галерее, какой моделью нарисована, id задания, пока рисуется. */
  image?: string;
  imageModel?: string;
  job?: string;
  step?: number;
  steps?: number;
  /** Этап рисования: освобождаю видеокарту, запускаю движок, читаю модель, рисую, сохраняю. */
  stage?: string;
}

/** Ответ помощника на выполнение инструмента. */
export interface ToolResult {
  ok: boolean;
  output: string;
  info?: ToolInfo;
}

/** Пересказ начала разговора — вместо самих сообщений, чтобы освободить память модели. */
export interface ChatCompact {
  /** id последнего пересказанного сообщения. */
  upTo: string;
  summary: string;
  /** Сколько сообщений пересказано (всего, вместе с прошлыми сжатиями). */
  count: number;
  createdAt: number;
}

export interface StoredChat {
  id: string;
  title: string;
  /** Откуда название: auto — придумала модель после первого ответа, user — переименовали сами. Нет — первые слова. */
  titleSource?: 'auto' | 'user';
  /** Чат внутри проекта: модель получает инструкции и файлы проекта. */
  projectId?: string;
  /** Рабочая папка (полный путь): модель сама читает и пишет в ней файлы. */
  folder?: string;
  /** id всех ответов агента, даже заменённых и удалённых из чата: по ним вкладка «Изменения» находит прежние файлы. */
  turns?: string[];
  /** Сжатый контекст: сообщения до upTo (включительно) модель видит только пересказом. */
  compact?: ChatCompact;
  /** Чат по API: его сообщения уходят сервису. Нет — отвечает модель на компьютере. */
  space?: 'api';
  /** Чат по API помнит свою модель (id добавленной модели). */
  model?: string;
  /** Память о пользователе в этом чате выключена. */
  memoryOff?: boolean;
  /** Чат по API видит память о пользователе: сама она в интернет не уходит. */
  memoryCloud?: boolean;
  /** Память модели (во сколько раз больше обычной), с которой работают в этом чате. */
  contextScale?: ContextScale;
  /** Закреплён вверху списка чатов. */
  pinned?: boolean;
  /** Чат рисования со страницы «Изображения»: открывается там же, модель чата не нужна. */
  kind?: 'images';
  createdAt: number;
  updatedAt: number;
  messages: StoredMessage[];
}

// ---------- Панель справа: файлы папки и изменения агента ----------

export interface FolderEntry {
  name: string;
  dir: boolean;
}
/** Файл для просмотра. Не текст — показываем картинку или предлагаем открыть папку. */
export type OpenedFile = { kind: 'text'; text: string } | { kind: 'image' | 'doc' | 'binary' | 'big' | 'gone' };
/** Что стало с файлом за чат: сравнение с тем, каким он был до первого изменения. */
export interface FileChange extends TextDiff {
  path: string;
  /** Прежний путь, если файл переименовали или перенесли. */
  from?: string;
  status: 'new' | 'edited' | 'deleted' | 'moved';
  /** Не текст или слишком большой: строки не сравниваем. */
  noText?: boolean;
}

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
  space?: 'api';
  projectId?: string;
  /** Рабочая папка чата (по ней старые чаты попадают в проект этой папки). */
  folder?: string;
  /** Новый чат проекта берёт это и память модели от последнего чата в нём. */
  memoryOff?: boolean;
  contextScale?: ContextScale;
  pinned?: boolean;
  kind?: 'images';
}

// ---------- Проекты (папка projects/ на диске) ----------

/** Проект — рабочая папка и чаты в ней, плюс общие инструкции и файлы для модели. */
export interface Project {
  id: string;
  name: string;
  description: string;
  /** Рабочая папка проекта: все его чаты работают в ней. Нет — проект просто группа чатов. */
  folder?: string;
  /** В каких режимах виден; нет — только на компьютере. */
  spaces?: Space[];
  /** Уходят в модель системным сообщением в каждом чате проекта. */
  instructions: string;
  /** Тоже уходят в модель — в начале каждого чата проекта. */
  files: AttachedFile[];
  createdAt: number;
  updatedAt: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  folder?: string;
  spaces?: Space[];
  chatCount: number;
  updatedAt: number;
}

// ---------- Настройки (файл settings.json на диске) ----------

/** Своя команда: «/имя» в поле ввода подставляет сохранённый текст. */
export interface OwnCommand {
  name: string;
  text: string;
}

/** Пункты левого меню. */
export type NavId = 'new' | 'search' | 'artifacts' | 'images' | 'models' | 'spending';
export interface NavLayout {
  order: NavId[];
  hidden: NavId[];
}

export interface Settings {
  version: 1;
  commands: OwnCommand[];
  profile: {
    /** Как обращаться к пользователю: в приветствии и в ответах моделей на компьютере. */
    name: string;
    /** Имя в приветствии на главной. */
    greet: boolean;
    /** Общие пожелания: уходят модели в каждом чате. */
    instructions: string;
  };
  voice: {
    /** Модель распознавания речи (id из voiceModels); null — голосовой ввод ещё не настроен. */
    model: string | null;
    /** Приглушать звук компьютера, пока вы говорите. */
    hush: boolean;
  };
  images: {
    /** Модель для картинок (id из imageModels); null — ещё не скачана. */
    model: string | null;
    /** Модель перевода (id из getTranslators); null — ещё не скачана. */
    translator: string | null;
  };
  ui: {
    /** Открытый режим. */
    space: Space;
    sideWidth: number;
    sidebarCollapsed: boolean;
    /** Левое меню каждого режима: свой порядок пунктов (пусто — обычный) и скрытые пункты. */
    nav: Record<Space, NavLayout>;
    theme: ThemeId;
    /** Шрифт меню, кнопок, настроек и ваших сообщений. */
    uiFont: FontId;
    /** Шрифт ответов модели. */
    chatFont: FontId;
    textSize: 'sm' | 'md' | 'lg';
    chatWidth: 'normal' | 'wide';
    /** Чем отправлять сообщение. */
    sendKey: 'enter' | 'ctrl-enter';
    /** Как открывать Synapane ярлыком: своим окном (приложение Edge) или вкладкой в браузере по умолчанию. */
    openIn: 'app' | 'browser';
    /** Не давать Windows уснуть, пока модель отвечает или рисует. */
    keepAwake: boolean;
    /** Уведомления Windows, когда окно не на виду. */
    notify: boolean;
  };
  chat: {
    /** Сколько модель размышляет перед ответом: off — сразу отвечает, max — без ограничений. */
    reasoning: ReasoningLevel;
    /** Насколько ответы «творческие»: 0 — строго, 1.5 — свободно. */
    temperature: number;
    /** Ограничение длины ответа в токенах; 0 — без ограничения. */
    maxTokens: number;
    /** Сжимать разговор само, когда память модели почти заполнена. */
    autoCompact: boolean;
    /** Интернет: модель сама ищет и читает страницы. У каждого режима свой выключатель. */
    web: boolean;
    webApi: boolean;
  };
  model: {
    /**
     * Во сколько раз увеличить память модели (контекст) против data/config.json.
     * Больше — длиннее разговоры, но медленнее и нужно больше видеопамяти.
     */
    contextScale: ContextScale;
    /** Ускорение: держать самые нужные части MoE-модели в видеопамяти. */
    boost: boolean;
    /** Через сколько минут без дела модель сама освобождает видеокарту; 0 — никогда. */
    sleepMinutes: number;
    /** Первоначальная настройка пройдена. Нет — сначала показываем её, модель не запускаем. */
    setupDone: boolean;
  };
  agent: {
    /**
     * Разрешения агента: ask — спрашивать всё; auto — сам, кроме удаления и опасных команд;
     * full — всё сам, спрашивает только то, что может навредить Windows.
     */
    mode: 'ask' | 'auto' | 'full';
  };
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  commands: [
    { name: 'перевод', text: 'Переведи на русский и сохрани стиль. Если текст уже на русском, переведи на английский.' },
    { name: 'кратко', text: 'Перескажи кратко: главные мысли списком, без вступления.' },
    { name: 'ошибки', text: 'Исправь ошибки в тексте и не меняй стиль. В конце перечисли, что исправлено.' },
  ],
  profile: { name: '', greet: true, instructions: '' },
  voice: { model: null, hush: true },
  images: { model: null, translator: null },
  ui: {
    space: 'local',
    sideWidth: 320,
    sidebarCollapsed: false,
    nav: { local: { order: [], hidden: [] }, api: { order: [], hidden: [] } },
    theme: 'dark',
    uiFont: 'inter',
    chatFont: 'serif',
    textSize: 'md',
    chatWidth: 'normal',
    sendKey: 'enter',
    openIn: 'browser',
    keepAwake: false,
    notify: true,
  },
  chat: { reasoning: 'low', temperature: 0.7, maxTokens: 0, autoCompact: true, web: false, webApi: true },
  model: { contextScale: 4, boost: true, sleepMinutes: 15, setupDone: false },
  agent: { mode: 'auto' },
};

/** Шрифты интерфейса и ответов. Segoe UI есть в Windows, остальные лежат в проекте. */
export const FONTS = [
  { id: 'segoe', name: 'Segoe UI', css: "'Segoe UI Synapane', 'Segoe UI', system-ui, sans-serif" },
  { id: 'inter', name: 'Inter', css: "'Inter Variable', sans-serif" },
  { id: 'onest', name: 'Onest', css: "'Onest Variable', sans-serif" },
  { id: 'serif', name: 'Source Serif', css: "'Source Serif 4 Variable', Georgia, serif" },
  { id: 'literata', name: 'Literata', css: "'Literata Variable', Georgia, serif" },
] as const;
export type FontId = (typeof FONTS)[number]['id'];
export const fontCss = (id: FontId) => (FONTS.find((f) => f.id === id) ?? FONTS[1]).css;

/** Во сколько раз память модели больше обычной (обычная — contextSize из config.json, 8 тыс.). */
export type ContextScale = 1 | 2 | 4 | 8 | 16 | 32;
export const CONTEXT_SCALES: ContextScale[] = [1, 2, 4, 8, 16, 32];

export type ReasoningLevel = 'off' | 'low' | 'medium' | 'max';

/** Уровни размышлений: сколько токенов модель может «подумать» перед ответом. */
export const REASONING_LEVELS: { id: ReasoningLevel; label: string; description: string; budget: number }[] = [
  { id: 'off', label: 'Быстро', description: 'Без размышлений', budget: 0 },
  { id: 'low', label: 'Коротко', description: 'До 1 тыс. токенов на размышления', budget: 1024 },
  { id: 'medium', label: 'Обычно', description: 'До 4 тыс. токенов на размышления', budget: 4096 },
  { id: 'max', label: 'Глубоко', description: 'Размышления без ограничений', budget: -1 },
];

/** Темы: цвета — в src/theme. dark — стандартная тёплая тёмная, black — почти чёрная. */
export const THEMES = [
  { id: 'dark', name: 'Synapane' },
  { id: 'black', name: 'Dark' },
  { id: 'light', name: 'White' },
  { id: 'onedark', name: 'One Dark' },
  { id: 'dracula', name: 'Dracula' },
  { id: 'nord', name: 'Nord' },
  { id: 'tokyo', name: 'Tokyo Night' },
  { id: 'catppuccin', name: 'Catppuccin' },
  { id: 'gruvbox', name: 'Gruvbox' },
  { id: 'rosepine', name: 'Rosé Pine' },
  { id: 'solarized', name: 'Solarized' },
  { id: 'dawn', name: 'Rosé Pine Dawn' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

/** Меню одного режима из файла настроек: чего нет или испорчено — обычное. */
const navLayout = (n: Partial<NavLayout> | undefined): NavLayout => ({
  order: Array.isArray(n?.order) ? n.order : [],
  hidden: Array.isArray(n?.hidden) ? n.hidden : [],
});

/** До 1.0.0 панель была 288 px. Кто её не растягивал, получает новую ширину, остальные остаются при своей. */
function sideWidth(ui?: Partial<Settings['ui']> & { sidebarWidth?: number }): number {
  const old = ui?.sidebarWidth;
  return ui?.sideWidth ?? (old && (old < 280 || old > 290) ? old : DEFAULT_SETTINGS.ui.sideWidth);
}

/** Подставляет недостающие поля из настроек по умолчанию (старый файл → новая версия). */
export function withDefaults(s: Partial<Settings> | null | undefined): Settings {
  const old = (s?.chat as { thinking?: boolean } | undefined)?.thinking;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    commands: (Array.isArray(s?.commands) ? s.commands : DEFAULT_SETTINGS.commands).filter((c) => c?.name && c.text),
    profile: { ...DEFAULT_SETTINGS.profile, ...s?.profile },
    voice: { ...DEFAULT_SETTINGS.voice, ...s?.voice },
    images: { ...DEFAULT_SETTINGS.images, ...s?.images },
    ui: {
      ...DEFAULT_SETTINGS.ui,
      ...s?.ui,
      space: s?.ui?.space === 'api' ? 'api' : 'local',
      sideWidth: sideWidth(s?.ui),
      nav: { local: navLayout(s?.ui?.nav?.local), api: navLayout(s?.ui?.nav?.api) },
      uiFont: FONTS.find((f) => f.id === s?.ui?.uiFont)?.id ?? DEFAULT_SETTINGS.ui.uiFont,
      // Раньше шрифтов было два, и «sans» значил Inter
      chatFont: (s?.ui?.chatFont as string) === 'sans' ? 'inter' : (FONTS.find((f) => f.id === s?.ui?.chatFont)?.id ?? DEFAULT_SETTINGS.ui.chatFont),
      // Раньше была ещё тема «Как в системе» — вместо неё стандартная
      theme: THEMES.find((t) => t.id === s?.ui?.theme)?.id ?? 'dark',
    },
    agent: {
      mode: s?.agent?.mode === 'ask' || s?.agent?.mode === 'full' ? s.agent.mode : 'auto',
    },
    model: { ...DEFAULT_SETTINGS.model, ...s?.model },
    chat: {
      ...DEFAULT_SETTINGS.chat,
      ...s?.chat,
      // Старые настройки: было «размышлять да/нет»
      reasoning: s?.chat?.reasoning ?? (old === undefined ? DEFAULT_SETTINGS.chat.reasoning : old ? 'max' : 'off'),
    },
  };
}

/** Артефакт из какого-то чата (для страницы «Артефакты»). */
export interface ArtifactSummary {
  chatId: string;
  chatTitle: string;
  messageId: string;
  /** Позиция блока в тексте сообщения. */
  start: number;
  title: string;
  lang: 'html' | 'svg';
  code: string;
  updatedAt: number;
}

export interface EngineInfo {
  build: number | null;
  latest: number;
  sizeMb: number;
}

/** Что сделать с компьютером, когда работа закончена. */
export type NightFinish = 'none' | 'sleep' | 'shutdown';
export const FINISHES: NightFinish[] = ['none', 'sleep', 'shutdown'];

/** Программа, которую можно закрыть на ночь. */
export interface NightProgram {
  id: string;
  name: string;
  /** Значок программы (data:), null — его нет. */
  icon: string | null;
  mb: number;
  gpuMb: number;
  /** Отмечена в прошлый раз. */
  picked: boolean;
}
export interface NightPrograms {
  list: NightProgram[];
  /** Ноутбук работает от батареи. */
  battery: boolean;
}

/** Ночной режим: лишнее закрыто, компьютер не засыпает, пока идёт работа. */
export interface NightState {
  on: boolean;
  finish: NightFinish;
  since: number | null;
  /** Идёт закрытие программ. */
  closing: { done: number; total: number } | null;
  /** Закрытые программы, которые ещё не вернули. */
  closed: { name: string; icon: string | null }[];
  /** Не закрылись: спросили о несохранённом или остались в трее. */
  stayed: string[];
  freedMb: number;
  freedGpuMb: number;
  /** Когда закончилась работа; null — ещё идёт или режим выключил человек. */
  doneAt: number | null;
  /** Когда компьютер уснёт или выключится: идёт обратный отсчёт. */
  actAt: number | null;
  /** Ответ на «Вернуть программы»: что не открылось. */
  failed?: string[];
}

export type NightRequest =
  | { do: 'start'; close: string[]; finish: NightFinish }
  | { do: 'finish'; finish: NightFinish }
  /** stop — выключить; restore — вернуть программы; forget — не возвращать; seen — конец работы увидели. */
  | { do: 'stop' | 'restore' | 'forget' | 'seen' };

/** Что нового на GitHub. */
export interface UpdateInfo {
  current: string;
  latest: string;
  newer: boolean;
  /** Страница выпуска с описанием. */
  page: string;
  /** Папка связана с Git: такую копию обновляют через git pull. */
  git: boolean;
}

/** Ход обновления. wait — всё готово, ждём, пока модель закончит отвечать. */
export interface UpdateState {
  state: 'idle' | 'working' | 'restarting' | 'error';
  step?: 'download' | 'install' | 'build' | 'wait';
  error?: string;
}

/** Как открыто окно Synapane. */
export interface AppInfo {
  /** Synapane установлен в Edge как приложение (своё окно и значок). */
  installed: boolean;
  /** 'app' — работаем только в окне приложения; 'browser' — можно в обычной вкладке. */
  windowMode: 'app' | 'browser';
}

export interface SearchResult extends ChatSummary {
  /** Кусочек текста вокруг совпадения. */
  snippet?: string;
}

// ---------- Состояние модели ----------

/** Что модель умеет — метками на её карточке. */
export interface ModelCaps {
  /** Видит картинки. */
  vision?: boolean;
  /** Умеет размышлять перед ответом. */
  thinking?: boolean;
  /** Вызывает инструменты: файлы и команды в проектах, документы, рисование. */
  tools?: boolean;
  /** Предел памяти модели в токенах; нет — неизвестен. */
  maxContext?: number;
}

/** Файл модели, найденный для первоначальной настройки. */
export interface SetupModel extends ModelCaps {
  path: string;
  /** Имя без .gguf и хвоста квантования. */
  name: string;
  sizeMb: number;
  /** Часть модели, которая остаётся на диске и памяти не занимает, МБ. */
  tableMb?: number;
  /** Дополнение LoRA рядом с моделью (например, V2 для Heretic): его можно включить. */
  lora?: string;
}

/** Проверенная модель, которую можно скачать прямо в мастере. */
export interface CatalogModel extends ModelCaps {
  id: string;
  name: string;
  /** Семейство для логотипа: qwen, gemma, nvidia… */
  family: string;
  desc: string;
  /** Другие версии этой модели на Hugging Face (в том числе переделанные). */
  link: string;
  /** Размер основной сборки (без файла для картинок), МБ. */
  sizeMb: number;
  /** Квантование основной сборки: Q4_K_M, IQ3_M… */
  quant?: string;
  /** Сборки на выбор, от лёгкой к точной. */
  builds: ModelBuild[];
}

/** Сборка модели: то же самое, но сжатое сильнее или слабее. */
export interface ModelBuild {
  /** По нему скачиваем и удаляем; у основной сборки совпадает с id модели. */
  id: string;
  quant: string;
  sizeMb: number;
  /** Часть модели, которая остаётся на диске и памяти не занимает, МБ. */
  tableMb?: number;
  /** Уже скачана — путь к файлу модели. */
  path?: string;
  /** Сколько места освободит удаление, МБ. */
  diskMb?: number;
}

/** Модель распознавания речи или перевода (обе работают на процессоре). */
export interface VoiceModel {
  id: string;
  name: string;
  author: string;
  /** Логотип (ModelLogo) и страница модели на Hugging Face. */
  family: string;
  link: string;
  desc: string;
  langs: string;
  sizeMb: number;
  /** Скачана — папка с моделью. */
  path?: string;
  diskMb?: number;
}

/** Модель для картинок (движок stable-diffusion.cpp). Скачивается одной карточкой, хотя файлов у неё три. */
export interface ImageModel {
  id: string;
  name: string;
  author: string;
  family?: string;
  link: string;
  desc: string;
  /** Все файлы вместе, МБ. */
  sizeMb: number;
  /** Хорошо пишет текст на картинках. */
  lettering?: boolean;
  /** Умеет менять готовую картинку. */
  edit?: boolean;
  /** Для правки не хватает ещё одного файла, МБ (модель скачали до того, как появилась правка). */
  editMissingMb?: number;
  /** Помещается ли в видеокарту целиком; нет — видеокарта неизвестна. */
  fits?: boolean;
  /** Модель есть в нескольких сборках: общий номер, сжатие этой и основная ли она. */
  base?: string;
  quant?: string;
  /** Скачана — файл самой модели. */
  path?: string;
  diskMb?: number;
}

/** Форма картинки: квадрат, портрет (вертикальная) или пейзаж (горизонтальная). */
export type ImageShape = 'square' | 'portrait' | 'landscape';

/** Сколько картинок можно дать для одной правки. */
export const MAX_EDIT_IMAGES = 3;
/** Правка: исходные картинки (data URL), первая — основная, и размер результата — кратен 32. */
export interface ImageEdit {
  images: string[];
  width: number;
  height: number;
}

/** Нарисованная картинка в галерее (data/images/gallery). */
export interface GalleryImage {
  id: string;
  /** Описание, по которому рисовали (вместе с описанием стиля). */
  prompt: string;
  /** Что написал человек (без описания стиля) — его и показываем; нет — показываем prompt. */
  label?: string;
  /** Название модели, которая рисовала. */
  model: string;
  width: number;
  height: number;
  createdAt: number;
  /** Сколько рисовалась, мс. */
  durationMs?: number;
}

/** Ход рисования: опрашиваем, пока не done/error/cancelled. */
export interface ImageJob {
  id: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  /** Что сейчас: перевожу описание, освобождаю видеокарту, запускаю движок, читаю модель, рисую, сохраняю. */
  stage: 'unloading' | 'starting' | 'loading' | 'drawing' | 'saving';
  step?: number;
  steps?: number;
  image?: GalleryImage;
  error?: string;
}

/** Загрузка в мастере: 'server' — llama.cpp, иначе id модели из каталога. */
export interface DownloadState {
  id: string;
  state: 'running' | 'done' | 'stopped' | 'error';
  doneMb: number;
  totalMb: number;
  /** Готово: путь к llama-server.exe или к файлу модели. */
  path?: string;
  error?: string;
}

/** Что Synapane нашёл сам для первоначальной настройки (уже сделанное — подставлено). */
// ---------- Модели по API ----------

export type CloudService = 'openrouter' | 'openai' | 'custom';

export interface CloudModel {
  /** Сервис и имя модели у него: «openrouter:qwen/qwen4-14b». */
  id: string;
  service: CloudService;
  name: string;
  /** Сколько токенов помнит; нет — сервис не сказал. */
  contextSize?: number;
  /** Нет поля — неизвестно. */
  vision?: boolean;
  tools?: boolean;
  thinking?: boolean;
  /** Цена за миллион токенов запроса и ответа, в долларах. */
  priceIn?: number;
  priceOut?: number;
  /** Параметры в миллиардах; 0 — компания число не раскрывает, нет поля — неизвестно. */
  size?: number;
  /** Оценка Artificial Analysis, до 100. */
  smart?: number;
}

/** Сколько моделей по API можно держать добавленными: меню под полем ввода остаётся коротким. */
export const MAX_CLOUD_MODELS = 3;
export const CLOUD_FULL = 'Можно держать не больше трёх моделей. Уберите одну из добавленных.';

export interface CloudState {
  /** hasKey — ключ сохранён; у своего сервера его может не быть. */
  connections: { service: CloudService; name: string; hasKey: boolean }[];
  /** Добавленные модели: они есть в меню под полем ввода. */
  models: CloudModel[];
  /** Модель для новых чатов по API; null — ни одной не добавлено. */
  current: string | null;
}

/** Сколько ушло на одну модель. */
export interface CloudUsageRow {
  id: string;
  name: string;
  requests: number;
  tokensIn: number;
  tokensOut: number;
  /** В долларах; нет — цена неизвестна. */
  cost?: number;
  /** Сервис сумму не прислал: посчитана по ценам модели. */
  approx?: boolean;
}

export interface CloudUsageDay {
  /** «2026-12-25» по часам компьютера. */
  date: string;
  models: CloudUsageRow[];
}

/** Сколько потрачено на один чат по API за день. */
export interface CloudChatCost {
  id: string;
  title: string;
  date: string;
  answers: number;
  cost: number;
  /** Чата уже нет: от него остались только суммы. */
  deleted?: boolean;
}

/** Работа одной модели на компьютере за день. */
export interface LocalUsageRow {
  /** Пусто — ответы до 1.0.0: какая модель их писала, тогда не записывалось. */
  name: string;
  answers: number;
  tokensIn: number;
  tokensOut: number;
  /** За сколько миллисекунд написаны tokensOut: отсюда скорость. */
  ms: number;
}

export interface LocalUsageDay {
  date: string;
  models: LocalUsageRow[];
}

/** Что OpenRouter знает о ключе: вместе с тем, что потрачено вне Synapane. Суммы в долларах. */
/** Остаток на счёте DeepSeek: в долларах и в юанях. */
export interface CloudBalance {
  usd: number;
  cny: number;
}

export interface CloudKeyInfo {
  total: number;
  /** Лимит, который человек поставил ключу, и его остаток. */
  limit?: number;
  left?: number;
  reset?: 'daily' | 'weekly' | 'monthly';
  freeUsed?: number;
  freeLimit?: number;
}

/** Сервис не сказал, сколько помнит модель. */
export const CLOUD_CONTEXT = 32_768;

/** Это модель по API, а не файл на диске? */
export const isCloudId = (id: string) => /^(openrouter|openai|custom):/.test(id);

export interface SetupInfo {
  openIn: 'app' | 'browser';
  /** llama-server.exe: из настроек или найденный; null — не нашли. */
  server: string | null;
  /** Выбранная модель (файл есть); null — не выбрана. */
  model: string | null;
  /** Модели .gguf рядом с выбранной и в обычных местах. */
  models: SetupModel[];
  /** Включённое дополнение LoRA; null — без него. */
  lora: string | null;
  /** Видеокарта; null — отдельной видеокарты нет. */
  gpu: { name: string; totalMb: number; /** Встроена в процессор и берёт память у оперативной. */ integrated?: boolean } | null;
  /** Оперативная память, МБ: туда уходит часть модели, не влезшая в видеокарту. */
  ramMb: number;
  /** Обычный размер памяти модели — от него «×2» и «×4». */
  baseContextSize: number;
  contextScale: ContextScale;
  name: string;
  /** Что можно скачать, если своего нет. */
  catalog: CatalogModel[];
  /** Загрузки, которые уже идут (мастер открыли заново — полоска продолжается). */
  downloads: DownloadState[];
  /** Что уже настроено; null — настройку ещё не проходили. */
  use: Use | null;
}

export interface LocalChoice {
  server: string;
  model: string;
  contextScale: ContextScale;
}

/** Что выбрал человек в первоначальной настройке. */
export interface SetupChoice {
  /** Что настраивали: с этого режима Synapane и откроется. Не передали — остаётся открытый. */
  use?: Use;
  openIn: 'app' | 'browser';
  /** Модель на компьютере; нет — выбрали только API. */
  local?: LocalChoice;
  name: string;
  /** Модель для голоса; не передали — оставить как было (шаг пропустили или «Модели» сменили позже). */
  voice?: string | null;
}

/** Видеокарта (окно под полем ввода). Мегабайты. */
export interface GpuInfo {
  name: string;
  usedMb: number;
  totalMb: number;
  /** Сколько заняла модель вместе с памятью разговора. Нет — модель выгружена или запущена не через Synapane. */
  modelMb?: number;
  /** Модель целиком работает на процессоре, хотя видеокарта есть. */
  onCpu?: boolean;
  temperature?: number;
  /** Нагрузка за последнюю минуту, %, точка раз в 2 с. */
  load: number[];
}

export type ModelStatus =
  /** Модель на компьютере ещё не настроена: первый запуск или выбрали только API. */
  | { state: 'setup' }
  | { state: 'loading'; progress?: number; message?: string }
  | {
      state: 'ready';
      /** Название загруженной модели (сервер берёт его из файла модели). */
      model: string;
      /** Сколько токенов модель держит в памяти (параметр -c llama-server). */
      contextSize: number;
      /** Обычный размер памяти из data/config.json — от него считаются «×2» и «×4» в настройках. */
      baseContextSize?: number;
      /** Предел памяти этой модели (из файла .gguf): размеры больше него недоступны. */
      maxContextSize?: number;
      /** Сообщение для пользователя после перезапуска (например, «не хватило видеопамяти»). */
      notice?: string;
      /** Модель не умеет вызывать инструменты: память она учитывает, но сама в неё не записывает. */
      noTools?: boolean;
      /** Ускорение включено в настройках: работает ли оно с этой моделью, а если нет, то почему. */
      boost?: { on: boolean; why?: string };
      /** Модель уснула или выгружена кнопкой «Освободить»: загрузится снова при следующем сообщении. */
      asleep?: boolean;
      /** Synapane только запустился и модель ещё не загружали: окно спрашивает, с какой работать. */
      idle?: boolean;
      /** Чат по API: название сервиса. Заполняет окно, помощник говорит только о модели на компьютере. */
      cloud?: string;
    }
  | {
      state: 'error';
      message: string;
      /** Заголовок экрана ошибки; нет — «Не удалось запустить модель». */
      title?: string;
      /** Технические подробности (вывод программы) — показываются по кнопке. */
      details?: string;
    };

// ---------- Что умеет «бэкенд» ----------

export interface SynapaneApi {
  getStatus(): Promise<ModelStatus>;
  /** Первоначальная настройка: что нашлось само. */
  getSetup(): Promise<SetupInfo>;
  /** Окно Windows для выбора llama-server.exe или модели; вместе с моделью — список моделей рядом. */
  pickSetupFile(kind: 'server' | 'model', start?: string): Promise<{ path: string; models: SetupModel[] } | null>;
  /** Сохранить выбор и запустить модель. Ошибка — с понятным текстом (например, «файл не найден»). */
  finishSetup(choice: SetupChoice): Promise<void>;
  /** Скачать llama.cpp ('server') или модель из каталога; ход — getDownloads(). */
  startDownload(id: string): Promise<void>;
  getDownloads(): Promise<DownloadState[]>;
  /** Остановить; скачанное сохраняется, «Скачать» продолжит с того же места. */
  cancelDownload(id: string): Promise<void>;
  /** Отменить: остановить и удалить скачанное — «Скачать» начнёт с нуля. */
  discardDownload(id: string): Promise<void>;
  /** Включить другую модель: файл на диске (она перезапустится) или модель по API. */
  switchModel(model: string): Promise<void>;
  /** Модели по API: подключённые сервисы и добавленные модели. */
  getCloud(): Promise<CloudState>;
  /** Подключить сервис. Ключ проверяется и остаётся у помощника; ошибка — с понятным текстом. */
  connectCloud(service: CloudService, key: string, url?: string): Promise<CloudState>;
  /** Ключ в буфер обмена: его кладёт туда помощник, на страницу он не приходит. */
  copyCloudKey(service: CloudService): Promise<CloudState>;
  disconnectCloud(service: CloudService): Promise<CloudState>;
  /** Все модели сервиса. */
  listCloudModels(service: CloudService): Promise<CloudModel[]>;
  /** Убрать модель из меню. */
  removeCloudModel(id: string): Promise<CloudState>;
  /** Расходы по дням, от старых к новым. */
  getCloudUsage(): Promise<CloudUsageDay[]>;
  /** Расходы этого компьютера, чтобы положить в файл с чатами. */
  shareUsage(): Promise<unknown>;
  /** Добавить расходы с другого компьютера; added: false — они уже учтены. */
  takeUsage(share: unknown): Promise<{ added: boolean }>;
  /** Сколько потрачено на каждый чат по API, по дням. Удалённых чатов здесь нет. */
  getCloudChatCosts(): Promise<CloudChatCost[]>;
  /** Статистика моделей на компьютере, по дням. */
  getLocalUsage(): Promise<LocalUsageDay[]>;
  /** Сведения о ключе OpenRouter; null — он не подключён. */
  getCloudKey(): Promise<CloudKeyInfo | null>;
  /** Остаток на счёте DeepSeek; null — он не подключён или не ответил. */
  getCloudBalance(): Promise<CloudBalance | null>;
  /** Включить или выключить дополнение LoRA у текущей модели. */
  setLora(on: boolean): Promise<void>;
  /** Стереть скачанную модель с диска. */
  deleteModel(id: string): Promise<void>;
  /** Показать файл модели в Проводнике. */
  revealModel(model: string): Promise<void>;
  /** Модели для голосового ввода (скачиваются тем же startDownload). */
  getVoiceModels(): Promise<VoiceModel[]>;
  /** Модели перевода описаний (скачиваются тем же startDownload). */
  getTranslators(): Promise<VoiceModel[]>;
  /** Перевести на английский выбранной моделью. */
  translate(text: string): Promise<string>;
  /** Распознать речь: звук 16 кГц, моно. */
  transcribe(samples: Float32Array): Promise<string>;
  /** Модели для картинок (скачиваются тем же startDownload, движок докачивается вместе с первой). */
  getImageModels(): Promise<ImageModel[]>;
  /**
   * Нарисовать картинку выбранной моделью. Модель чата на это время выгружается и загрузится сама
   * при следующем ответе. Возвращает id задания — ход смотреть через getImageJob.
   */
  drawImage(prompt: string, shape: ImageShape, label?: string, edit?: ImageEdit): Promise<string>;
  /** Приглушить звук компьютера на время диктовки и вернуть его. */
  hush(on: boolean): Promise<unknown>;
  getImageJob(id: string): Promise<ImageJob>;
  cancelImageJob(id: string): Promise<void>;
  /** Галерея: все нарисованные картинки, новые сверху. */
  listImages(): Promise<GalleryImage[]>;
  deleteImage(id: string): Promise<void>;
  /** Адрес файла картинки из галереи. */
  imageUrl(id: string): string;
  /** «Попробовать снова» на экране ошибки запуска. */
  retryStart(): Promise<void>;
  /** Видеокарта; null — отдельной видеокарты нет или данных ещё нет. */
  getGpu(): Promise<GpuInfo | null>;
  /** «Освободить видеокарту»: выгрузить модель. Ошибка — с понятным текстом. */
  unloadModel(): Promise<void>;
  /** Загрузить выгруженную модель снова (ждать готовности — через getStatus). */
  wakeModel(): Promise<void>;
  /** Возвращает поток байтов в формате SSE — точно как тело ответа fetch(). */
  chatCompletions(
    req: ChatCompletionRequest,
    signal: AbortSignal,
    opts?: {
      /** Модель по API; нет — модель на компьютере. */
      cloud?: string;
      /** Начало нового ответа, а не следующий шаг агента, название чата или пересказ: для статистики. */
      answer?: boolean;
    },
  ): Promise<ReadableStream<Uint8Array>>;

  listChats(): Promise<ChatSummary[]>;
  /** full — вместе с самими картинками, а не ссылками на них (для экспорта). */
  getChat(id: string, full?: boolean): Promise<StoredChat | null>;
  /** Сохранить приложенную картинку файлом; вернёт ссылку, которая и хранится в чате. */
  keepImage(dataUrl: string): Promise<string>;
  /** Сохранить прикреплённый документ целиком; вернёт имя для AttachedFile.doc. */
  keepDoc(file: File): Promise<string>;
  docUrl(doc: string): string;
  /** Открыть прикреплённый документ программой Windows. */
  openDoc(doc: string, name: string): Promise<void>;
  saveChat(chat: StoredChat): Promise<void>;
  deleteChat(id: string): Promise<void>;
  /** Поиск по названиям и тексту всех чатов. */
  searchChats(query: string): Promise<SearchResult[]>;
  listProjects(): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<Project | null>;
  saveProject(p: Project): Promise<void>;
  /** Удаляет проект; его чаты остаются, но выходят из проекта. */
  deleteProject(id: string, space: Space): Promise<void>;

  /** Все готовые артефакты из всех чатов, новые сверху. */
  listArtifacts(): Promise<ArtifactSummary[]>;

  getAppInfo(): Promise<AppInfo>;

  /** Номер сборки llama.cpp; null — движок не выбран или не отвечает. */
  getEngine(): Promise<{ build: number | null }>;
  /** То же и самая свежая сборка на GitHub. */
  checkEngine(): Promise<EngineInfo>;
  /** Скачать её и перейти на неё; ход — в getDownloads под номером server. */
  updateEngine(): Promise<unknown>;

  getNight(): Promise<NightState>;
  nightPrograms(): Promise<NightPrograms>;
  night(q: NightRequest): Promise<NightState>;

  checkUpdate(): Promise<UpdateInfo>;
  startUpdate(): Promise<unknown>;
  getUpdate(): Promise<UpdateState & { current: string }>;

  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  /** Удалить все чаты (проекты остаются). */
  deleteAllChats(): Promise<void>;

  /** Окно Windows «Выбор папки». null — пользователь передумал. */
  pickFolder(): Promise<string | null>;
  /** «Начать с нуля»: новая пустая папка в Документы\Synapane. Возвращает её путь. */
  newFolder(name: string): Promise<string>;
  /** Папки, которые уже выбирали (новые сверху). Только в них модель может работать. */
  listFolders(): Promise<string[]>;
  /** Какая папка открыта в окне: команды агента в закрытых папках помощник останавливает, когда видеокарту освободили. */
  setOpenFolder(folder: string | null): Promise<void>;
  /** Открыть Synapane в браузере по умолчанию и дальше запускаться так же (вместо приложения). */
  openInBrowser(): Promise<void>;
  /** Выполнить инструмент модели внутри рабочей папки. */
  /** turn — id ответа модели (к нему привязан откат); signal — «стоп» обрывает команду. */
  runTool(folder: string, name: string, args: unknown, opts?: { turn?: string; signal?: AbortSignal }): Promise<ToolResult>;
  /** Поиск в интернете и чтение страниц (web_search, web_open). */
  runWebTool(name: string, args: unknown, space: Space, signal?: AbortSignal): Promise<ToolResult>;
  /** Открыть документ программой по умолчанию (reveal — показать в Проводнике). */
  openFile(folder: string, path: string, reveal?: boolean): Promise<void>;
  /** Папка для документов из обычного чата (Документы\Synapane\Файлы). */
  docsFolder(): Promise<string>;

  /** Что модели помнят о пользователе (на экране не показываем). */
  getMemory(): Promise<string[]>;
  /** Выполнить вызов remember. */
  remember(args: Record<string, unknown>): Promise<ToolResult>;
  clearMemory(): Promise<void>;
  /** Вернуть файлы, как были до ответа модели. */
  undoTurn(turn: string): Promise<{ restored: string[]; failed: string[] }>;
  /** Содержимое папки проекта, один уровень (path — подпапка). */
  listFolder(folder: string, path: string): Promise<{ entries: FolderEntry[]; more: number }>;
  /** Все файлы папки со вложенными: выбор через «@». */
  folderFiles(folder: string): Promise<string[]>;
  readFile(folder: string, path: string): Promise<OpenedFile>;
  /** Что агент поменял в папке за ответы turns. */
  getChanges(folder: string, turns: string[]): Promise<FileChange[]>;
  /** Вернуть файл (без path — все), каким он был до этих ответов. */
  revertChanges(folder: string, turns: string[], path?: string): Promise<{ restored: string[]; failed: string[] }>;
  /** Адрес просмотра файла из рабочей папки (сайт index.html) — открывается в панели справа. */
  previewUrl(folder: string, path?: string): string;

  /**
   * Постоянная связь окна с помощником. Пока она есть — модель работает; окно закрыли — связь рвётся,
   * и помощник выключает модель. onChange сообщает, есть ли связь сейчас. Возвращает «отключиться».
   */
  keepAlive(onChange: (connected: boolean) => void, onSleep: () => void, onNight: (s: NightState) => void): () => void;
}
