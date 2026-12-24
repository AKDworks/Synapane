/*
 * Форматы данных Synapane.
 * И заглушка (mock.ts), и будущий настоящий сервер работают ровно с этими типами.
 */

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
}

// ---------- Сохранённые чаты (формат файлов на диске) ----------

export interface MessageStats {
  tokens: number;
  tokensPerSecond: number;
  /** Точный размер запроса в токенах (сообщила модель) — по нему уточняется окно «Контекст». */
  promptTokens?: number;
  /** Сколько модель работала над ответом целиком: размышления, текст, шаги агента. */
  durationMs?: number;
}

/** Прикреплённый текстовый файл (содержимое уходит в модель как текст). */
export interface AttachedFile {
  /** Имя файла или путь внутри папки. */
  name: string;
  size: number;
  text: string;
  /** Если файл пришёл из папки — имя этой папки. */
  folder?: string;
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

export type ToolName = 'list_files' | 'read_file' | 'write_file' | 'edit_file';

export interface AgentStep {
  content: string;
  reasoning?: string;
  reasoningMs?: number;
  calls: ToolRun[];
  /** Что пользователь написал, пока агент работал: модель получила это после этого шага. */
  note?: string;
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
  /** Сколько файлов и папок показано (list_files). */
  entries?: number;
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
  /** Сжатый контекст: сообщения до upTo (включительно) модель видит только пересказом. */
  compact?: ChatCompact;
  /** Память о пользователе в этом чате выключена. */
  memoryOff?: boolean;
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

export interface ChatSummary {
  id: string;
  title: string;
  updatedAt: number;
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
  chatCount: number;
  updatedAt: number;
}

// ---------- Настройки (файл settings.json на диске) ----------

export interface Settings {
  version: 1;
  profile: {
    /** Как обращаться к пользователю (в приветствии). */
    name: string;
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
  };
  ui: {
    sidebarWidth: number;
    sidebarCollapsed: boolean;
    /** dark — «Synapane», стандартная тёплая тёмная; black — «Dark», почти чёрная; light — «White». */
    theme: 'dark' | 'black' | 'light';
    /** Шрифт ответов модели. */
    chatFont: 'serif' | 'sans';
    textSize: 'sm' | 'md' | 'lg';
    chatWidth: 'normal' | 'wide';
    /** Чем отправлять сообщение. */
    sendKey: 'enter' | 'ctrl-enter';
    /** Как открывать Synapane ярлыком: своим окном (приложение Edge) или вкладкой в браузере по умолчанию. */
    openIn: 'app' | 'browser';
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
  profile: { name: '', instructions: '' },
  voice: { model: null, hush: true },
  images: { model: null },
  ui: {
    sidebarWidth: 288,
    sidebarCollapsed: false,
    theme: 'dark',
    chatFont: 'serif',
    textSize: 'md',
    chatWidth: 'normal',
    sendKey: 'enter',
    openIn: 'browser',
    notify: true,
  },
  chat: { reasoning: 'low', temperature: 0.7, maxTokens: 0, autoCompact: true },
  model: { contextScale: 4, boost: false, sleepMinutes: 15, setupDone: false },
  agent: { mode: 'auto' },
};

/** Во сколько раз память модели больше обычной (обычная — contextSize из config.json, 8 тыс.). */
export type ContextScale = 1 | 2 | 4 | 8 | 16 | 32;
export const CONTEXT_SCALES: ContextScale[] = [1, 2, 4, 8, 16, 32];

export type ReasoningLevel = 'off' | 'low' | 'medium' | 'max';

/** Уровни размышлений: сколько токенов модель может «подумать» перед ответом. */
export const REASONING_LEVELS: { id: ReasoningLevel; label: string; description: string; budget: number }[] = [
  { id: 'off', label: 'Быстро', description: 'Отвечает сразу, без размышлений', budget: 0 },
  { id: 'low', label: 'Коротко', description: 'Немного подумает — до ~1 000 токенов', budget: 1024 },
  { id: 'medium', label: 'Обычно', description: 'Подумает как следует — до ~4 000 токенов', budget: 4096 },
  { id: 'max', label: 'Глубоко', description: 'Без ограничений — точнее всего, но дольше', budget: -1 },
];

/** Подставляет недостающие поля из настроек по умолчанию (старый файл → новая версия). */
export function withDefaults(s: Partial<Settings> | null | undefined): Settings {
  const old = (s?.chat as { thinking?: boolean } | undefined)?.thinking;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    profile: { ...DEFAULT_SETTINGS.profile, ...s?.profile },
    voice: { ...DEFAULT_SETTINGS.voice, ...s?.voice },
    images: { ...DEFAULT_SETTINGS.images, ...s?.images },
    ui: {
      ...DEFAULT_SETTINGS.ui,
      ...s?.ui,
      // Раньше была ещё тема «Как в системе» — вместо неё стандартная
      theme: s?.ui?.theme === 'light' || s?.ui?.theme === 'black' ? s.ui.theme : 'dark',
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
  /** Размер самой модели (без файла для картинок), МБ — по нему видно, влезет ли в видеокарту. */
  sizeMb: number;
  /** Уже скачана — путь к файлу модели. */
  path?: string;
  /** Сколько места освободит удаление, МБ. */
  diskMb?: number;
  /** Квантование: Q4_K_M, IQ3_M… */
  quant?: string;
}

/** Модель распознавания речи для голосового ввода (работает на процессоре). */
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
  /** Что сейчас: освобождаю видеокарту, запускаю движок, читаю модель, рисую, сохраняю. */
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
  gpu: { name: string; totalMb: number } | null;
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
}

/** Что выбрал человек в первоначальной настройке. */
export interface SetupChoice {
  openIn: 'app' | 'browser';
  server: string;
  model: string;
  contextScale: ContextScale;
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
  /** Первоначальная настройка не пройдена — модель не запускаем. */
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
  /** Страница «Модели»: включить другую модель (она перезапустится). */
  switchModel(model: string): Promise<void>;
  /** Включить или выключить дополнение LoRA у текущей модели. */
  setLora(on: boolean): Promise<void>;
  /** Стереть скачанную модель с диска. */
  deleteModel(id: string): Promise<void>;
  /** Показать файл модели в Проводнике. */
  revealModel(model: string): Promise<void>;
  /** Модели для голосового ввода (скачиваются тем же startDownload). */
  getVoiceModels(): Promise<VoiceModel[]>;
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
  chatCompletions(req: ChatCompletionRequest, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>;

  listChats(): Promise<ChatSummary[]>;
  /** full — вместе с самими картинками, а не ссылками на них (для экспорта). */
  getChat(id: string, full?: boolean): Promise<StoredChat | null>;
  /** Сохранить приложенную картинку файлом; вернёт ссылку, которая и хранится в чате. */
  keepImage(dataUrl: string): Promise<string>;
  saveChat(chat: StoredChat): Promise<void>;
  deleteChat(id: string): Promise<void>;
  /** Поиск по названиям и тексту всех чатов. */
  searchChats(query: string): Promise<SearchResult[]>;
  listProjects(): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<Project | null>;
  saveProject(p: Project): Promise<void>;
  /** Удаляет проект; его чаты остаются, но выходят из проекта. */
  deleteProject(id: string): Promise<void>;

  /** Все готовые артефакты из всех чатов, новые сверху. */
  listArtifacts(): Promise<ArtifactSummary[]>;

  getAppInfo(): Promise<AppInfo>;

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
  /** Адрес просмотра файла из рабочей папки (сайт index.html) — открывается в панели справа. */
  previewUrl(folder: string, path?: string): string;

  /**
   * Постоянная связь окна с помощником. Пока она есть — модель работает; окно закрыли — связь рвётся,
   * и помощник выключает модель. onChange сообщает, есть ли связь сейчас. Возвращает «отключиться».
   */
  keepAlive(onChange: (connected: boolean) => void, onSleep: () => void): () => void;
}
