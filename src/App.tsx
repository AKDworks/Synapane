import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as I from './icons';
import {
  api,
  usingMock,
  readChunks,
  DEFAULT_SETTINGS,
  type ThemeId,
  withDefaults,
  type AttachedFile,
  type ChatSummary,
  type ModelStatus,
  REASONING_LEVELS,
  type Project,
  type ProjectSummary,
  type ReasoningLevel,
  type AppInfo,
  type OwnCommand,
  type Settings,
  type StoredChat,
  type StoredMessage,
  type ToolResult,
  type ToolRun,
} from './api';
import { AGENT_TOOLS, BROKEN_CALL, CODE_TOOLS, DOC_TOOLS, DRAW, ERROR_MARK, IMAGE_TOOL, LOOP_REPEATS, MAX_AGENT_STEPS, MAX_NIGHT_STEPS, NIGHT_DENIED, NIGHT_GO, NIGHT_WAIT_MS, MEMORY_TOOL, MAX_ERRORS_IN_ROW, WEB_TOOLS, WEB_TOOL_NAMES, WRITE_TOOLS, brokenArgs, urlSeen, folderName, parseArgs, plural } from './agent';

const DOC_TOOL_NAMES = new Set(DOC_TOOLS.map((t) => t.function.name));
/** Просят документ? Тогда в обычный чат передаём модели инструменты документов (иначе не тратим на них память). */
const WANTS_DOC =
  /презентац|слайд|доклад|реферат|эссе|сочинени|документ|word|ворд|docx|excel|эксел|xlsx|таблиц|pdf|пдф|отч[её]т|лабораторн|курсов|бюджет|расписани|конспект/i;
/** Просят нарисовать: тогда модели даём инструмент для картинок. */
const WANTS_IMAGE = /нарису|рисун|картинк|изображени|иллюстрац|фотограф|обои|аватар|логотип|постер|арт\b|draw|image|picture|illustration/i;
import { askReason } from './permissions';
import { askNotify, notify, setNotify } from './notify';
import { AgentContext } from './components/ToolRuns';
import { CompactMark, CompactingRow } from './components/Compact';
import { readBackup } from './backup';
import { TASKS, carriedNote, carriedTasks, clearsTasks, mergeTasks, movedLists, parseTasks, shownTasks, tasksIn, tasksOutput, unmarkedNote, wantsMore } from './tasks';
import { AUTO_COMPACT_AT, activeCompact, compactRequest, summaryNote, visibleMessages } from './compact';
import { Sidebar, type View } from './components/Sidebar';
import { Message, type LiveInfo } from './components/Message';
import { Composer } from './components/Composer';
import { StartScreen } from './components/StartModal';
import { Logo } from './components/Logo';
import {
  ConfirmModal,
  DropOverlay,
  LoadingScreen,
  Lightbox,
  PromptModal,
  Toasts,
  Presence,
  type Note,
  CommandModal,
} from './components/Overlays';
import { COMMANDS, NEW_COMMAND } from './commands';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { NightModal } from './components/Night';
import { InstallScreen } from './components/InstallScreen';
import { SetupWizard } from './components/SetupWizard';
import { CloudPage } from './components/CloudModels';
import { SpendingPage } from './components/SpendingPage';
import { ArtifactsPage, ModelsPage, SearchModal, type ModelsTab } from './components/Pages';
import { ImagesPage, forgetImagesChat } from './components/Images';
import { Tooltips } from './components/Tooltip';
import { ArtifactContext, ArtifactView, SidePanel, SiteView, type OpenArtifactRef, type PaneTabInfo } from './components/Artifact';
import { DocPreviewView, type DocView } from './components/DocPreview';
import { AttachedFileView, type AttachedView } from './components/FileDoc';
import { ChangesView, FileView, FilesView, HomeView } from './components/PanelViews';
import { ChatActions, type ChatResult } from './components/Activity';
import { justUpdated, useUpdate } from './update';
import type { Artifact } from './artifacts';
import { artifactKey, extractArtifacts, latestArtifact, lineageVersions, looksLikeRewrite, resolveArtifacts } from './artifacts';
import { projectRulesNote, ARTIFACT_RULES, EDIT_PREFILL, NO_REWRITE_NOTE, agentRules, currentArtifactNote, identityNote, memoryNote, webNote } from './prompts';
import { setFont } from './fonts';
import { CLOUD_CONTEXT, inSpace, spaceOf, type ArtifactSummary, type ChatCompletionRequest, type CloudState, type NightRequest, type NightState, type Space } from './api';
import {
  contextBreakdown,
  greeting,
  makeTitle,
  readFiles,
  readFolder,
  chatToMarkdown,
  saveFile,
  switchVersion,
  allVersions,
  toApiMessages,
  uid,
  updateStick,
  walkEntry,
  type PathFile,
  type ReadResult,
} from './utils';

interface Attachments {
  images: string[];
  files: AttachedFile[];
}
const NO_ATTACHMENTS: Attachments = { images: [], files: [] };

function useNarrow(query = '(max-width: 760px)') {
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

/** Предел размышлений для llama-server: когда кончится, модель коротко закругляется и отвечает. */
/** Пользователь сам просит сделать артефакт заново: тогда переписывать можно. */
const REWRITE_WANTED = /заново|с нуля|перепиши|переделай\s+(всё|все|полностью)|полностью\s+передел/i;

function reasoningBudget(level: ReasoningLevel) {
  const budget = REASONING_LEVELS.find((l) => l.id === level)?.budget ?? -1;
  if (budget <= 0) return {};
  return {
    thinking_budget_tokens: budget,
    reasoning_budget_tokens: budget,
    reasoning_budget_message: '\n\nХватит размышлять — пора отвечать.\n',
  };
}

/** Вкладка правой панели (без id — так её просят открыть). */
type PaneTabInput =
  | { kind: 'artifact'; ref: OpenArtifactRef }
  | { kind: 'site'; url: string; title: string }
  | { kind: 'doc'; doc: DocView }
  /** Файл или папка, которые прикрепили к сообщению. */
  | { kind: 'attached'; view: AttachedView }
  /** Стартовый экран панели: что открыть. */
  | { kind: 'home' }
  | { kind: 'files'; folder: string }
  | { kind: 'changes'; folder: string }
  | { kind: 'file'; folder: string; path: string };
type PaneTab = PaneTabInput & { id: string };

/** Ответы агента, по которым ищем изменения; у старых чатов списка нет — берём те, что видны. */
const chatTurns = (c: StoredChat | null): string[] => c?.turns ?? c?.messages.filter((m) => m.role === 'assistant').map((m) => m.id) ?? [];

export default function App() {
  /** Модель на компьютере. Кто отвечает в открытом чате — status ниже. */
  const [local, setLocal] = useState<ModelStatus>({ state: 'loading' });
  /** Сервисы и модели по API; null — ещё не узнали. */
  const [cloud, setCloud] = useState<CloudState | null>(null);
  // При запуске спрашиваем, с какой моделью работать (один раз за запуск окна, F5 не повторяет)
  const [startAsked, setStartAsked] = useState(() => sessionStorage.getItem('synapane.startAsked') === '1');
  const closeStart = () => {
    sessionStorage.setItem('synapane.startAsked', '1');
    setStartAsked(true);
  };
  // Тему index.html уже поставил по сохранённой: начинаем с неё, иначе до прихода настроек мелькнёт обычная
  const [settings, setSettings] = useState<Settings>(() => {
    const theme = (document.documentElement.dataset.theme as ThemeId | undefined) ?? DEFAULT_SETTINGS.ui.theme;
    return { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, theme } };
  });
  const themeRef = useRef(settings.ui.theme);
  themeRef.current = settings.ui.theme;
  /** Настройки пришли: до этого неизвестно, какой режим показывать. */
  const [loaded, setLoaded] = useState(false);
  const [prefill, setPrefill] = useState<{ text: string; n: number }>();
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SETTINGS.ui.sideWidth);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chat, setChat] = useState<StoredChat | null>(null);
  const [view, setView] = useState<View>('chat');
  /** Режим решает сам чат; пока чата нет — тот, что выбран в боковой панели. */
  const space: Space = chat ? spaceOf(chat) : settings.ui.space;
  const online = space === 'api';
  /** Модель чата по API. Её убрали из меню — модель для новых чатов. */
  const cloudModel = (id?: string) => cloud?.models.find((m) => m.id === id) ?? cloud?.models.find((m) => m.id === cloud.current);
  const statusOf = (c: StoredChat | null): ModelStatus => {
    if ((c ? spaceOf(c) : settings.ui.space) === 'local') return local;
    const m = cloudModel(c?.model);
    return {
      state: 'ready',
      model: m?.name ?? '',
      contextSize: m?.contextSize ?? CLOUD_CONTEXT,
      cloud: cloud?.connections.find((x) => x.service === m?.service)?.name ?? 'API',
      ...(m?.tools === false ? { noTools: true } : {}),
    };
  };
  const status = statusOf(chat);
  /** Модели из разных сервисов: в меню под каждой видно, чей счёт тратится. */
  const cloudVia = new Set(cloud?.models.map((m) => m.service)).size > 1 ? Object.fromEntries(cloud!.connections.map((c) => [c.service, c.name])) : undefined;
  /** Страница «Модели»: модели для чата или для голоса. */
  const [modelsTab, setModelsTab] = useState<ModelsTab>('chat');
  /** Чат рисования, который открыли из истории, и какой сейчас открыт на странице «Изображения». */
  const [imagesOpen, setImagesOpen] = useState<StoredChat | null>(null);
  const [imagesId, setImagesId] = useState<string | null>(null);
  const [imagesKey, setImagesKey] = useState(0);
  /** Написали, пока модель отвечает: агент получит это после текущего шага, обычный чат — следующим сообщением. */
  const queueRef = useRef<string[]>([]);
  const [queued, setQueued] = useState<string[]>([]);
  const setQueue = (q: string[]) => {
    queueRef.current = q;
    setQueued(q);
  };
  /** Забрать всю очередь одним сообщением. */
  const takeQueue = () => {
    const text = queueRef.current.join('\n\n');
    setQueue([]);
    return text;
  };
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  /** Проект для нового чата (выбран в поле ввода или открыта страница проекта). */
  const [draftProjectId, setDraftProjectId] = useState<string | null>(null);
  /** Рабочая папка для нового чата (у начатого чата — chat.folder). */
  const [draftFolder, setDraftFolder] = useState<string | null>(null);
  /** Память в новом, ещё не начатом чате; null — не трогали. */
  const [draftMemory, setDraftMemory] = useState<{ on: boolean; cloud: boolean } | null>(null);
  /** Что модели помнят о пользователе. На экране не показываем, нужно для запроса и окна «Контекст». */
  const [facts, setFacts] = useState<string[]>([]);
  /**
   * Факты, с которыми начат этот чат: новые добавляются в следующем чате, а в этом модель их и так видит
   * в разговоре. Иначе системное сообщение менялось бы и модель перечитывала бы весь чат заново.
   */
  const chatFacts = useRef<{ key: string; facts: string[] } | null>(null);
  useEffect(() => {
    api.getMemory().then(setFacts, () => {});
  }, []);
  /** Окно «Новая папка»: для текущего чата или для нового проекта из боковой панели. */
  const [newFolderOpen, setNewFolderOpen] = useState<false | 'chat' | 'project'>(false);
  /** Идёт сжатие контекста (модель пересказывает разговор); before — сообщение, которое ждёт отправки. */
  const [compacting, setCompacting] = useState<{ before?: string } | null>(null);
  /** Проект текущего чата или открытой страницы проекта. */
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  /** Проект, который удалить (ждём подтверждения). */
  const [confirmDeleteProject, setConfirmDeleteProject] = useState<{ id: string; name: string } | null>(null);
  const [live, setLive] = useState<(LiveInfo & { id: string }) | null>(null);
  const [attachments, setAttachments] = useState<Attachments>(NO_ATTACHMENTS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** С какого раздела открыть настройки (микрофон ведёт сразу в «Голос»). */
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('profile');
  const [searchOpen, setSearchOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Окно своей команды; name пустое — новая. */
  const [command, setCommand] = useState<OwnCommand | null>(null);
  /** Чаты, которые просят удалить: один или несколько выбранных. */
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  /** Настройки с включённым «Полным доступом» агента — ждут подтверждения. */
  const [pendingFull, setPendingFull] = useState<Settings | null>(null);
  /** Ответ агента, изменения файлов которого откатить (ждём подтверждения). */
  const [confirmUndo, setConfirmUndo] = useState<string | null>(null);
  /** Вкладка «Изменения»: что вернуть (path: null — всё), ждём подтверждения. */
  const [confirmRevert, setConfirmRevert] = useState<{ folder: string; path: string | null } | null>(null);
  /** Растёт после отката из панели, чтобы вкладки обновились. */
  const [reverts, setReverts] = useState(0);
  const [lightbox, setLightbox] = useState<{ src: string; model?: string } | null>(null);
  /** Модель чата грузится в видеокарту, пока ждём ответ (например, после рисования), — сколько процентов. */
  const [wakePct, setWakePct] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  /** «Пройти настройку заново» из настроек (первый раз настройку показывает сам статус 'setup'). */
  const [setupOpen, setSetupOpen] = useState(false);
  useEffect(() => {
    api.getAppInfo().then(setAppInfo, () => {});
  }, []);
  const updating = useUpdate().phase === 'restarting';
  /** Есть ли связь с помощником Synapane (у заглушки — всегда). */
  const [connected, setConnected] = useState(true);
  const [atBottom, setAtBottom] = useState(true);
  const narrow = useNarrow();
  /** Вкладки правой панели: артефакты, сайты агента (dev-сервер или файл папки), документы. */
  const [tabs, setTabsRaw] = useState<PaneTab[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const tabsRef = useRef<PaneTab[]>([]);
  const setTabs = useCallback((next: PaneTab[]) => {
    tabsRef.current = next;
    setTabsRaw(next);
  }, []);
  const tabSeq = useRef(0);
  /** Артефакты текущего чата — чтобы узнать цепочку версий, когда открываем вкладку. */
  const resolvedRef = useRef<Map<string, Artifact>>(new Map());
  const [panelClosing, setPanelClosing] = useState(false);
  /** Что было в правой панели до «скрыть» — «показать» вернёт это (в том же чате). */
  const lastPanel = useRef<{ chatId: string; tabs: PaneTab[]; active: string | null } | null>(null);
  const togglePanelRef = useRef<() => void>(() => {});
  const openToolRef = useRef<(kind: 'changes' | 'files') => void>(() => {});
  const closeTimer = useRef<number>(undefined);
  /** Одно и то же второй вкладкой не открываем: артефакт — по цепочке версий, сайт — по адресу, документ — по файлу. */
  const tabKey = useCallback((t: PaneTabInput) => {
    if (t.kind === 'site') return 'site:' + t.url;
    if (t.kind === 'doc') return 'doc:' + t.doc.folder + '/' + t.doc.file;
    if (t.kind === 'attached') return 'att:' + t.view.name + ':' + (t.view.folder ? t.view.files.length : (t.view.files[0].doc ?? t.view.files[0].text.length));
    if (t.kind === 'home') return 'home';
    if (t.kind === 'file') return 'file:' + t.folder + '/' + t.path.toLowerCase();
    if (t.kind !== 'artifact') return t.kind + ':' + t.folder;
    const k = artifactKey(t.ref.messageId, t.ref.start);
    return 'art:' + (resolvedRef.current.get(k)?.lineage ?? k);
  }, []);
  /** Открыть во вкладке: уже открытое — переключаемся на него (артефакт — на нужную версию). */
  const openTab = useCallback(
    (t: PaneTabInput) => {
      window.clearTimeout(closeTimer.current);
      setPanelClosing(false);
      const key = tabKey(t);
      const all = tabsRef.current;
      const opened = all.some((x) => tabKey(x) === key);
      // Выбрали на стартовом экране — открываем на его месте; уже открыто в другой вкладке — экран убираем
      const ts = opened && t.kind !== 'home' ? all.filter((x) => x.kind !== 'home') : all;
      const i = ts.findIndex((x) => (opened ? tabKey(x) === key : x.kind === 'home'));
      const id = i >= 0 ? ts[i].id : 'tab' + ++tabSeq.current;
      const tab = { ...t, id } as PaneTab;
      setTabs(i >= 0 ? ts.map((x, n) => (n === i ? tab : x)) : [...ts, tab]);
      setActiveTab(id);
    },
    [tabKey, setTabs],
  );
  const openAttached = useCallback((view: AttachedView) => openTab({ kind: 'attached', view }), [openTab]);
  /** null — закрыть все вкладки сразу (другой чат, новый чат). */
  const setOpenArtifact = useCallback(
    (ref: OpenArtifactRef | null) => {
      if (ref) return openTab({ kind: 'artifact', ref });
      window.clearTimeout(closeTimer.current);
      setPanelClosing(false);
      setTabs([]);
      setActiveTab(null);
      setPanelFull(false);
    },
    [openTab, setTabs],
  );
  /** Закрыть панель с анимацией сворачивания. */
  const closePanel = useCallback(() => {
    setPanelClosing(true);
    closeTimer.current = window.setTimeout(() => {
      setTabs([]);
      setActiveTab(null);
      setPanelClosing(false);
      setPanelFull(false);
    }, 120);
  }, [setTabs]);
  /** Закрыть вкладку; последняя — закрывает панель. */
  const closeTab = useCallback(
    (id: string) => {
      const ts = tabsRef.current;
      if (ts.length <= 1) return closePanel();
      const i = ts.findIndex((t) => t.id === id);
      const next = ts.filter((t) => t.id !== id);
      setTabs(next);
      setActiveTab((a) => (a === id ? next[Math.min(i, next.length - 1)].id : a));
    },
    [closePanel, setTabs],
  );
  const [artifactWidth, setArtifactWidth] = useState(() => Math.round(window.innerWidth * 0.42));
  /** Панель растянута на всю ширину — чат спрятан. */
  const [panelFull, setPanelFull] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  /** Ожидающие ответа карточки «Записать файл?»: id вызова → продолжить цикл агента. */
  const decisions = useRef(new Map<string, (ok: boolean) => void>());
  /**
   * Новые названия чатов (от модели или переименование), пока где-то идёт ответ: сохранение ответа
   * несёт старую копию чата и не должно затереть название.
   */
  const titles = useRef(new Map<string, { title: string; source: 'auto' | 'user' }>());
  /** Удалённые чаты: остановленный ответ не должен вернуть свой чат в список. */
  const deleted = useRef(new Set<string>());
  const withTitle = (c: StoredChat): StoredChat => {
    const t = titles.current.get(c.id);
    return t ? { ...c, title: t.title, titleSource: t.source } : c;
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  setNotify(settings.ui.notify);
  const localRef = useRef(local);
  localRef.current = local;
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const pickFiles = useCallback(() => fileInput.current?.click(), []);
  const pickFolder = useCallback(() => folderInput.current?.click(), []);

  // React не знает атрибут выбора папки — ставим вручную
  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '');
  });

  /** Уведомление справа вверху: свежее сверху, не больше трёх. Такое же ещё на экране — заменяет его. */
  const showToast = useCallback((text: string, kind: Note['kind'] = 'info') => {
    setNotes((a) => [{ id: uid(), text, kind }, ...a.filter((n) => n.text !== text)].slice(0, 3));
  }, []);
  // ---------- Ночной режим ----------
  const [night, setNight] = useState<NightState | null>(null);
  const nightRef = useRef(night);
  nightRef.current = night;
  const [nightOpen, setNightOpen] = useState(false);
  /** Компьютер скоро уснёт или работа закончена — окно показывается само. */
  const nightCalls = !!(night?.actAt || night?.doneAt);
  useEffect(() => {
    if (nightCalls) setNightOpen(true);
  }, [nightCalls]);
  useEffect(() => {
    if (night?.actAt) notify('Работа закончена', night.finish === 'sleep' ? 'Компьютер уснёт через минуту' : 'Компьютер выключится через минуту', 'night');
  }, [night?.actAt]);
  // Вкладку с такой пометкой браузер не усыпляет, даже если она долго не на виду
  useEffect(() => {
    if (!night?.on || !navigator.locks) return;
    let release = () => {};
    void navigator.locks.request('synapane-night', { mode: 'shared' }, () => new Promise<void>((r) => (release = r)));
    return () => release();
  }, [night?.on]);
  const doNight = async (q: NightRequest) => {
    try {
      const s = await api.night(q);
      setNight(s);
      if (s.failed?.length) showToast(`Не открылись: ${s.failed.join(', ')}`, 'error');
    } catch (e) {
      showToast((e as Error).message, 'error');
      api.getNight().then(setNight, () => {});
    }
  };
  const closeNote = useCallback((id: string) => setNotes((a) => a.filter((n) => n.id !== id)), []);
  /** Узнать статус модели заново (после перезапуска с другим размером памяти). */
  const pollStatus = useRef<() => void>(() => {});
  /** Модель перезапускается с новым файлом — показываем загрузку, как после мастера. */
  const modelSwitched = () => {
    setLocal({ state: 'loading', progress: 0, message: 'Запускаю модель…' });
    pollStatus.current();
  };

  // Внешний вид из настроек: шрифт, размер текста, ширина чата
  useEffect(() => {
    const d = document.documentElement.dataset;
    setFont('ui', settings.ui.uiFont);
    setFont('answer', settings.ui.chatFont);
    d.textSize = settings.ui.textSize;
    d.chatWidth = settings.ui.chatWidth;
  }, [settings.ui.uiFont, settings.ui.chatFont, settings.ui.textSize, settings.ui.chatWidth]);

  // Тема
  useEffect(() => {
    const t = settings.ui.theme;
    // Запомнить до следующего запуска: index.html поставит тему сразу, без вспышки тёмной
    localStorage.setItem('synapane.theme', t);
    const root = document.documentElement;
    const d = root.dataset;
    // Полоса заголовка окна — цвета темы. Нужна и при запуске, когда саму тему уже поставил index.html
    const paintTitle = () => document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg-app').trim());
    if (d.theme === t) return paintTitle();
    // Плавная смена ставит тему не сразу: к этому времени могли выбрать уже другую
    const set = () => {
      d.theme = themeRef.current;
      paintTitle();
    };
    // Плавная смена: браузер растворяет старую картинку в новой
    const vt = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
    if (vt && d.theme && !matchMedia('(prefers-reduced-motion: reduce)').matches) vt.call(document, set);
    else set();
  }, [settings.ui.theme]);

  // Ошибки здесь не роняют интерфейс: если помощник недоступен, об этом скажет плашка сверху
  const refreshProjects = useCallback(async () => {
    try {
      setProjects(await api.listProjects());
    } catch {
      /* нет связи */
    }
  }, []);
  const refreshChats = useCallback(async () => {
    try {
      setChats(await api.listChats());
    } catch {
      /* нет связи */
    }
    refreshProjects();
  }, [refreshProjects]);

  const activeProjectId = chat ? (chat.projectId ?? null) : draftProjectId;

  // Старые чаты с рабочей папкой, но без проекта — переносим в проект этой папки (один раз за запуск)
  const migrated = useRef(false);
  useEffect(() => {
    if (migrated.current || !chats.length) return;
    const loose = chats.filter((c) => c.folder && !c.projectId);
    migrated.current = true;
    if (!loose.length) return;
    (async () => {
      const list = [...(await api.listProjects())];
      for (const c of loose) {
        let pr = list.find((x) => x.folder?.toLowerCase() === c.folder!.toLowerCase());
        if (!pr) {
          const now = Date.now();
          const full: Project = { id: uid(), name: folderName(c.folder!), description: '', folder: c.folder, spaces: [spaceOf(c)], instructions: '', files: [], createdAt: now, updatedAt: now };
          await api.saveProject(full);
          pr = { id: full.id, name: full.name, description: '', folder: full.folder, spaces: full.spaces, chatCount: 0, updatedAt: now };
          list.push(pr);
        }
        const stored = await api.getChat(c.id);
        // updatedAt не трогаем — чат не должен «подняться» в списке от переноса
        if (stored) await api.saveChat({ ...stored, projectId: pr.id });
      }
      refreshChats();
    })().catch(() => {});
  }, [chats, refreshChats]);

  // ---------- Рабочая папка ----------
  const currentFolder = chat
    ? (chat.folder ?? (activeProject?.id === chat.projectId ? (activeProject?.folder ?? null) : null))
    : draftFolder;
  useEffect(() => void api.setOpenFolder(currentFolder).catch(() => {}), [currentFolder]);
  /** Правила проекта из AGENTS.md открытой папки: видны в окне «Контекст», модели уходят в каждом ответе. */
  const [projectRules, setProjectRules] = useState('');
  const rulesRoom = status.state === 'ready' ? status.contextSize : 8192;
  const loadRules = useCallback(async (folder: string, contextSize: number) => {
    const f = await api.readFile(folder, 'AGENTS.md').catch(() => null);
    const text = f?.kind === 'text' ? f.text.trim() : '';
    // Правила не должны съесть память маленькой модели: не больше седьмой части
    const max = Math.min(12_000, Math.round(contextSize / 2));
    return text && projectRulesNote(text.length > max ? text.slice(0, max) + '\n…(дальше в самом файле AGENTS.md)' : text);
  }, []);
  useEffect(() => {
    let off = false;
    setProjectRules('');
    if (currentFolder) void loadRules(currentFolder, rulesRoom).then((t) => !off && setProjectRules(t));
    return () => {
      off = true;
    };
  }, [currentFolder, rulesRoom, loadRules]);
  // Память выключают у чата; новый чат проекта берёт это от последнего чата в нём
  // Моделям по API память сама не уходит: её включают в чате отдельно
  const remembers = (c: StoredChat) => (c.space === 'api' ? !!c.memoryCloud : !c.memoryOff);
  /** Последний чат на компьютере в том же проекте: новый берёт у него память. */
  const sameProject = (c: ChatSummary) => c.projectId === draftProjectId && c.kind !== 'images' && spaceOf(c) === 'local';
  const memoryOn = chat
    ? remembers(chat)
    : draftMemory?.cloud === online
      ? draftMemory.on
      : !online && !(draftProjectId && chats.find(sameProject)?.memoryOff);
  const memoryFlag = (on: boolean) => (online ? { memoryCloud: on || undefined } : { memoryOff: on ? undefined : true });
  const setMemoryOn = (on: boolean) => {
    showToast(on ? 'Память в этом чате включена' : 'Память в этом чате выключена');
    if (!chat) return setDraftMemory({ on, cloud: online });
    const next: StoredChat = { ...chat, ...memoryFlag(on) };
    setChat(next);
    api.saveChat(next).then(refreshChats, () => {});
  };
  // ---------- Память модели у чата ----------
  // Чат помнит, с какой памятью в нём работали. Сейчас другая — над полем ввода предлагаем вернуть.
  const scaleKey = chat?.id ?? 'new:' + (draftProjectId ?? '');
  /** Ответили в этом чате; открыли его заново — спросим снова. */
  const [scaleAnswered, setScaleAnswered] = useState(false);
  /** Память поменяли в настройках, пока открыт этот чат: значит, для него. */
  const scalePicked = useRef(false);
  useEffect(() => {
    setScaleAnswered(false);
    scalePicked.current = false;
  }, [scaleKey]);
  const chatScale = chat ? chat.contextScale : draftProjectId ? chats.find(sameProject)?.contextScale : undefined;
  /** Чат отвечает с этой памятью — запоминаем её, если раньше не знали или её только что выбрали. */
  const withScale = (c: StoredChat): StoredChat => {
    if (c.space === 'api') return c;
    if (c.contextScale && !scalePicked.current) return c;
    scalePicked.current = false;
    return { ...c, contextScale: settingsRef.current.model.contextScale };
  };
  const keepScale = () => {
    setScaleAnswered(true);
    if (!chat) return;
    const next: StoredChat = { ...chat, contextScale: settings.model.contextScale };
    setChat(next);
    api.saveChat(next).then(refreshChats, () => {});
  };
  const clearMemory = async () => {
    try {
      await api.clearMemory();
      setFacts([]);
      chatFacts.current = null;
      showToast('Память очищена', 'ok');
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  };
  /**
   * Перенести чат в проект (или в «без проекта»). У проекта с папкой чат работает в его папке.
   * Новый, ещё не начатый чат — запоминаем до первого сообщения.
   */
  const setChatProject = useCallback(
    (projectId: string | null, folder?: string | null) => {
      const pr = projectId ? projects.find((x) => x.id === projectId) : undefined;
      const f = folder !== undefined ? folder : (pr?.folder ?? null);
      if (!chat) {
        setDraftProjectId(projectId);
        setDraftFolder(f);
        return;
      }
      const next: StoredChat = { ...chat, projectId: projectId ?? undefined, folder: f ?? undefined };
      setChat(next);
      api.saveChat(next).then(refreshChats, () => {});
    },
    [chat, projects, refreshChats],
  );
  /** Проект другого режима понадобился и в этом: папка одна, чаты у режимов свои. */
  const showProjectIn = useCallback(async (id: string, s: Space) => {
    const pr = await api.getProject(id);
    if (!pr || inSpace(pr, s)) return;
    await api.saveProject({ ...pr, spaces: [...(pr.spaces ?? ['local']), s] });
    setProjects(await api.listProjects());
  }, []);
  /** Проект этой папки: уже есть — его id, нет — создаём (название — имя папки). */
  const projectForFolder = useCallback(
    async (folder: string): Promise<string> => {
      const same = projects.find((x) => x.folder?.toLowerCase() === folder.toLowerCase());
      if (same) {
        await showProjectIn(same.id, space);
        return same.id;
      }
      const now = Date.now();
      const pr: Project = { id: uid(), name: folderName(folder), description: '', folder, spaces: [space], instructions: '', files: [], createdAt: now, updatedAt: now };
      await api.saveProject(pr);
      setProjects(await api.listProjects());
      return pr.id;
    },
    [projects, space, showProjectIn],
  );
  const pickWorkFolder = async () => {
    try {
      const p = await api.pickFolder();
      if (p) setChatProject(await projectForFolder(p), p);
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  };
  const createWorkFolder = async (name: string) => {
    const target = newFolderOpen;
    setNewFolderOpen(false);
    try {
      const p = await api.newFolder(name);
      const id = await projectForFolder(p);
      if (target === 'project') newChatInProject(id, p);
      else setChatProject(id, p);
      showToast(`Создана папка ${p}`, 'ok');
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  };
  useEffect(() => {
    let alive = true;
    if (!activeProjectId) setActiveProject(null);
    else api.getProject(activeProjectId).then((p) => alive && setActiveProject(p));
    return () => {
      alive = false;
    };
  }, [activeProjectId]);

  const updateSettings = useCallback((s: Settings) => {
    const was = settingsRef.current.model;
    const st = localRef.current;
    const asleep = st.state === 'ready' && !!st.asleep;
    const boosted = s.model.boost !== was.boost && !asleep;
    const restart = s.model.contextScale !== was.contextScale || boosted;
    setSettings(s);
    api.saveSettings(s).then(
      () => {
        // Поменяли память модели или ускорение — помощник перезапускает модель, показываем загрузку
        if (!restart) return;
        // В режиме «API» выгруженная модель так и остаётся выгруженной
        if (!asleep || s.ui.space === 'local') setLocal({ state: 'loading', progress: 0, message: 'Перезапускаю модель…' });
        pollStatus.current();
      },
      () => {},
    );
  }, []);
  // Помощнику есть что сказать после перезапуска (например, «не хватило видеопамяти»)
  const notice = local.state === 'ready' ? local.notice : undefined;
  useEffect(() => {
    if (!notice) return;
    showToast(notice);
    // Помощник мог сам вернуть обычный размер памяти — берём настройки заново
    api.getSettings().then((x) => setSettings(withDefaults(x)), () => {});
  }, [notice, showToast]);

  useEffect(() => {
    const v = justUpdated();
    if (v) showToast(`Synapane обновлён до ${v}`, 'ok');
  }, [showToast]);

  // ---------- Старт: статус модели, настройки, список чатов, связь с помощником ----------
  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const poll = async () => {
      window.clearTimeout(timer);
      const s = await api.getStatus();
      if (stop) return;
      setLocal(s);
      if (s.state === 'loading') timer = window.setTimeout(poll, 300);
    };
    pollStatus.current = poll;
    const loadData = () => {
      api
        .getSettings()
        .then((s) => {
          const full = withDefaults(s);
          setSettings(full);
          setSidebarWidth(full.ui.sideWidth);
        })
        .catch(() => {})
        .finally(() => setLoaded(true));
      api.getCloud().then(setCloud, () => setCloud((c) => c ?? { connections: [], models: [], current: null }));
      refreshChats();
      api.getNight().then(setNight, () => {});
    };
    poll();
    loadData();
    let was: boolean | null = null;
    const disconnect = api.keepAlive((ok) => {
      setConnected(ok);
      // Помощник перезапустили (например, ярлыком) — заново узнаём статус модели и данные
      if (ok && was === false) {
        poll();
        loadData();
      }
      was = ok;
    }, poll, setNight);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      disconnect();
    };
  }, [refreshChats]);

  // ---------- Вложения: картинки, файлы, папки ----------
  const contextSize = status.state === 'ready' ? status.contextSize : 0;
  const mergeRead = useCallback(
    (r: ReadResult) => {
      setAttachments((a) => ({ images: [...a.images, ...r.images], files: [...a.files, ...r.files] }));
      if (r.skipped.length) {
        const names = r.skipped.slice(0, 3).join(', ') + (r.skipped.length > 3 ? ` и ещё ${r.skipped.length - 3}` : '');
        showToast(`Не прикреплено: ${names}`, 'error');
        return;
      }
      // Большой документ может не влезть в память модели — говорим сразу, а не когда модель упадёт
      const big = r.files.find((f) => contextSize && f.text.length / 3.5 > contextSize * 0.6);
      if (big) {
        const k = Math.round(big.text.length / 3.5 / 1000);
        showToast(`«${big.name}» большой: около ${k} тыс. токенов из ${Math.round(contextSize / 1000)} тыс., может не поместиться в контекст`);
      }
    },
    [showToast, contextSize],
  );
  /** Открыта страница «Изображения»: картинки берёт она — для правки. */
  const imagesAttach = useRef<((f: File[]) => void) | null>(null);
  const addFiles = useCallback(
    async (files: File[]) => {
      if (!imagesAttach.current) return mergeRead(await readFiles(files, api.keepDoc));
      const imgs = files.filter((f) => f.type.startsWith('image/'));
      if (imgs.length) imagesAttach.current(imgs);
      if (imgs.length < files.length) showToast('Здесь можно прикрепить только картинки', 'error');
    },
    [mergeRead, showToast],
  );
  const addFolder = useCallback(
    async (list: PathFile[]) => {
      if (!list.length) return;
      const r = await readFolder(list, api.keepDoc);
      if (!r.files.length) showToast(`В папке «${r.folder}» нет подходящих текстовых файлов`);
      mergeRead(r);
    },
    [mergeRead, showToast],
  );

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = async (e: DragEvent) => {
      if (!hasFiles(e) || !e.dataTransfer) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      // Бросили на «Модели» или «Расходы» — файлы лягут в чат, показываем его
      if (!imagesAttach.current) setView('chat');
      // Папки и файлы разбираем отдельно
      const items = [...e.dataTransfer.items];
      const entries = items.map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
      const dirs = entries.filter((x) => x.isDirectory);
      const plain = [...e.dataTransfer.files].filter((f) => !dirs.some((d) => d.name === f.name));
      if (plain.length) addFiles(plain);
      for (const d of dirs) addFolder(await walkEntry(d));
    };
    const paste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) addFiles(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, [addFiles, addFolder]);

  // ---------- Прокрутка: держимся внизу, пока пользователь сам не прокрутил вверх ----------
  const scrollToBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };
  const lastScrollTop = useRef(0);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = updateStick(el, lastScrollTop, stickRef);
    setAtBottom(dist < 80);
  };
  // Открыли блок, пока чат держится внизу: он остаётся под рукой, а не улетает вверх с каждым новым словом
  const onExpand = (e: React.MouseEvent) => {
    if (!(e.target as Element).closest('[aria-expanded]')) return;
    stickRef.current = false;
    // Закрыли обратно и конец чата снова виден — держимся его, как раньше
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el && el.scrollHeight - el.scrollTop - el.clientHeight <= 4) stickRef.current = true;
    });
  };
  // Экран загрузки модели закрывает чат целиком: после него тоже встаём вниз
  const covered = status.state !== 'ready';
  useLayoutEffect(() => {
    stickRef.current = true;
    setAtBottom(true);
    scrollToBottom();
  }, [chat?.id, view, covered]);
  useLayoutEffect(() => {
    if (stickRef.current) scrollToBottom();
  }, [chat]);
  // Открыли панель или сузили окно: текст стал выше, конец ответа не должен уйти под поле ввода
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => stickRef.current && scrollToBottom());
    ro.observe(el);
    return () => ro.disconnect();
  }, [chat?.id, view, covered]);

  // Ждём ответ, а модель чата выгружена (после рисования) — помощник грузит её; показываем ход в самом ответе,
  // а не экраном загрузки на всё окно. Статус спрашиваем сами, общий статус окна не трогаем.
  const streamingId = live?.streaming ? live.id : null;
  useEffect(() => {
    if (!streamingId || online) return setWakePct(null);
    let stopped = false;
    const t = window.setInterval(async () => {
      const s = await api.getStatus().catch(() => null);
      if (stopped) return;
      setWakePct(s?.state === 'loading' ? Math.round((s.progress ?? 0) * 100) : null);
      // Модель проснулась сама (агент продолжил работу) — окно больше не считает её выгруженной
      if (s?.state === 'ready' && !s.asleep) setLocal((old) => (old.state === 'ready' && old.asleep ? s : old));
    }, 800);
    return () => {
      stopped = true;
      window.clearInterval(t);
      setWakePct(null);
    };
  }, [streamingId, online]);

  // ---------- Отправка и стриминг ----------
  const stop = useCallback(() => abortRef.current?.abort(), []);
  /** Ответ, который сейчас показываем: ушли из чата — он дописывается в свой чат и окно больше не трогает. */
  const run = useRef<object | null>(null);
  /** Растёт с каждым переходом: чат, который открывали раньше, но загрузился позже, уже не нужен. */
  const opening = useRef(0);
  const leaveChat = useCallback(() => {
    opening.current++;
    run.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    queueRef.current = [];
    setQueued([]);
    setLive(null);
    setCompacting(null);
  }, []);
  /** Куда уходит разговор, решает сам чат: в интернет — только чат по API и только своей модели. */
  const ask = (c: StoredChat, req: ChatCompletionRequest, signal: AbortSignal, answer = false) => {
    if (c.space !== 'api') return api.chatCompletions(req, signal, { answer });
    const m = cloudModel(c.model);
    if (!m) throw new Error('Сначала включите модель на странице «Модели».');
    return api.chatCompletions(req, signal, { cloud: m.id });
  };

  /**
   * Сжать разговор: модель кратко пересказывает всё, что видит сейчас, и дальше получает пересказ
   * вместо старых сообщений (сами сообщения остаются на экране). pending — сообщение, которое ждёт
   * отправки: его видно в чате, пока идёт сжатие. 'stopped' — нажали «стоп».
   */
  const compactChat = async (c: StoredChat, pending?: StoredMessage): Promise<StoredChat | null | 'stopped'> => {
    if (status.state !== 'ready') return null;
    const prev = activeCompact(c);
    const toSummarize = visibleMessages(c.messages, prev);
    if (!toSummarize.length) return null;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setCompacting({ before: pending?.id });
    stickRef.current = true;
    if (pending) setChat({ ...c, messages: [...c.messages, pending] });
    try {
      // Сколько текста влезет в память модели с запасом на сам пересказ (~3 символа на токен)
      const maxChars = Math.max(4000, Math.round((status.contextSize - 2500) * 3));
      const stream = await ask(
        c,
        {
          messages: compactRequest(toSummarize, prev, maxChars),
          stream: true,
          chat_template_kwargs: { enable_thinking: false },
          temperature: 0.3,
          max_tokens: 1500,
        },
        ctrl.signal,
      );
      let summary = '';
      for await (const ch of readChunks(stream)) summary += ch.choices[0]?.delta?.content ?? '';
      summary = summary.trim();
      if (!summary) throw new Error('модель вернула пустой пересказ');
      const now = Date.now();
      const next: StoredChat = {
        ...c,
        updatedAt: now,
        compact: { upTo: c.messages[c.messages.length - 1].id, summary, count: (prev?.count ?? 0) + toSummarize.length, createdAt: now },
      };
      setChat(pending ? { ...next, messages: [...next.messages, pending] } : next);
      await api.saveChat(next).catch(() => {});
      return next;
    } catch (e) {
      if (ctrl.signal.aborted) return 'stopped';
      showToast('Не удалось сжать контекст: ' + (e as Error).message, 'error');
      return null;
    } finally {
      if (abortRef.current === ctrl) {
        abortRef.current = null;
        setCompacting(null);
      }
    }
  };

  /** Документ из строки действия — в панель справа. */
  const openDocRun = (run: ToolRun) => {
    if (!run.info?.file || !run.info.folder) return;
    openTab({ kind: 'doc', doc: { tool: run.name, args: parseArgs(run.arguments), file: run.info.file, folder: run.info.folder } });
  };

  // «Освободить видеокарту»: модель выгружается, окно продолжает работать
  const unloadModel = useCallback(async () => {
    try {
      await api.unloadModel();
      setLocal((s) => (s.state === 'ready' ? { ...s, asleep: true } : s));
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  }, [showToast]);
  // Загрузить выгруженную модель снова — показываем экран загрузки, пока она не готова
  const wakeModel = useCallback(async () => {
    await api.wakeModel().catch(() => {});
    setLocal({ state: 'loading', progress: 0, message: 'Загружаю модель в видеокарту…' });
    pollStatus.current();
  }, []);

  /** Модель умеет сама записывать в память (вызывать инструменты). */
  const canRemember = status.state === 'ready' && !status.noTools;
  const memoryText = memoryOn ? (facts.length ? memoryNote(facts) : '') + (canRemember ? JSON.stringify(MEMORY_TOOL) : '') : '';
  /** Правила и инструменты интернета: тоже занимают контекст. */
  const webNow = settings.chat[online ? 'webApi' : 'web'];
  const webText = webNow && canRemember ? webNote() + JSON.stringify(WEB_TOOLS) : '';

  const send = async (text: string) => {
    if (online && !cloudModel(chat?.model)) {
      setPrefill({ text, n: Date.now() });
      return showToast('Сначала выберите модель');
    }
    askNotify();
    // Модель выгружена — сначала загружаем её; сообщение уйдёт, как только она будет готова
    if (status.state === 'ready' && status.asleep) void wakeModel();
    const now = Date.now();
    const userMsg: StoredMessage = {
      id: uid(),
      role: 'user',
      content: text,
      images: attachments.images.length ? attachments.images : undefined,
      files: attachments.files.length ? attachments.files : undefined,
      createdAt: now,
    };
    setAttachments(NO_ATTACHMENTS);
    const fallback = attachments.files[0]?.folder ?? attachments.files[0]?.name ?? (attachments.images.length ? 'Картинка' : undefined);
    const base: StoredChat = chat ?? {
      id: uid(),
      title: makeTitle(text, fallback),
      projectId: draftProjectId ?? undefined,
      folder: draftFolder ?? undefined,
      ...(online ? { space: 'api' as const } : {}),
      ...memoryFlag(memoryOn),
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    setView('chat');
    let ready = base;
    // Память модели почти заполнена — сначала сжимаем разговор (если это включено)
    if (settingsRef.current.chat.autoCompact && status.state === 'ready') {
      const compact = activeCompact(base);
      const parts = contextBreakdown({
        rules: (base.folder ? agentRules(folderName(base.folder)) + JSON.stringify(CODE_TOOLS) : ARTIFACT_RULES) + webText,
        project: base.folder ? projectRules : '',
        profile: settings.profile.instructions,
        memory: memoryText,
        summary: compact?.summary,
        messages: [...visibleMessages(base.messages, compact), userMsg],
        draft: NO_ATTACHMENTS,
      }).parts;
      const used = parts.reduce((s, x) => s + x.tokens, 0);
      if (used > status.contextSize * AUTO_COMPACT_AT && visibleMessages(base.messages, compact).length >= 2) {
        const done = await compactChat(base, userMsg);
        if (done === 'stopped') {
          // Нажали «стоп» во время сжатия — сообщение не отправляем, возвращаем его в чат как было
          setChat((prev) => (prev?.id !== base.id ? prev : base.messages.length ? base : null));
          return;
        }
        if (done) ready = done;
      }
    }
    await generate({ ...ready, updatedAt: now, messages: [...ready.messages, userMsg] });
  };

  /** Повторить последний ответ модели. */
  const regenerate = async () => {
    if (!chat || live) return;
    const msgs = chat.messages;
    const last = msgs[msgs.length - 1];
    if (last?.role !== 'assistant') return;
    // Старый ответ не пропадает: он становится одним из вариантов
    const versions = allVersions(last);
    await generate({ ...chat, updatedAt: Date.now(), messages: msgs.slice(0, -1) }, { versions, versionIdx: versions.length });
  };

  /** «Продолжить» под прерванным ответом: работа идёт дальше в том же ответе, сделанное остаётся. */
  const resume = async () => {
    if (!chat || live) return;
    const last = chat.messages[chat.messages.length - 1];
    if (last?.role !== 'assistant') return;
    if (online && !cloudModel(chat.model)) return showToast('Сначала выберите модель');
    // Контекст заполнен: сжать можно только законченный ответ, поэтому продолжаем новым
    if (last.cut === 'full') return send('Продолжай');
    askNotify();
    if (status.state === 'ready' && status.asleep) void wakeModel();
    await generate(
      { ...chat, updatedAt: Date.now(), messages: chat.messages.slice(0, -1) },
      { ...last, stopped: undefined, cut: undefined, reasoning: undefined, reasoningMs: undefined, resumed: true },
    );
  };

  /** Стрелки ‹ 1 / 2 ›: показать другой вариант ответа. */
  const pickVersion = async (id: string, j: number) => {
    if (!chat || live) return;
    const next = { ...chat, messages: chat.messages.map((m) => (m.id === id ? switchVersion(m, j) : m)) };
    setChat(next);
    await api.saveChat(next);
  };

  /** Изменить своё сообщение: всё после него убирается, модель отвечает заново. */
  /** «Откатить изменения»: помощник возвращает файлы, как были до ответа агента. */
  const undoAnswer = async (id: string) => {
    setConfirmUndo(null);
    if (!chat) return;
    try {
      const r = await api.undoTurn(id);
      const next = { ...chat, messages: chat.messages.map((m) => (m.id === id ? { ...m, undone: true } : m)) };
      setChat(next);
      await api.saveChat(next);
      showToast(
        r.failed.length
          ? `Вернул ${r.restored.length}, не получилось: ${r.failed.join(', ')}`
          : r.restored.length
            ? `Вернул как было: ${plural(r.restored.length, 'изменение', 'изменения', 'изменений')}`
            : 'Откатывать нечего — изменений не нашлось',
        r.failed.length ? 'error' : r.restored.length ? 'ok' : 'info',
      );
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  };

  /** Вкладка «Изменения»: вернуть файл или все файлы, какими были до работы агента в этом чате. */
  const revertFiles = async (folder: string, path: string | null) => {
    setConfirmRevert(null);
    try {
      const r = await api.revertChanges(folder, chatTurns(chat), path ?? undefined);
      showToast(
        r.failed.length
          ? `Не получилось вернуть: ${r.failed.join(', ')}`
          : path
            ? `Вернул как было: ${path}`
            : `Вернул как было: ${plural(r.restored.length, 'файл', 'файла', 'файлов')}`,
        r.failed.length ? 'error' : 'ok',
      );
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
    setReverts((n) => n + 1);
  };

  /** Включить «Полный доступ» агенту — только после «Да, включить». Остальное — сразу. */
  const changeSettings = (s: Settings) => {
    if (s.model.contextScale !== settingsRef.current.model.contextScale) {
      setSettingsTab('model'); // после перезапуска модели настройки откроются там же
      scalePicked.current = true;
      setScaleAnswered(true);
    }
    if (s.model.boost !== settingsRef.current.model.boost) setSettingsTab('model');
    if (s.agent.mode === 'full' && settingsRef.current.agent.mode !== 'full') setPendingFull(s);
    else updateSettings(s);
  };

  const editMessage = async (id: string, text: string) => {
    if (!chat || live) return;
    const idx = chat.messages.findIndex((m) => m.id === id);
    if (idx === -1) return;
    const edited = { ...chat.messages[idx], content: text };
    await generate({ ...chat, updatedAt: Date.now(), messages: [...chat.messages.slice(0, idx), edited] });
  };

  /**
   * Модель попросила нарисовать картинку (draw_image): рисуем, по ходу показываем этап и шаги.
   * Модель чата на это время выгружается — следующий запрос к ней загрузит её обратно.
   */
  const drawForModel = async (call: ToolRun, signal: AbortSignal, onInfo: (info: ToolRun['info']) => void): Promise<Partial<ToolRun>> => {
    const a = parseArgs(call.arguments);
    const shape = a.shape === 'portrait' || a.shape === 'landscape' ? a.shape : 'square';
    try {
      const id = await api.drawImage(String(a.prompt ?? ''), shape);
      const cancel = () => void api.cancelImageJob(id).catch(() => {});
      signal.addEventListener('abort', cancel, { once: true });
      try {
        for (;;) {
          await new Promise((r) => setTimeout(r, 500));
          const j = await api.getImageJob(id);
          if (j.state === 'running') {
            onInfo({ stage: j.stage, step: j.step, steps: j.steps });
            continue;
          }
          if (j.state === 'done' && j.image)
            return {
              status: 'done',
              info: { image: j.image.id, imageModel: j.image.model },
              output: 'Картинка готова, пользователь её уже видит. Не вставляй её в ответ и не описывай подробно: одной-двумя фразами скажи, что нарисовал.',
            };
          if (j.state === 'cancelled' || signal.aborted) return { status: 'stopped' };
          return { status: 'error', output: j.error ?? 'Не удалось нарисовать.' };
        }
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    } catch (e) {
      return signal.aborted ? { status: 'stopped' } : { status: 'error', output: (e as Error).message };
    }
  };

  /**
   * Запросить у модели ответ на последнее сообщение чата и показать его по ходу.
   * Если к чату привязана рабочая папка — это цикл агента: модель вызывает инструменты,
   * мы их выполняем и отдаём результат, пока модель не ответит текстом (или не нажали «стоп»).
   */
  const generate = async (from: StoredChat, base: Partial<StoredMessage> = {}) => {
    const me = {};
    run.current = me;
    const mine = () => run.current === me;
    let working = withScale(from);
    if (working.space === 'api') working = { ...working, model: cloudModel(working.model)?.id ?? working.model };
    let asst: StoredMessage = { ...base, id: base.id ?? uid(), role: 'assistant', content: '', createdAt: base.createdAt ?? Date.now() };
    // Помним все ответы агента: заменённый или удалённый ответ тоже мог поменять файлы
    if (working.folder) working = { ...working, turns: [...new Set([...chatTurns(working), asst.id])] };
    const lastText = [...working.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    if (working.folder && !asst.tasks && !tasksIn(asst.steps ?? []).length) {
      const tasks = carriedTasks(working.messages);
      if (tasks.length) asst = { ...asst, tasks, resumed: asst.resumed || wantsMore(lastText) || undefined };
    }
    // Продолжаем прерванный ответ — его время, токены и цена складываются с новыми
    const startedAt = performance.now() - (base.stats?.durationMs ?? 0);
    let autoOpened = false;
    let failed = false;
    /** Ответ уже готов, спрашиваем модель только про неотмеченные задачи. */
    let held = false;
    /** Остановились не потому, что закончили: нужно «продолжай». */
    let unfinished = false;
    const folder = working.folder;

    /** Показать чат, если он открыт. Окно пустое — значит, это новый чат или из этого уже ушли. */
    const put = (c: StoredChat) => setChat((prev) => (prev ? prev.id === c.id : mine()) ? withTitle(c) : prev);
    /** Чат с ответом, какой он сейчас. */
    const now = (): StoredChat => withTitle({ ...working, updatedAt: Date.now(), messages: [...working.messages, asst] });
    let named = false;
    const show = (m: StoredMessage) => put({ ...working, messages: [...working.messages, m] });
    const setMyLive: typeof setLive = (l) => mine() && setLive(l);

    stickRef.current = true;
    show(asst);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setMyLive({ id: asst.id, since: startedAt, streaming: true, thinking: false });

    // Новые картинки отдаём помощнику один раз, дальше чат носит только ссылки на них
    if (working.messages.some((m) => m.images?.some((x) => x.startsWith('data:')))) {
      const keep = (x: string) => (x.startsWith('data:') ? api.keepImage(x).catch(() => x) : x);
      const messages = await Promise.all(working.messages.map(async (m) => (m.images ? { ...m, images: await Promise.all(m.images.map(keep)) } : m)));
      working = { ...working, messages };
    }
    // Не ждём сохранения: если помощник недоступен, ошибку покажет сам ответ ниже
    api.saveChat(working).then(refreshChats, () => {});

    let tokens = 0;
    let predicted = base.stats?.tokens ?? 0;
    /** Сколько стоили все шаги ответа (модель по API). */
    let cost = base.stats?.cost ?? 0;
    let firstTokenAt = 0;
    let reasoningStart = 0;
    let timings: { predicted_n: number; predicted_per_second: number; prompt_n: number; cache_n?: number } | undefined;

    /** Скорость, время и цена к этой минуте. */
    const statsNow = (): StoredMessage['stats'] => {
      const model = status.state === 'ready' ? status.model : undefined;
      const spent = { durationMs: performance.now() - startedAt, ...(cost ? { cost } : {}) };
      if (timings)
        return {
          model,
          tokens: predicted || timings.predicted_n,
          tokensPerSecond: timings.predicted_per_second,
          promptTokens: (timings.cache_n ?? 0) + timings.prompt_n,
          ...spent,
        };
      const elapsed = firstTokenAt ? (performance.now() - firstTokenAt) / 1000 : 0;
      return tokens > 1 && elapsed > 0 ? { model, tokens, tokensPerSecond: (tokens - 1) / elapsed, ...spent } : undefined;
    };

    /** Список задач: выполнять нечего, карточка в чате берёт его из самого вызова. */
    const showTasks = (args: string): ToolResult => {
      const list = parseTasks(args);
      const before = tasksIn(asst.steps ?? [], asst.tasks);
      if (!list.length && before.length && clearsTasks(args)) return { ok: true, output: 'Список убран.' };
      return list.length ? { ok: true, output: tasksOutput(mergeTasks(before, list)) } : { ok: false, output: 'Список пустой. Нужно tasks: [{"text": "…", "status": "todo"}].' };
    };
    /** Поменять один вызов инструмента в последнем шаге. */
    const patchCall = (id: string, patch: Partial<ToolRun>) => {
      const steps = [...(asst.steps ?? [])];
      const last = steps[steps.length - 1];
      steps[steps.length - 1] = { ...last, calls: last.calls.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
      asst = { ...asst, steps };
      show(asst);
    };
    /** Ждём «Записать» / «Не записывать»; «стоп» — тоже ответ. 'night' — ночью никто не ответил. */
    const askUser = (id: string) =>
      new Promise<boolean | 'night' | null>((resolve) => {
        if (ctrl.signal.aborted) return resolve(null);
        const onAbort = () => {
          decisions.current.delete(id);
          window.clearInterval(night);
          resolve(null);
        };
        ctrl.signal.addEventListener('abort', onAbort, { once: true });
        const answer = (ok: boolean | 'night') => {
          decisions.current.delete(id);
          ctrl.signal.removeEventListener('abort', onAbort);
          window.clearInterval(night);
          resolve(ok);
        };
        decisions.current.set(id, answer);
        const asked = Date.now();
        const night = window.setInterval(() => {
          const n = nightRef.current;
          if (n?.on && Date.now() - Math.max(asked, n.since ?? 0) > NIGHT_WAIT_MS) answer('night');
        }, 5000);
      });

    try {
      // Одно системное сообщение: правила (артефактов или рабочей папки) + пожелания + проект + текущая версия артефакта
      // Сжатый разговор: старые сообщения модель видит только пересказом. Пересказ действует,
      // только если пересказанное сообщение раньше нового (правка своего сообщения его отменяет).
      // После сжатия разговор и так читается заново — берём свежую память
      const factsKey = `${working.id}|${working.compact?.createdAt ?? 0}`;
      if (remembers(working) && chatFacts.current?.key !== factsKey) {
        const fresh = await api.getMemory().catch(() => []);
        chatFacts.current = { key: factsKey, facts: fresh };
        setFacts(fresh);
      }
      const known = remembers(working) ? (chatFacts.current?.facts ?? []) : [];
      const webOn = settingsRef.current.chat[spaceOf(working) === 'api' ? 'webApi' : 'web'] && canRemember;
      const rules = folder ? await loadRules(folder, status.state === 'ready' ? status.contextSize : 8192) : '';
      if (folder && mine()) setProjectRules(rules);
      let modelMessages: StoredMessage[] = [];
      let system: { role: 'system'; content: string }[] = [];
      /** Системное сообщение и видимая часть разговора — заново после сжатия посреди ответа. */
      const prepare = () => {
        let compact = activeCompact(working);
        if (compact && working.messages.findIndex((m) => m.id === compact!.upTo) >= working.messages.length - 1) compact = undefined;
        const artifacts = resolveArtifacts(working.messages);
        const latest = folder ? null : latestArtifact(artifacts);
        // Артефакт мог остаться в пересказанной части — тогда даём модели его текущий код
        const latestMsgId = latest ? [...artifacts].find(([, a]) => a === latest)?.[0].split(':')[0] : undefined;
        const artifactHidden = !!compact && !!latest && !visibleMessages(working.messages, compact).some((m) => m.id === latestMsgId);
        const systemParts = [
          // Имя остаётся на компьютере: моделям по API его не отправляем
          status.state === 'ready' && identityNote(status.model, status.cloud, status.cloud ? undefined : settings.profile.name.trim()),
          folder ? agentRules(folderName(folder)) : ARTIFACT_RULES,
          rules,
          webOn && webNote(),
          settings.profile.instructions.trim() && `Пожелания пользователя:\n${settings.profile.instructions.trim()}`,
          known.length > 0 && memoryNote(known),
          compact && summaryNote(compact.summary),
          latest && (latest.kind === 'edit' || artifactHidden) && currentArtifactNote(latest),
        ].filter((x): x is string => !!x);
        modelMessages = visibleMessages(working.messages, compact);
        system = systemParts.length ? [{ role: 'system' as const, content: systemParts.join('\n\n') }] : [];
      };
      prepare();
      const lastUser = lastText;
      // Документы (их описания длинные) даём модели, только когда о них речь — и в обычном чате, и в папке
      const docsWanted = WANTS_DOC.test(lastUser) || working.messages.some((m) => m.steps?.some((st) => st.calls.some((c) => DOC_TOOL_NAMES.has(c.name))));
      // Картинки: модель для них скачана и о картинке речь (или в этом чате уже рисовали — уточняют)
      const imagesWanted =
        !!settingsRef.current.images.model &&
        (WANTS_IMAGE.test(lastUser) || working.messages.some((m) => m.steps?.some((st) => st.calls.some((c) => c.name === DRAW))));
      const baseTools = folder ? (docsWanted ? AGENT_TOOLS : CODE_TOOLS) : docsWanted ? DOC_TOOLS : [];
      const tools = [...baseTools, ...(webOn ? WEB_TOOLS : []), ...(imagesWanted ? [IMAGE_TOOL] : []), ...(remembers(working) && canRemember ? [MEMORY_TOOL] : [])];
      /** Папка для документов обычного чата — узнаём у помощника при первом документе. */
      let docsDir: string | undefined;
      /** Сколько токенов занял прошлый запрос с ответом (точно, от llama-server). */
      let lastUsed = base.stats?.promptTokens ?? 0;
      /**
       * Память почти кончилась посреди ответа — сжимаем по ступеням:
       * 1 — тексты старых шагов этого ответа прячем (последние 2 шага целиком, модель перечитает файлы);
       * затем пересказываем разговор до этого ответа (если он есть);
       * 2 — старые шаги одной строкой, целиком только последний; не хватило и этого — останавливаемся.
       */
      let tight = 0;
      let retold = false;
      // Защита от зацикливания: одинаковые действия без изменений файлов между ними и ошибки подряд
      let changes = 0;
      const repeats = new Map<string, number>();
      /** Сколько было настоящих действий: одинаковый список после новой работы — не зацикливание. */
      let acts = 0;
      let errorsInRow = 0;
      let stuck = '';
      let maxSteps = MAX_AGENT_STEPS;
      /*
       * Защита от переписывания: в чате уже есть артефакт, а модель начала писать его заново целиком.
       * Останавливаем её на первых строках и просим только правку (начало блока edit уже вписано).
       */
      const guarded = folder ? null : latestArtifact(resolveArtifacts(working.messages));
      // Начало ответа за модель по API не напишешь: многие такое не принимают
      let guardDone = working.space === 'api' || !guarded || REWRITE_WANTED.test(lastUser);
      let rewriteAt = -1;
      let forceEdit = false;
      /** Что модель написала на вопрос про неотмеченные задачи. */
      let said = '';
      /** Модель уже присылала пустой ответ: второй раз не просим. */
      let blank = false;
      let blankAt = -1;
      /** Сколько задач было отмечено в прошлый раз: спрашиваем снова, только если дело движется. */
      let marked = -1;

      for (let step = 0; ; step++) {
        // Долгая работа агента: между шагами память может кончиться — сжимаем, не дожидаясь нового сообщения
        if (!held && settingsRef.current.chat.autoCompact && status.state === 'ready' && lastUsed) {
          const fresh = (asst.steps?.at(-1)?.calls ?? []).reduce((n, c) => n + (c.output?.length ?? 0), 0) / 3;
          if (lastUsed + fresh > status.contextSize * AUTO_COMPACT_AT) {
            if (!tight) tight = 1;
            else if (!retold && visibleMessages(working.messages, activeCompact(working)).length >= 2) {
              // Уже прятали старые шаги, а места всё равно мало — пересказываем разговор до этого ответа
              retold = true;
              const r = await compactChat(working);
              if (mine()) abortRef.current = ctrl;
              else ctrl.abort();
              if (r === 'stopped' || ctrl.signal.aborted) throw new DOMException('Остановлено', 'AbortError');
              if (r) {
                working = r;
                prepare();
              }
              show(asst);
            } else if (tight < 2) tight = 2;
            else {
              // Сжимать больше нечего: останавливаемся, а «продолжай» начнёт новый ответ — его уже можно будет пересказать
              unfinished = true;
              asst = { ...asst, cut: 'full', content: '*Контекст заполнился посреди работы. Напишите «продолжай» — разговор сожмётся, и я продолжу.*' };
              break;
            }
          }
        }
        // Сам ответ (с уже сделанными шагами) тоже уходит модели — она видит результаты инструментов
        const mineNow = asst.steps?.length || held ? [asst] : [];
        const past = toApiMessages(modelMessages);
        // Список из прошлого ответа: модель узнаёт о нём вместе с новым сообщением
        const lastMsg = past.at(-1);
        if (asst.tasks?.length && lastMsg?.role === 'user') {
          const { content } = lastMsg;
          const note = carriedNote(asst.tasks);
          past[past.length - 1] = { ...lastMsg, content: typeof content === 'string' ? content + note : [...content, { type: 'text', text: note }] };
        }
        // Своя отмена у каждого запроса: защита от переписывания обрывает только его, а не весь ответ
        const roundCtrl = new AbortController();
        const relay = () => roundCtrl.abort();
        ctrl.signal.addEventListener('abort', relay, { once: true });
        const sys = forceEdit && system.length ? [{ role: 'system' as const, content: system[0].content + '\n\n' + NO_REWRITE_NOTE }] : system;
        const stream = await ask(
          working,
          {
            messages: [
              ...sys,
              ...past,
              ...toApiMessages(mineNow, asst.id, tight === 2 ? 1 : tight ? 2 : undefined, tight === 2),
              ...(held ? [{ role: 'user' as const, content: unmarkedNote(shownTasks(asst)) }] : []),
              // После сообщения человека второе подряд нельзя, там просто повторяем запрос
              ...(blank && blankAt === step && asst.steps?.length ? [{ role: 'user' as const, content: '(От Synapane: ответ пришёл пустым. Есть что делать дальше — делай, закончил — напиши об этом коротко.)' }] : []),
              // Начало ответа уже написано за модель — она только дописывает замены
              ...(forceEdit ? [{ role: 'assistant' as const, content: asst.content }] : []),
            ],
            stream: true,
            // В проекте — файлы и терминал (и документы, когда о них речь); в обычном чате — только документы и только когда о них речь
            // Память — в любом чате, если включена. Начатое за модель (forceEdit) она дописывает без инструментов
            ...(tools.length && !forceEdit ? { tools, parallel_tool_calls: true } : {}),
            // Дописывание начатого ответа llama-server не совмещает с размышлениями
            chat_template_kwargs: { enable_thinking: !forceEdit && settings.chat.reasoning !== 'off' },
            ...(forceEdit ? {} : reasoningBudget(settings.chat.reasoning)),
            temperature: settings.chat.temperature,
            ...(settings.chat.maxTokens ? { max_tokens: settings.chat.maxTokens } : {}),
          },
          roundCtrl.signal,
          step === 0 && !forceEdit,
        );
        /** Вызовы инструментов приходят кусочками — собираем по номеру. */
        const calls: ToolRun[] = [];
        let roundPredicted = 0;
        // Токены приходят чаще, чем нужно глазу, — перерисовываем не каждый, а раз в 40 мс
        let paintTimer = 0;
        let paintedAt = 0;
        const paint = () => {
          paintTimer = 0;
          paintedAt = performance.now();
          const elapsed = (paintedAt - firstTokenAt) / 1000;
          show(asst);
          setMyLive({
            id: asst.id,
            // Одни слова — время размышлений, с действиями — время всей работы
            since: asst.steps?.length || asst.draftCalls ? startedAt : reasoningStart || startedAt,
            streaming: true,
            thinking: !!asst.reasoning && !asst.content && !asst.draftCalls,
            liveTps: tokens > 3 && elapsed > 0 ? (tokens - 1) / elapsed : undefined,
          });
        };
        try {
          for await (const c of readChunks(stream)) {
            // Название просим вместе с первым словом: ответ оно не задерживает, а чат сразу в списке под своим именем
            if (!named) {
              named = true;
              void nameChat(now);
            }
            const d = c.choices[0]?.delta;
            const t = performance.now();
            if (held) {
              said += d?.content ?? '';
              if (d?.content || d?.reasoning_content) tokens++;
            } else if (d?.reasoning_content) {
              if (!reasoningStart) reasoningStart = t;
              asst = { ...asst, reasoning: (asst.reasoning ?? '') + d.reasoning_content };
              tokens++;
            }
            if (d?.content && !held) {
              if (asst.reasoning && asst.reasoningMs === undefined) asst = { ...asst, reasoningMs: t - reasoningStart };
              asst = { ...asst, content: asst.content + d.content };
              if (!guardDone && !asst.steps?.length) {
                const full = extractArtifacts(asst.content).find((x) => x.kind === 'full');
                const same = full && looksLikeRewrite(guarded!, full.code, full.lang, full.closed);
                if (same != null) guardDone = true;
                if (same) {
                  rewriteAt = full.start;
                  break;
                }
              }
              // Модель начала писать артефакт — сразу открываем панель
              if (!autoOpened && !folder) {
                const first = extractArtifacts(asst.content)[0];
                if (first && mine()) {
                  autoOpened = true;
                  setOpenArtifact({ messageId: asst.id, start: first.start });
                }
              }
              tokens++;
            }
            for (const tc of d?.tool_calls ?? []) {
              if (asst.reasoning && asst.reasoningMs === undefined) asst = { ...asst, reasoningMs: t - reasoningStart };
              const cur = calls[tc.index] ?? { id: '', name: '', arguments: '', status: 'running' as const };
              calls[tc.index] = {
                ...cur,
                id: tc.id || cur.id,
                name: cur.name + (tc.function?.name ?? ''),
                arguments: cur.arguments + (tc.function?.arguments ?? ''),
              };
              asst = { ...asst, draftCalls: calls.filter(Boolean) };
              tokens++;
            }
            if (tokens === 1 && !firstTokenAt) firstTokenAt = t;
            if (c.cost) cost += c.cost;
            if (c.timings) {
              timings = c.timings;
              roundPredicted = c.timings.predicted_n;
              lastUsed = (c.timings.cache_n ?? 0) + c.timings.prompt_n + c.timings.predicted_n;
            }
            paintTimer ||= window.setTimeout(paint, Math.max(0, paintedAt + 40 - t));
          }
        } finally {
          // Дальше ответ показывают шаги ниже — запоздалая перерисовка их бы перебила
          window.clearTimeout(paintTimer);
        }
        ctrl.signal.removeEventListener('abort', relay);
        if (rewriteAt >= 0) {
          roundCtrl.abort();
          asst = { ...asst, content: asst.content.slice(0, rewriteAt) + EDIT_PREFILL };
          rewriteAt = -1;
          forceEdit = true;
          show(asst);
          continue;
        }
        forceEdit = false;
        predicted += roundPredicted;
        const made = calls
          .filter(Boolean)
          .map((c, i): ToolRun => ({ ...c, id: c.id || `call_${asst.id}_${step}_${i}`, status: 'queued' }));
        if (!made.length) {
          if (held) break;
          if (!asst.content.trim() && !blank && !forceEdit && step + 1 < maxSteps) {
            blank = true;
            blankAt = step + 1;
            asst = { ...asst, content: '', reasoning: undefined, reasoningMs: undefined };
            reasoningStart = 0;
            continue;
          }
          if (!asst.content.trim() && !asst.steps?.length) asst = { ...asst, content: asst.reasoning ? '*Модель подумала, но ничего не ответила. Повторите вопрос или задайте его иначе.*' : '*Модель ничего не ответила. Повторите вопрос или задайте его иначе.*' };
          // Ответ готов, а задачи не отмечены: модель забыла или бросила на полпути. Спрашиваем один раз,
          // ещё раз — если с прошлого раза дело сдвинулось. Вопрос человеку — ждём его, а не торопим модель
          const list = shownTasks(asst);
          const done = list.filter((t) => t.status === 'done').length;
          const room = status.state !== 'ready' || !lastUsed || lastUsed < status.contextSize * AUTO_COMPACT_AT;
          const waits = /[?？][\s*_)»"]*$/.test(asst.content) || asst.steps?.at(-1)?.calls.some((c) => c.status === 'denied');
          if (!folder || (mine() && queueRef.current.length) || done === list.length || done <= marked || waits || !room || !asst.content.trim() || step + 1 >= maxSteps) break;
          marked = done;
          held = true;
          said = '';
          if (asst.reasoning && asst.reasoningMs === undefined) asst = { ...asst, reasoningMs: performance.now() - reasoningStart };
          // Последние слова могли ещё не дойти до экрана, а отметки модель может писать долго
          show(asst);
          continue;
        }
        if (held) {
          const after = made.filter((c) => c.name === TASKS).reduce((l, c) => (clearsTasks(c.arguments) ? [] : mergeTasks(l, parseTasks(c.arguments))), shownTasks(asst));
          if (made.every((c) => c.name === TASKS) && after.every((t) => t.status === 'done')) {
            // Только отметки: они встают перед готовым ответом, заново его писать незачем
            asst = { ...asst, draftCalls: undefined, steps: [...(asst.steps ?? []), { content: '', calls: made.map((c) => ({ ...c, status: 'done', output: 'Список показан.' })) }] };
            show(asst);
            break;
          }
          // Нашлась работа: написанное остаётся в ходе ответа, дальше как обычно
          held = false;
          if (said.trim()) asst = { ...asst, content: asst.content + '\n\n' + said.trim() };
        }

        // Текст и размышления этого шага уходят в шаг, итоговый ответ начнётся заново
        if (asst.reasoning && asst.reasoningMs === undefined) asst = { ...asst, reasoningMs: performance.now() - reasoningStart };
        asst = {
          ...asst,
          steps: [...(asst.steps ?? []), { content: asst.content, reasoning: asst.reasoning, reasoningMs: asst.reasoningMs, calls: made }],
          content: '',
          reasoning: undefined,
          reasoningMs: undefined,
          draftCalls: undefined,
        };
        reasoningStart = 0;
        show(asst);
        setMyLive({ id: asst.id, since: startedAt, streaming: true, thinking: false });

        for (const call of made) {
          if (ctrl.signal.aborted) {
            patchCall(call.id, { status: 'stopped' });
            continue;
          }
          if (brokenArgs(call.arguments)) {
            patchCall(call.id, { status: 'error', output: BROKEN_CALL });
            if (++errorsInRow >= MAX_ERRORS_IN_ROW) stuck = `${plural(errorsInRow, 'ошибка', 'ошибки', 'ошибок')} подряд`;
            continue;
          }
          // Спрашивать ли — по режиму разрешений и по тому, насколько опасно действие
          const mode = settingsRef.current.agent.mode;
          const reason =
            call.name === 'web_open' && mode !== 'full' && !urlSeen(String(parseArgs(call.arguments).url ?? ''), [...working.messages, asst])
              ? 'этого адреса не было в разговоре'
              : askReason(mode, call.name, parseArgs(call.arguments));
          if (reason !== null) {
            patchCall(call.id, { status: 'pending', askReason: reason || undefined });
            notify(working.title, 'Нужно ваше разрешение', call.id);
            const ok = await askUser(call.id);
            if (ok === null) {
              patchCall(call.id, { status: 'stopped' });
              continue;
            }
            if (ok !== true) {
              patchCall(call.id, { status: 'denied', output: ok === 'night' ? NIGHT_DENIED : 'Пользователь не разрешил это действие.' });
              continue;
            }
          }
          patchCall(call.id, { status: 'running' });
          try {
            // turn — к этому ответу привязан откат; «стоп» обрывает и долгую команду
            // Обычный чат: только документы, и кладутся они в Документы\Synapane\Файлы
            if (call.name === DRAW) {
              const r = await drawForModel(call, ctrl.signal, (info) => patchCall(call.id, { info }));
              patchCall(call.id, r);
              errorsInRow = r.status === 'error' ? errorsInRow + 1 : 0;
              continue;
            }
            if (call.name === MEMORY_TOOL.function.name) {
              const args = parseArgs(call.arguments);
              const r: ToolResult = !remembers(working) ? { ok: false, output: 'Память в этом чате выключена.' } : await api.remember(args);
              patchCall(call.id, { status: r.ok ? 'done' : 'error', output: r.output });
              errorsInRow = r.ok ? 0 : errorsInRow + 1;
              if (errorsInRow >= MAX_ERRORS_IN_ROW) stuck = `${plural(errorsInRow, 'ошибка', 'ошибки', 'ошибок')} подряд`;
              if (r.ok) {
                // Забытое не должно оставаться в этом чате: следующее сообщение возьмёт память заново
                if (args.forget) chatFacts.current = null;
                api.getMemory().then(setFacts, () => {});
              }
              continue;
            }
            const web = WEB_TOOL_NAMES.has(call.name);
            if (!folder && !web && !DOC_TOOL_NAMES.has(call.name)) {
              patchCall(call.id, { status: 'error', output: `Инструмента ${call.name} в этом чате нет: только make_presentation, make_document, make_spreadsheet.` });
              continue;
            }
            const r: ToolResult = call.name === TASKS
              ? showTasks(call.arguments)
              : web
              ? await api.runWebTool(call.name, parseArgs(call.arguments), spaceOf(working), ctrl.signal)
              : await api.runTool(folder ?? (docsDir ??= await api.docsFolder()), call.name, parseArgs(call.arguments), { turn: asst.id, signal: ctrl.signal });
            // То же действие с теми же параметрами, а файлы с тех пор не менялись: результат будет тем же.
            // Ожидание вывода фоновой команды (read_output) повторять можно — сервер мог ещё не ответить.
            if (call.name !== TASKS) acts++;
            const sig = `${call.name}|${call.arguments}|${changes}${call.name === TASKS ? '|' + acts : ''}`;
            const seen = call.name === 'read_output' ? 0 : (repeats.get(sig) ?? 0) + 1;
            repeats.set(sig, seen);
            let output = r.output;
            if (seen === LOOP_REPEATS - 1)
              output += '\n\n(Это действие уже было с теми же параметрами, результат тот же. Не повторяй его: сделай следующий шаг или ответь.)';
            if (seen >= LOOP_REPEATS) stuck = 'повторял одно и то же действие';
            if (r.ok && WRITE_TOOLS.has(call.name)) changes++;
            errorsInRow = r.ok ? 0 : errorsInRow + 1;
            if (errorsInRow >= MAX_ERRORS_IN_ROW) stuck = `${plural(errorsInRow, 'ошибка', 'ошибки', 'ошибок')} подряд`;
            patchCall(call.id, { status: r.ok ? 'done' : 'error', output, info: r.info });
            // Документ готов — сразу показываем его справа, как артефакт
            if (r.ok && DOC_TOOL_NAMES.has(call.name) && mine()) openDocRun({ ...call, status: 'done', output: r.output, info: r.info });
          } catch (e) {
            if (ctrl.signal.aborted) patchCall(call.id, { status: 'stopped' });
            else patchCall(call.id, { status: 'error', output: (e as Error).message });
          }
        }
        // Написали, пока агент работал: отдаём модели сразу после результатов этого шага
        if (folder && mine() && queueRef.current.length && !ctrl.signal.aborted) {
          const note = takeQueue();
          const steps = [...(asst.steps ?? [])];
          steps[steps.length - 1] = { ...steps[steps.length - 1], note, noteMs: performance.now() - startedAt };
          asst = { ...asst, steps };
          show(asst);
        }
        // Промежуточное сохранение: если окно закроют посреди работы, сделанное и его цена останутся в чате
        asst = { ...asst, stats: statsNow() ?? asst.stats };
        if (!deleted.current.has(working.id)) api.saveChat(now()).catch(() => {});
        if (ctrl.signal.aborted) throw new DOMException('Остановлено', 'AbortError');
        // Шаг — только картинки: картинка и есть ответ. Модель чата на время рисования выгружалась,
        // и загружать её снова ради «Нарисовал…» — тяжело для компьютера. Загрузится со следующим сообщением.
        if (made.every((c) => c.name === DRAW)) break;
        if (stuck) {
          asst = { ...asst, cut: true, content: `*Остановился: ${stuck}. Подскажите, как быть дальше, или напишите «продолжай».*` };
          break;
        }
        // Утром режим выключат, но уже начатому ответу предел не возвращаем
        if (nightRef.current?.on) maxSteps = MAX_NIGHT_STEPS;
        if (step + 1 >= maxSteps) {
          unfinished = true;
          asst = { ...asst, cut: true, content: `*Остановился после ${maxSteps} шагов. Напишите «продолжай», если нужно ещё.*` };
          break;
        }
      }
    } catch (e) {
      if (held) {
        // Ответ уже готов, оборвался только вопрос про отметки: это не ошибка
      } else if (ctrl.signal.aborted) {
        asst = { ...asst, stopped: true };
      } else {
        failed = true;
        asst = { ...asst, cut: true, content: asst.content + ERROR_MARK + (e as Error).message };
      }
    }
    // Недописанные вызовы (нажали «стоп», пока модель их писала) не выполнялись — не храним
    asst = { ...asst, draftCalls: undefined };

    if (asst.reasoning && asst.reasoningMs === undefined && reasoningStart) {
      asst = { ...asst, reasoningMs: performance.now() - reasoningStart };
    }
    asst = { ...asst, stats: statsNow() ?? asst.stats };

    const final = now();
    put(final);
    if (mine()) {
      setLive(null);
      abortRef.current = null;
    }
    if (deleted.current.has(final.id)) return;
    const goOn = !!nightRef.current?.on && (unfinished || failed) && !asst.stopped && !queueRef.current.length && mine();
    if (!asst.stopped && !queueRef.current.length && !goOn) {
      // Ответ из одной картинки: текста после неё нет
      const drawn = !asst.content && asst.steps?.at(-1)?.calls.filter((c) => c.name === DRAW);
      const bad = failed || (drawn && drawn.some((c) => c.status === 'error'));
      notify(final.title, bad ? 'Не получилось, посмотрите ошибку' : drawn && drawn.length ? 'Картинка готова' : 'Ответ готов', asst.id);
    }
    try {
      await api.saveChat(final);
      // Название пришло, пока ответ сохранялся
      if (withTitle(final).title !== final.title) await api.saveChat(withTitle(final));
      refreshChats();
      // В начале не вышло — пробуем ещё раз, уже по ответу
      if (asst.content && !asst.stopped && !failed) void nameChat(() => final);
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
    // Осталось в очереди (ответ кончился раньше следующего шага) — отправляем следующим сообщением
    if (mine() && queueRef.current.length) {
      const text = takeQueue();
      return generate({ ...final, updatedAt: Date.now(), messages: [...final.messages, { id: uid(), role: 'user', content: text, createdAt: Date.now() }] });
    }
    if (!goOn) nightTries.current = 0;
    else await continueAtNight(final, (asst.steps?.length ?? 0) >= 3, failed, () => mine() && !!nightRef.current?.on && !deleted.current.has(final.id));
  };

  /** Сколько раз подряд ночью продолжали почти без толку. */
  const nightTries = useRef(0);
  /**
   * Ночной режим: «продолжай» написать некому. Контекст заполнился — сжимаем разговор и идём дальше,
   * ошибка (пропала связь, сервис перегружен) — ждём минуту и пробуем снова.
   */
  const continueAtNight = async (c: StoredChat, moved: boolean, failed: boolean, still: () => boolean) => {
    nightTries.current = moved ? 0 : nightTries.current + 1;
    if (nightTries.current > 5) {
      nightTries.current = 0;
      return;
    }
    if (failed) await new Promise((r) => window.setTimeout(r, 60_000));
    if (!still()) return;
    const short = failed && !moved ? c : ((await compactChat(c)) ?? (failed ? c : null));
    if (!short || short === 'stopped' || !still()) return;
    const task = [...c.messages].reverse().find((m) => m.role === 'user' && !m.content.startsWith(NIGHT_GO))?.content.slice(0, 4000);
    await generate({
      ...short,
      updatedAt: Date.now(),
      messages: [...short.messages, { id: uid(), role: 'user', content: NIGHT_GO + (task ? `\n\nЗадача была такая:\n${task}` : ''), createdAt: Date.now() }],
    });
  };

  /**
   * Название чата от модели: 2–5 слов по первым сообщениям, коротко и без размышлений.
   * '' — говорить пока не о чем («привет») или модель не ответила: остаётся название из первых слов.
   */
  const suggestTitle = async (c: StoredChat): Promise<string> => {
    const mine = c.messages.filter((m) => m.role === 'user').slice(0, 3);
    const files = mine.flatMap((m) => m.files ?? []).map((f) => f.folder ?? f.name);
    const text = [...mine.map((m) => m.content), files.length && 'Файлы: ' + [...new Set(files)].slice(0, 5).join(', ')].filter(Boolean).join('\n').slice(0, 600);
    const reply = c.messages.find((m) => m.role === 'assistant' && m.content && !m.content.includes('**Ошибка:**'))?.content.slice(0, 300);
    if (text.length < 12 && !reply) return '';
    try {
      const stream = await ask(
        c,
        {
          messages: [
            {
              role: 'user',
              content:
                'Придумай короткое название (2–5 слов) для этого разговора — на языке разговора, как заголовок. ' +
                'На само сообщение не отвечай. Напиши только название: без кавычек, точки в конце и пояснений.\n\n' +
                `Пользователь: ${text}` +
                (reply ? `\n\nОтвет: ${reply}` : ''),
            },
          ],
          stream: true,
          chat_template_kwargs: { enable_thinking: false },
          temperature: 0.3,
          max_tokens: 24,
        },
        new AbortController().signal,
      );
      let t = '';
      for await (const ch of readChunks(stream)) t += ch.choices[0]?.delta?.content ?? '';
      t = t.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
      return t.replace(/^(название|заголовок)\s*:\s*/i, '').replace(/^[«"'*#\s]+|[»"'*.\s]+$/g, '').slice(0, 60);
    } catch {
      return ''; // модель занята или недоступна
    }
  };
  /** Чаты, для которых название уже спросили. */
  const naming = useRef(new Set<string>());
  /** Назвать чат, если у него ещё нет названия. current — чат, каким его сохранить прямо сейчас. */
  const nameChat = async (current: () => StoredChat) => {
    const c = current();
    if (c.titleSource || titles.current.has(c.id) || naming.current.has(c.id)) return;
    naming.current.add(c.id);
    const title = await suggestTitle(c);
    naming.current.delete(c.id);
    // Пока модель думала, чат переименовали или удалили
    if (!title || titles.current.has(c.id) || deleted.current.has(c.id)) return;
    titles.current.set(c.id, { title, source: 'auto' });
    setChat((cur) => (cur?.id === c.id ? withTitle(cur) : cur));
    await api.saveChat(withTitle(current())).catch(() => {});
    refreshChats();
  };
  /** «Придумать название» в меню чата: и для старых чатов, и чтобы переназвать. */
  const retitleChat = async (id: string) => {
    const c = await api.getChat(id);
    if (!c) return;
    const s = statusOf(c);
    if (s.state !== 'ready' || s.asleep) return showToast('Загрузите модель, чтобы придумать название');
    const title = await suggestTitle(c);
    if (!title) return showToast('Не удалось придумать название', 'error');
    titles.current.set(id, { title, source: 'auto' });
    setChat((cur) => (cur?.id === id ? withTitle(cur) : cur));
    await api.saveChat(withTitle((await api.getChat(id)) ?? c));
    refreshChats();
  };

  // ---------- Действия с чатами ----------
  const newChat = useCallback(() => {
    leaveChat();
    setView('chat');
    setChat(null);
    setDraftProjectId(null);
    setDraftFolder(null);
    setDraftMemory(null);
    setOpenArtifact(null);
    setAttachments(NO_ATTACHMENTS);
  }, [leaveChat, setOpenArtifact]);
  // ---------- Режимы «Локально» и «API» ----------
  /** Чат, который был открыт в каждом режиме: переключатель возвращает к нему. */
  const lastChat = useRef<Partial<Record<Space, string>>>({});
  /** Перейти в другой режим и открыть в нём чат (null — новый). Модель на компьютере не трогаем. */
  const enterSpace = (s: Space, next: StoredChat | null) => {
    lastChat.current[space] = chat?.id;
    leaveChat();
    closeStart();
    setOpenArtifact(null);
    setChat(next);
    setDraftProjectId(null);
    setDraftFolder(null);
    setDraftMemory(null);
    setView((v) => (v === 'images' || v === 'spending' ? 'chat' : v));
    setModelsTab('chat');
    const cur = settingsRef.current;
    updateSettings({ ...cur, ui: { ...cur.ui, space: s } });
  };
  const switchSpace = async (s: Space) => {
    if (s === space) return;
    const n = ++opening.current;
    const id = lastChat.current[s];
    const next = id && chats.some((c) => c.id === id) ? await api.getChat(id).catch(() => null) : null;
    if (n === opening.current) enterSpace(s, next);
  };
  /** Копия чата в другом режиме: исходный остаётся на месте. */
  const copyToSpace = async (id: string) => {
    const c = await api.getChat(id);
    if (!c) return;
    const to: Space = spaceOf(c) === 'api' ? 'local' : 'api';
    if (to === 'api' && !cloudModel()) {
      enterSpace(to, null);
      setModelsTab('chat');
      setView('models');
      return showToast('Сначала включите модель, потом продолжите в ней чат');
    }
    const { space: _s, model: _m, contextScale: _c, memoryOff: _o, memoryCloud: _i, pinned: _p, ...rest } = c;
    const now = Date.now();
    const copy: StoredChat = { ...rest, id: uid(), ...(to === 'api' ? { space: 'api' as const } : {}), createdAt: now, updatedAt: now };
    try {
      if (copy.projectId) await showProjectIn(copy.projectId, to);
      await api.saveChat(copy);
    } catch (e) {
      return showToast((e as Error).message, 'error');
    }
    refreshChats();
    enterSpace(to, copy);
    setView('chat');
    showToast('Это копия, исходный чат остался на месте', 'ok');
  };
  /** Включить модель по API: для новых чатов и для открытого сейчас. */
  const pickCloudModel = async (id: string) => {
    await api.switchModel(id);
    setCloud(await api.getCloud());
    if (!chat || !online || live) return;
    setChat((prev) => (prev?.id === chat.id ? { ...prev, model: id } : prev));
    await api.saveChat({ ...chat, model: id });
  };
  /** «+» у проекта в боковой панели: новый чат сразу в этом проекте и его папке. */
  const newChatInProject = useCallback(
    (id: string, folder?: string) => {
      newChat();
      setDraftProjectId(id);
      setDraftFolder(folder ?? projects.find((x) => x.id === id)?.folder ?? null);
    },
    [newChat, projects],
  );
  /** «+» у раздела «Проекты» → «Открыть папку»: проект этой папки и новый чат в нём. */
  const newProjectFromFolder = async () => {
    try {
      const p = await api.pickFolder();
      if (p) newChatInProject(await projectForFolder(p), p);
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  };
  const openChat = async (id: string) => {
    if (chat?.id === id) return setView('chat');
    const n = ++opening.current;
    const c = await api.getChat(id);
    if (!c || n !== opening.current) return;
    // Чат рисования открывается на странице «Изображения», модель чата для него не нужна
    if (c.kind === 'images') {
      if (online) enterSpace('local', null);
      setImagesOpen(c);
      setImagesId(c.id);
      return setView('images');
    }
    // Нашли в поиске чат другого режима — режим переключается вместе с ним
    if (spaceOf(c) !== space) enterSpace(spaceOf(c), c);
    else {
      leaveChat();
      setOpenArtifact(null);
      setChat(c);
    }
    setView('chat');
  };
  /** Открыть артефакт со страницы «Артефакты»: переходим в его чат и открываем панель. */
  const openArtifactFromList = async (a: ArtifactSummary) => {
    if (chat?.id !== a.chatId) {
      const n = ++opening.current;
      const c = await api.getChat(a.chatId);
      if (!c || n !== opening.current) return;
      leaveChat();
      setChat(c);
    }
    setView('chat');
    setOpenArtifact({ messageId: a.messageId, start: a.start });
  };
  // ---------- Проекты (рабочие папки) ----------
  const renameProject = async (id: string, name: string) => {
    const pr = await api.getProject(id);
    if (!pr) return;
    const next = { ...pr, name, updatedAt: Date.now() };
    await api.saveProject(next);
    setActiveProject((cur) => (cur?.id === id ? next : cur));
    refreshProjects();
  };
  /** Удалить проект: чаты остаются (без проекта), папка на диске не трогается. */
  const deleteProject = async (id: string) => {
    setConfirmDeleteProject(null);
    await api.deleteProject(id, space);
    if (draftProjectId === id) {
      setDraftProjectId(null);
      setDraftFolder(null);
    }
    if (chat?.projectId === id) setChat({ ...chat, projectId: undefined });
    refreshChats();
  };

  /** Все чаты одним JSON-файлом. */
  const exportChats = async () => {
    const all = (await Promise.all(chats.map((c) => api.getChat(c.id, true)))).filter(Boolean);
    const usage = await api.shareUsage().catch(() => undefined);
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), chats: all, usage }, null, 2)], {
      type: 'application/json',
    });
    saveFile(`synapane-чаты-${new Date().toISOString().slice(0, 10)}.json`, blob);
  };
  /** Вернуть чаты из такого файла. Те, что уже есть, не трогаем: здесь они могли уйти дальше. */
  const importChats = async (file: File) => {
    try {
      const { chats: list, usage } = readBackup(await file.text());
      const have = new Set((await api.listChats()).map((c) => c.id));
      const fresh = [...new Map(list.filter((c) => !have.has(c.id)).map((c) => [c.id, c])).values()];
      const allowed = new Set((await api.listFolders()).map((f) => f.toLowerCase()));
      const known = await api.listProjects();
      for (const c of fresh) {
        // Папки на этом компьютере нет или её здесь не выбирали — чат возвращается обычным, без папки
        const folder = c.folder && allowed.has(c.folder.toLowerCase()) ? c.folder : undefined;
        let pr = folder ? known.find((x) => x.folder?.toLowerCase() === folder.toLowerCase()) : undefined;
        if (folder && !pr) {
          const now = Date.now();
          const full: Project = { id: uid(), name: folderName(folder), description: '', folder, spaces: [spaceOf(c)], instructions: '', files: [], createdAt: now, updatedAt: now };
          await api.saveProject(full);
          pr = { id: full.id, name: full.name, description: '', folder, spaces: full.spaces, chatCount: 0, updatedAt: now };
          known.push(pr);
        }
        deleted.current.delete(c.id);
        await api.saveChat({ ...c, folder, projectId: pr?.id });
      }
      const spent = !!usage && (await api.takeUsage(usage).catch(() => ({ added: false }))).added;
      refreshChats();
      refreshProjects();
      const same = list.length - fresh.length;
      showToast(
        !fresh.length && spent
          ? 'Расходы добавлены, чаты уже были'
          : !list.length
          ? 'В файле нет ни одного чата'
          : !fresh.length
            ? 'Все чаты из файла уже есть'
            : `Вернул ${plural(fresh.length, 'чат', 'чата', 'чатов')}${same ? `, уже были: ${same}` : ''}`,
        fresh.length || spent ? 'ok' : 'info',
      );
    } catch (e) {
      showToast((e as Error).message, 'error');
    }
  };
  /** «Скачать»: один чат файлом Markdown. */
  const downloadChat = async (id: string) => {
    const c = await api.getChat(id);
    if (!c) return;
    const name = c.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Чат';
    saveFile(name + '.md', new Blob([chatToMarkdown(c)], { type: 'text/markdown' }));
  };
  /** Закрепить или открепить чат вверху списка. */
  const pinChat = async (id: string) => {
    const c = await api.getChat(id);
    if (!c) return;
    const { pinned, ...rest } = c;
    await api.saveChat(pinned ? rest : { ...rest, pinned: true });
    if (chat?.id === id) setChat((prev) => (prev ? { ...prev, pinned: pinned ? undefined : true } : prev));
    refreshChats();
  };
  const deleteAllChats = async () => {
    for (const c of chats) deleted.current.add(c.id);
    leaveChat();
    setChat(null);
    setOpenArtifact(null);
    await api.deleteAllChats();
    refreshChats();
    showToast('Все чаты удалены', 'ok');
  };

  const renameChat = async (id: string, title: string) => {
    const c = await api.getChat(id);
    if (!c) return;
    titles.current.set(id, { title, source: 'user' });
    await api.saveChat({ ...c, title, titleSource: 'user' });
    if (chat?.id === id) setChat((prev) => (prev ? { ...prev, title, titleSource: 'user' } : prev));
    refreshChats();
  };
  const deleteChats = async (ids: string[]) => {
    setConfirmDelete(null);
    for (const id of ids) deleted.current.add(id);
    if (chat && ids.includes(chat.id)) {
      leaveChat();
      setChat(null);
    }
    // Удалили открытый чат рисования — страница «Изображения» начинает с чистого листа
    if (ids.filter(forgetImagesChat).length) {
      setImagesOpen(null);
      setImagesId(null);
      setImagesKey((k) => k + 1);
    }
    let failed = 0;
    for (const id of ids) await api.deleteChat(id).catch(() => failed++);
    if (failed) showToast(`Не получилось удалить: ${plural(failed, 'чат', 'чата', 'чатов')}`, 'error');
    refreshChats();
  };

  const runCommand = (name: string) => {
    switch (name) {
      case 'new':
        return newChat();
      case 'search':
        return setSearchOpen(true);
      case 'files':
        return pickFiles();
      case 'folder':
        return pickFolder();
      case 'settings':
        return setSettingsOpen(true);
      case 'command':
        return setCommand({ name: '', text: '' });
      case 'compact':
        return compactNow ? compactNow() : showToast('Разговор ещё слишком короткий для сжатия');
      case 'rename':
        return chat?.messages.length ? setRenaming(chat.id) : showToast('Сначала начните чат');
      case 'delete':
        return chat?.messages.length ? setConfirmDelete([chat.id]) : showToast('Сначала начните чат');
    }
  };

  // ---------- Горячие клавиши ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.code;
      if (k === 'KeyK' && !e.shiftKey) {
        e.preventDefault();
        setSearchOpen((o) => !o);
      } else if (k === 'KeyU' && !e.shiftKey) {
        e.preventDefault();
        pickFiles();
      } else if (k === 'KeyO' && e.shiftKey) {
        e.preventDefault();
        newChat();
      } else if (k === 'Period' && !e.shiftKey) {
        // Ctrl+. — показать или скрыть правую панель
        e.preventDefault();
        togglePanelRef.current();
      } else if ((k === 'KeyD' || k === 'KeyF') && e.shiftKey) {
        // Браузер по этим сочетаниям делает своё — перехватываем всегда
        e.preventDefault();
        openToolRef.current(k === 'KeyD' ? 'changes' : 'files');
      } else if (k === 'KeyB' && !e.shiftKey) {
        e.preventDefault();
        updateSettings({ ...settings, ui: { ...settings.ui, sidebarCollapsed: !settings.ui.sidebarCollapsed } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newChat, pickFiles, settings, updateSettings]);

  // Открыт обычной вкладкой, а должен — своим окном: сначала установка (пропустить нельзя)
  // ?browser=1 — открыто ярлыком «Synapane в браузере»: там установка не нужна
  const inTab =
    window.matchMedia('(display-mode: browser)').matches && !new URLSearchParams(window.location.search).has('browser');
  // Режим неизвестен, пока не пришли настройки — пустой фон, а не чужой экран
  if (!loaded || (online && !cloud)) return <div className="loading-screen" />;
  // Первоначальная настройка — раньше всего остального. Выбрали только API, а потом открыли «Локально» — остаются шаги про модель
  const { setupDone } = settings.model;
  const localOnly = setupDone && !setupOpen && !online && local.state === 'setup';
  if (setupOpen || localOnly || (!setupDone && local.state === 'setup'))
    return (
      <SetupWizard
        key={localOnly ? 'local' : 'all'}
        localOnly={localOnly}
        onCancel={!setupDone ? undefined : localOnly ? () => enterSpace('api', null) : () => setSetupOpen(false)}
        onDone={async (withLocal) => {
          const [s, c] = await Promise.all([api.getSettings(), api.getCloud()]);
          const full = withDefaults(s);
          setSetupOpen(false);
          setSettingsOpen(false);
          setSettings(full);
          setCloud(c);
          if (chat && spaceOf(chat) !== full.ui.space) newChat();
          closeStart();
          if (withLocal) setLocal({ state: 'loading', progress: 0, message: 'Запускаю модель…' });
          pollStatus.current();
          api.getAppInfo().then(setAppInfo, () => {});
        }}
      />
    );
  if (appInfo?.windowMode === 'app' && inTab && !import.meta.env.DEV) return <InstallScreen installed={appInfo.installed} />;
  // Состояние ещё не пришло от помощника — пустой фон, а не экран загрузки (иначе он мелькнёт и сменится)
  if (status.state === 'loading' && status.message === undefined && status.progress === undefined) return <div className="loading-screen" />;
  if (status.state === 'ready' && status.idle && !startAsked)
    return (
      <StartScreen
        onStart={(path, current) => {
          // Экран загрузки сразу, в том же кадре: иначе на миг мелькнёт само окно
          setLocal({ state: 'loading', progress: 0, message: 'Загружаю модель в видеокарту…' });
          closeStart();
          if (current) void wakeModel();
          else
            api.switchModel(path).then(modelSwitched, (e) => {
              showToast((e as Error).message, 'error');
              pollStatus.current();
            });
        }}
        onSkip={closeStart}
      />
    );
  // Не собрался сам интерфейс — это видно и в режиме «API»; остальные беды модели на компьютере ему не мешают
  if (status.state !== 'ready' || (local.state === 'error' && local.title))
    return (
      <LoadingScreen
        status={local}
        onApi={!online ? () => void switchSpace('api') : undefined}
        onRetry={async () => {
          await api.retryStart();
          // Помощник пересобирает интерфейс и/или запускает модель; страница подождёт свежую сборку
          window.location.reload();
        }}
      />
    );

  const empty = !chat || chat.messages.length === 0;
  const movedTasks = movedLists(chat?.messages ?? []);
  const agentCtx = {
    decide: (id: string, ok: boolean) => decisions.current.get(id)?.(ok),
    openPreview: (url: string, title: string) => openTab({ kind: 'site', url, title }),
    fileUrl: (p: string) => (currentFolder ? api.previewUrl(currentFolder, p) : null),
    openFile: (folder: string, p: string, reveal: boolean) => api.openFile(folder, p, reveal).catch((e) => showToast((e as Error).message, 'error')),
    openDoc: (run: ToolRun) => openDocRun(run),
    openImage: (src: string, model?: string) => setLightbox({ src, model }),
  };
  const streaming = live !== null || compacting !== null;
  const chatCompact = activeCompact(chat);
  const shownToModel = chat ? visibleMessages(chat.messages, chatCompact) : [];
  /** Ручное сжатие: есть что пересказать и модель свободна. */
  const compactNow =
    chat && !streaming && shownToModel.length >= 2 ? () => void compactChat(chat).then((r) => r && r !== 'stopped' && showToast('Контекст сжат', 'ok')) : undefined;
  const context = contextBreakdown({
    // В режиме папки вместо правил артефактов — правила агента и описания инструментов
    rules: (currentFolder ? agentRules(folderName(currentFolder)) + JSON.stringify(CODE_TOOLS) : ARTIFACT_RULES) + webText,
    project: projectRules,
    profile: settings.profile.instructions,
    memory: memoryText,
    summary: chatCompact?.summary,
    messages: shownToModel,
    draft: attachments,
  });
  // Больше предела модели память не бывает: сравниваем то, что получится на самом деле
  const scaleTokens = (n: number) => Math.min(n * (status.baseContextSize ?? 8192), status.maxContextSize ?? Infinity);
  const scaleLabel = (n: number) => Math.round(scaleTokens(n) / 1024);
  const nowScale = settings.model.contextScale;
  const offerScale = !online && !streaming && !scaleAnswered && chatScale && scaleTokens(chatScale) !== scaleTokens(nowScale) ? chatScale : null;
  const collapsed = narrow || settings.ui.sidebarCollapsed;
  const spaceChats = chats.filter((c) => spaceOf(c) === space);
  // Проект = рабочая папка; старые проекты без папки не показываем — их чаты идут как обычные
  const spaceProjects = projects.filter((x) => x.folder && (inSpace(x, space) || spaceChats.some((c) => c.projectId === x.id)));
  /** Чат по API начать не с чем: вместо пустого чата показываем, где включить модель. */
  const needModel = online && !chat && !cloudModel();
  const page: View = view === 'chat' && needModel ? 'models' : view;
  const composer = (
    <Composer
      prefill={prefill}
      tall={empty}
      images={attachments.images}
      files={attachments.files}
      onAddFiles={addFiles}
      onPickFiles={pickFiles}
      onPickFolder={pickFolder}
      onRemoveImage={(i) => setAttachments((a) => ({ ...a, images: a.images.filter((_, j) => j !== i) }))}
      onRemoveFile={(name, folder) =>
        setAttachments((a) => ({
          ...a,
          files: a.files.filter((f) => (folder ? f.folder !== folder : f.folder || f.name !== name)),
        }))
      }
      onSend={send}
      onQueue={(t) => setQueue([...queueRef.current, t])}
      queued={queued}
      onUnqueue={(i) => setQueue(queueRef.current.filter((_, k) => k !== i))}
      onStop={stop}
      onCommand={runCommand}
      streaming={streaming}
      voiceModel={settings.voice.model}
      onVoiceModel={(id) => updateSettings({ ...settings, voice: { ...settings.voice, model: id } })}
      onOpenVoiceModels={() => {
        setModelsTab('voice');
        setView('models');
      }}
      onError={(t) => showToast(t, 'error')}
      autoFocusKey={(chat?.id ?? 'new') + view + space}
      context={context}
      chat={{ ...settings.chat, web: webNow }}
      onChatChange={(c) => updateSettings({ ...settings, chat: { ...c, web: online ? settings.chat.web : c.web, webApi: online ? c.web : settings.chat.webApi } })}
      project={activeProject ? { id: activeProject.id, name: activeProject.name } : null}
      projects={spaceProjects}
      folder={currentFolder}
      onProjectChange={(id) => setChatProject(id)}
      onPickWorkFolder={pickWorkFolder}
      onNewWorkFolder={() => setNewFolderOpen('chat')}
      memoryOn={memoryOn}
      onMemoryChange={setMemoryOn}
      ownCommands={settings.commands}
      canWeb={canRemember || status.state !== 'ready'}
      onCompact={compactNow}
      onOpenImage={(src: string) => setLightbox({ src })}
      onOpenFiles={openAttached}
      sendKey={settings.ui.sendKey}
      gpu={
        // В чате по API видеокарта нужна, только чтобы освободить её от модели на компьютере
        local.state === 'ready' && (!online || !local.asleep)
          ? {
              tps: online ? undefined : (live?.liveTps ?? [...(chat?.messages ?? [])].reverse().find((m) => m.stats?.tokensPerSecond)?.stats?.tokensPerSecond),
              asleep: !!local.asleep,
              locked: !online && streaming,
              onUnload: unloadModel,
              onWake: wakeModel,
            }
          : undefined
      }
      modelName={status.model || 'Выберите модель'}
      cloud={online ? { models: cloud?.models ?? [], current: cloudModel(chat?.model)?.id, via: cloudVia } : undefined}
      onSwitchModel={(id) => (online ? pickCloudModel(id) : api.switchModel(id).then(modelSwitched)).catch((e) => showToast((e as Error).message, 'error'))}
      onOpenModels={() => {
        setModelsTab('chat');
        setView('models');
      }}
      contextSize={status.contextSize}
    />
  );
  // Артефакты чата с версиями и применёнными правками
  const resolved = chat ? resolveArtifacts(chat.messages, live?.id) : new Map<string, Artifact>();
  resolvedRef.current = resolved;
  const activePane = page === 'chat' ? (tabs.find((t) => t.id === activeTab) ?? null) : null;
  const openArtifact = activePane?.kind === 'artifact' ? activePane.ref : null;
  const panelArtifact = openArtifact ? (resolved.get(artifactKey(openArtifact.messageId, openArtifact.start)) ?? null) : null;
  const paneTabs: PaneTabInfo[] = tabs.map((t) => {
    if (t.kind === 'site') return { id: t.id, title: t.title, icon: <I.Browser size={14} /> };
    if (t.kind === 'home') return { id: t.id, title: 'Новая вкладка', icon: <I.PanelRight size={14} /> };
    if (t.kind === 'files') return { id: t.id, title: 'Файлы', icon: <I.Folder size={14} /> };
    if (t.kind === 'changes') return { id: t.id, title: 'Изменения', icon: <I.Changes size={14} /> };
    if (t.kind === 'attached') return { id: t.id, title: t.view.name.split('/').pop()!, icon: t.view.folder ? <I.Folder size={14} /> : <I.FileKind name={t.view.name} size={14} /> };
    if (t.kind === 'file') return { id: t.id, title: t.path.split('/').pop()!, icon: <I.FileKind name={t.path} size={14} /> };
    if (t.kind === 'doc')
      return {
        id: t.id,
        title: t.doc.file,
        icon: t.doc.tool === 'make_presentation' ? <I.Slides size={14} /> : t.doc.tool === 'make_spreadsheet' ? <I.Sheet size={14} /> : <I.Doc size={14} />,
      };
    const a = resolved.get(artifactKey(t.ref.messageId, t.ref.start));
    return { id: t.id, title: a?.title || 'Артефакт', icon: a?.lang === 'svg' ? <I.Shapes size={14} /> : <I.Artifacts size={14} />, busy: !!a && !a.closed };
  });

  // ---------- Результаты чата (кнопка справа в шапке) ----------
  const results: ChatResult[] = [];
  if (chat) {
    const seen = new Map<string, ChatResult>();
    const add = (key: string, r: ChatResult) => {
      seen.delete(key); // последняя версия — выше
      seen.set(key, r);
    };
    for (const m of chat.messages) {
      if (m.role !== 'assistant') continue;
      for (const [key, a] of resolved) {
        if (!key.startsWith(m.id + ':') || !a.closed) continue;
        add('art:' + (a.lineage ?? key), {
          id: key,
          kind: 'artifact',
          title: a.title,
          meta: a.versions && a.versions > 1 ? `v${a.version}` : 'Артефакт',
          icon: a.lang === 'svg' ? <I.Shapes size={16} /> : <I.Artifacts size={16} />,
          open: () => setOpenArtifact({ messageId: m.id, start: a.start }),
        });
      }
      for (const st of m.steps ?? [])
        for (const c of st.calls) {
          if (c.status !== 'done') continue;
          const f = c.info?.file;
          if (DOC_TOOL_NAMES.has(c.name) && f && c.info?.folder) {
            const kind = c.name === 'make_presentation' ? 'Презентация' : c.name === 'make_spreadsheet' ? 'Excel' : /\.pdf$/i.test(f) ? 'PDF' : 'Word';
            add('doc:' + f, {
              id: c.id,
              kind: 'doc',
              title: f,
              meta: kind,
              icon: c.name === 'make_presentation' ? <I.Slides size={16} /> : c.name === 'make_spreadsheet' ? <I.Sheet size={16} /> : <I.Doc size={16} />,
              open: () => openDocRun(c),
            });
          } else if (c.info?.url) {
            const url = c.info.url;
            add('url:' + url, { id: c.id, kind: 'site', title: url.replace(/^https?:\/\//, ''), meta: 'Сайт', icon: <I.Browser size={16} />, open: () => agentCtx.openPreview(url, url.replace(/^https?:\/\//, '')) });
          } else if ((c.name === 'write_file' || c.name === 'edit_file') && chat.folder) {
            const path = String(parseArgs(c.arguments).path ?? '');
            if (!path) continue;
            const folder = chat.folder;
            add('file:' + path.toLowerCase(), {
              id: c.id,
              kind: /\.html?$/i.test(path) ? 'site' : 'file',
              title: path,
              meta: /\.html?$/i.test(path) ? 'Страница' : 'Файл',
              icon: <I.FileNew size={16} />,
              open: () => {
                const url = /\.html?$/i.test(path) ? api.previewUrl(folder, path) : null;
                if (url) agentCtx.openPreview(url, path);
                else openTab({ kind: 'file', folder, path: path.replace(/\\/g, '/').replace(/^\.\//, '') });
              },
            });
          }
        }
    }
    results.push(...[...seen.values()].reverse());
  }
  const panelOpen = page === 'chat' && tabs.length > 0;
  /** «Боковая панель»: открыта — скрыть (запомнив вкладки); скрыта — вернуть их или открыть последний результат. */
  const togglePanel = () => {
    if (!chat) return;
    if (panelOpen) {
      lastPanel.current = { chatId: chat.id, tabs, active: activeTab };
      closePanel();
    } else if (lastPanel.current?.chatId === chat.id && lastPanel.current.tabs.length) {
      window.clearTimeout(closeTimer.current);
      setPanelClosing(false);
      setTabs(lastPanel.current.tabs);
      setActiveTab(lastPanel.current.active);
    }
    else openTab({ kind: 'home' });
  };
  togglePanelRef.current = togglePanel;
  openToolRef.current = (kind) => {
    if (view === 'chat' && chat && currentFolder) openTab({ kind, folder: currentFolder });
  };
  // Меняется, когда агент что-то сделал в папке: по нему вкладки «Файлы» и «Изменения» обновляются
  const turns = chatTurns(chat);
  let done = 0;
  for (const m of chat?.messages ?? []) {
    if (m.undone) done++;
    for (const st of m.steps ?? []) for (const c of st.calls) if (c.status === 'done' || c.status === 'error' || c.status === 'stopped') done++;
  }
  const rev = `${turns.length}.${done}.${reverts}`;

  return (
    <ArtifactContext.Provider
      value={{ open: setOpenArtifact, active: panelArtifact ? openArtifact : null, resolved, ask: (t) => send(t) }}
    >
    <AgentContext.Provider value={agentCtx}>
    <div className={'app' + (panelOpen && panelFull && !panelClosing ? ' panel-full' : '')}>
      <Sidebar
        space={space}
        onSpace={(s) => void switchSpace(s)}
        onCopy={(id) => void copyToSpace(id)}
        chats={spaceChats}
        projects={spaceProjects}
        onNewInProject={(id) => newChatInProject(id)}
        onNewProjectFromFolder={newProjectFromFolder}
        onNewProjectBlank={() => setNewFolderOpen('project')}
        onRenameProject={renameProject}
        onDeleteProject={(id, name) => setConfirmDeleteProject({ id, name })}
        currentId={chat?.id ?? null}
        imagesId={imagesId}
        view={page}
        collapsed={collapsed}
        width={sidebarWidth}
        onToggle={() =>
          narrow
            ? showToast('Окно слишком узкое для боковой панели')
            : updateSettings({ ...settings, ui: { ...settings.ui, sidebarCollapsed: !settings.ui.sidebarCollapsed } })
        }
        onResize={(w, done) => {
          setSidebarWidth(w);
          if (done) updateSettings({ ...settings, ui: { ...settings.ui, sideWidth: w } });
        }}
        onNew={() => {
          newChat();
          if (needModel) showToast('Сначала включите модель');
        }}
        onSearch={() => setSearchOpen(true)}
        onNavigate={(v) => {
          // «Изображения» в боковой панели — всегда главная страница рисования, а не последний чат
          if (v === 'images') {
            setImagesOpen(null);
            setImagesId(null);
            setImagesKey((k) => k + 1);
          }
          setView(v);
        }}
        onOpen={openChat}
        onRename={renameChat}
        onPin={pinChat}
        onDownload={downloadChat}
        onAutoTitle={retitleChat}
        onDelete={(id) => setConfirmDelete([id])}
        onDeleteMany={setConfirmDelete}
        nav={settings.ui.nav[space]}
        onHideNav={(id) => {
          const cur = settings.ui.nav[space];
          updateSettings({ ...settings, ui: { ...settings.ui, nav: { ...settings.ui.nav, [space]: { ...cur, hidden: [...cur.hidden, id] } } } });
        }}
        onEditNav={() => {
          setSettingsTab('look');
          setSettingsOpen(true);
          setTimeout(() => document.getElementById('nav-edit')?.scrollIntoView({ block: 'center' }), 50);
        }}
        onSettings={() => setSettingsOpen(true)}
        night={night && (night.on || night.closing || night.doneAt ? 'Ночной режим' : night.closed.length ? 'Вернуть программы' : null)}
        onNight={() => setNightOpen(true)}
        onUpdateFound={() => {
          setSettingsTab('about');
          setSettingsOpen(true);
        }}
        onNotice={showToast}
      />

      {page === 'artifacts' && (
        <main className="main">
          <ArtifactsPage chats={spaceChats} onOpen={openArtifactFromList} onNew={newChat} />
        </main>
      )}
      {page === 'images' && (
        <main className="main">
          <ImagesPage
            key={imagesKey}
            model={settings.images.model}
            onModel={(id) => updateSettings({ ...settings, images: { ...settings.images, model: id } })}
            translator={settings.images.translator}
            onOpenTranslators={() => {
              setModelsTab('translate');
              setView('models');
            }}
            attachRef={imagesAttach}
            open={imagesOpen}
            onSaved={refreshChats}
            onCurrent={setImagesId}
            titleOf={(id) => chats.find((c) => c.id === id)?.title}
            onOpenModels={() => {
              setModelsTab('images');
              setView('models');
            }}
            voiceModel={settings.voice.model}
            onVoiceModel={(id) => updateSettings({ ...settings, voice: { ...settings.voice, model: id } })}
            onOpenVoiceModels={() => {
              setModelsTab('voice');
              setView('models');
            }}
            onVoiceError={(t) => showToast(t, 'error')}
          />
        </main>
      )}
      {page === 'spending' && (
        <main className="main">
          <SpendingPage connections={cloud?.connections ?? []} current={cloudModel(chat?.model)?.service} onOpenChat={openChat} onConnect={cloud?.connections.length ? undefined : () => setView('models')} />
        </main>
      )}
      {page === 'models' && online && cloud && (
        <main className="main">
          <CloudPage
            cloud={cloud}
            current={cloudModel(chat?.model)?.id}
            onCloud={setCloud}
            onPick={pickCloudModel}
            onNotice={showToast}
            tab={modelsTab === 'voice' ? 'voice' : 'chat'}
            onTab={setModelsTab}
            voiceModel={settings.voice.model}
            onVoiceModel={(id) => updateSettings({ ...settings, voice: { ...settings.voice, model: id } })}
          />
        </main>
      )}
      {page === 'models' && !online && (
        <main className="main">
          <ModelsPage
            tab={modelsTab}
            onTab={setModelsTab}
            onSwitched={() => modelSwitched()}
            voiceModel={settings.voice.model}
            onVoiceModel={(id) => updateSettings({ ...settings, voice: { ...settings.voice, model: id } })}
            imageModel={settings.images.model}
            onImageModel={(id) => updateSettings({ ...settings, images: { ...settings.images, model: id } })}
            translator={settings.images.translator}
            onTranslator={(id) => updateSettings({ ...settings, images: { ...settings.images, translator: id } })}
          />
        </main>
      )}
      {page === 'chat' && (
        <main className={'main' + (empty ? ' empty' : '')}>
          {chat && !empty && (
            <header className="chat-title">
              <ChatActions
                results={results}
                folder={currentFolder ? { name: activeProject?.name ?? folderName(currentFolder), path: currentFolder } : null}
                onRevealFolder={() => currentFolder && api.openFile(currentFolder, '.', false).catch((e) => showToast((e as Error).message, 'error'))}
                panelOpen={panelOpen}
                onTogglePanel={togglePanel}
              />
              <span className="chat-title-text">
              {activeProject && (
                <>
                  <span className="chat-title-project">{activeProject.name}</span>
                  <span className="chat-title-sep">/</span>
                </>
              )}
              {chat.title}
              {/* У чата в проекте папка — это и есть проект, второй раз не пишем */}
              {chat.folder && !activeProject && (
                <span className="chat-title-folder">
                  <I.WorkFolder size={14} />
                  {folderName(chat.folder)}
                </span>
              )}
              </span>
            </header>
          )}
          {!empty && (
            <div className="messages" ref={scrollRef} onScroll={onScroll} onClick={onExpand}>
              <div className="messages-inner">
                {chat!.messages.map((m, i) => (
                  <Fragment key={m.id}>
                    {compacting?.before === m.id && <CompactingRow />}
                    <Message
                      message={m}
                      live={live?.id === m.id ? { ...live, wake: wakePct ?? undefined } : undefined}
                      onOpenImage={(src: string) => setLightbox({ src })}
                      onOpenFiles={openAttached}
                      isLast={i === chat!.messages.length - 1}
                      busy={streaming}
                      listMoved={movedTasks.has(m.id)}
                      onResume={resume}
                      onRegenerate={regenerate}
                      onVersion={(j) => pickVersion(m.id, j)}
                      onEdit={(text) => editMessage(m.id, text)}
                      onCommand={(text) => setCommand({ name: '', text })}
                      onUndo={() => setConfirmUndo(m.id)}
                    />
                    {chatCompact?.upTo === m.id && <CompactMark compact={chatCompact} />}
                  </Fragment>
                ))}
                {compacting && !compacting.before && <CompactingRow />}
              </div>
            </div>
          )}
          <div className="composer-area">
            {!atBottom && !empty && (
              <button className="scroll-down" onClick={() => scrollToBottom(true)} aria-label="Вниз">
                <I.ScrollDown size={16} />
              </button>
            )}
            {empty && (
              <div className="greeting">
                <Logo size={40} sound />
                <h1>
                  {greeting()}
                  {settings.profile.greet && settings.profile.name.trim() && `, ${settings.profile.name.trim()}`}
                </h1>
              </div>
            )}
            {offerScale && (
              <div className="scale-offer" role="status">
                <span>
                  {chat ? 'В этом чате' : 'В этом проекте'} контекст был {scaleLabel(offerScale)} тыс. токенов, сейчас {scaleLabel(nowScale)} тыс.
                </span>
                <button className="btn small" onClick={keepScale}>
                  Оставить {scaleLabel(nowScale)} тыс.
                </button>
                <button
                  className="btn small primary"
                  onClick={() => {
                    setScaleAnswered(true);
                    updateSettings({ ...settings, model: { ...settings.model, contextScale: offerScale } });
                  }}
                >
                  Включить {scaleLabel(offerScale)} тыс.
                </button>
              </div>
            )}
            {composer}
          </div>
          {/* Всегда в самом низу окна, и в пустом чате тоже */}
          <div className="disclaimer">
            {usingMock ? 'Режим разработки: отвечает заглушка, а не модель.' : online ? `Модель работает ${status.cloud && status.model ? `через ${status.cloud}` : 'по API'} и может ошибаться.` : 'Модель работает локально и может ошибаться.'}
          </div>
        </main>
      )}
      {panelOpen && (
        <SidePanel
          tabs={paneTabs}
          active={activeTab}
          width={artifactWidth}
          full={panelFull}
          sideWidth={collapsed ? 56 : sidebarWidth}
          onResize={(w, f) => {
            setArtifactWidth(w);
            setPanelFull(f);
          }}
          closing={panelClosing}
          onPick={setActiveTab}
          onCloseTab={closeTab}
          onAdd={() => openTab({ kind: 'home' })}
        >
          {/* Все вкладки живут, пока открыты: сайт или артефакт не перезапускаются при переключении */}
          {tabs.map((t) => {
            let page: ReactNode = null;
            if (t.kind === 'site') page = <SiteView url={t.url} title={t.title} />;
            else if (t.kind === 'home')
              page = (
                <HomeView
                  folder={currentFolder}
                  turns={turns}
                  rev={rev}
                  results={results}
                  onChanges={() => openToolRef.current('changes')}
                  onFiles={() => openToolRef.current('files')}
                />
              );
            else if (t.kind === 'files')
              page = (
                <FilesView
                  folder={t.folder}
                  name={folderName(t.folder)}
                  rev={rev}
                  onOpen={(path) => openTab({ kind: 'file', folder: t.folder, path })}
                  onReveal={() => agentCtx.openFile(t.folder, '.', false)}
                />
              );
            else if (t.kind === 'file')
              page = (
                <FileView
                  folder={t.folder}
                  path={t.path}
                  rev={rev}
                  onPage={() => agentCtx.openPreview(api.previewUrl(t.folder, t.path), t.path)}
                  onReveal={() => agentCtx.openFile(t.folder, t.path, true)}
                />
              );
            else if (t.kind === 'attached')
              page = (
                <AttachedFileView
                  key={tabKey(t)}
                  view={t.view}
                  onOpen={(f) => openAttached({ name: f.name, files: [f] })}
                  onError={(text) => showToast(text, 'error')}
                />
              );
            else if (t.kind === 'changes')
              page = (
                <ChangesView
                  folder={t.folder}
                  turns={turns}
                  rev={rev}
                  busy={live !== null}
                  onOpen={(path) => openTab({ kind: 'file', folder: t.folder, path })}
                  onRevert={(path) => setConfirmRevert({ folder: t.folder, path })}
                />
              );
            else if (t.kind === 'doc')
              page = (
                <DocPreviewView
                  doc={t.doc}
                  onOpenFile={(reveal) => api.openFile(t.doc.folder, t.doc.file, reveal).catch((e) => showToast((e as Error).message, 'error'))}
                />
              );
            else {
              const a = resolved.get(artifactKey(t.ref.messageId, t.ref.start));
              if (a)
                page = (
                  <ArtifactView
                    // Один ключ на все версии: переключение v1 ⇄ v2 не сбрасывает вкладку
                    key={a.lineage ?? artifactKey(t.ref.messageId, t.ref.start)}
                    artifact={a}
                    versions={a.lineage ? lineageVersions(resolved, a.lineage) : []}
                    onSwitch={(key) => {
                      const [messageId, start] = key.split(':');
                      setOpenArtifact({ messageId, start: Number(start) });
                    }}
                  />
                );
            }
            return (
              <div key={t.id + t.kind} className="pane-page" hidden={t.id !== activeTab}>
                {page}
              </div>
            );
          })}
        </SidePanel>
      )}

      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          addFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInput}
        type="file"
        hidden
        onChange={(e) => {
          addFolder([...(e.target.files ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name })));
          e.target.value = '';
        }}
      />

      <Presence when={settingsOpen}>{() => (
        <SettingsModal
          initialTab={settingsTab}
          settings={settings}
          chatCount={chats.length}
          baseContextSize={local.state === 'ready' ? (local.baseContextSize ?? local.contextSize) : 8192}
          maxContextSize={local.state === 'ready' ? local.maxContextSize : undefined}
          boost={local.state === 'ready' ? local.boost : undefined}
          hasLocal={local.state !== 'setup'}
          onChange={changeSettings}
          onExport={exportChats}
          onImport={importChats}
          onDeleteAll={deleteAllChats}
          hasMemory={facts.length > 0}
          onClearMemory={() => void clearMemory()}
          onRunSetup={() => setSetupOpen(true)}
          onNight={() => {
            setSettingsOpen(false);
            setNightOpen(true);
          }}
          onCommand={setCommand}
          onOpenSpending={
            cloud?.connections.length
              ? () => {
                  setSettingsOpen(false);
                  setSettingsTab('profile');
                  if (space !== 'api') enterSpace('api', null);
                  setView('spending');
                }
              : undefined
          }
          onOpenVoiceModels={() => {
            setSettingsOpen(false);
            setSettingsTab('profile');
            setModelsTab('voice');
            setView('models');
          }}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsTab('profile');
          }}
        />
      )}</Presence>
      <Presence when={nightOpen && night}>{(n) => (
        <NightModal
          night={n}
          asks={settings.agent.mode === 'ask'}
          onAuto={() => changeSettings({ ...settings, agent: { ...settings.agent, mode: 'auto' } })}
          onDo={(q) => void doNight(q)}
          onClose={() => setNightOpen(false)}
        />
      )}</Presence>
      <Presence when={searchOpen}>{() => <SearchModal recent={chats} onOpen={openChat} onClose={() => setSearchOpen(false)} />}</Presence>
      <Presence when={renaming}>{(id) => (
        <PromptModal
          title="Переименовать чат"
          initial={chats.find((c) => c.id === id)?.title ?? chat?.title ?? ''}
          confirmLabel="Сохранить"
          onConfirm={(t) => {
            renameChat(id, t);
            setRenaming(null);
          }}
          onClose={() => setRenaming(null)}
        />
      )}</Presence>
      <Presence when={command}>{(c) => (
        <CommandModal
          initial={c}
          taken={[...COMMANDS, NEW_COMMAND, ...settings.commands].map((x) => x.name).filter((n) => n !== c.name)}
          onSave={(next) => {
            const list = settingsRef.current.commands;
            updateSettings({ ...settingsRef.current, commands: c.name ? list.map((x) => (x.name === c.name ? next : x)) : [...list, next] });
            setCommand(null);
            // Из настроек видно в списке, из чата — нет
            if (!settingsOpen && !c.name) showToast(`Готово: /${next.name}`);
          }}
          onClose={() => setCommand(null)}
        />
      )}</Presence>
      <Presence when={pendingFull}>{(next) => (
        <ConfirmModal
          title="Включить полный доступ?"
          text="Модель будет выполнять команды и удалять файлы без подтверждения. Спросит только о командах, опасных для Windows."
          confirmLabel="Включить"
          onConfirm={() => {
            updateSettings(next);
            setPendingFull(null);
          }}
          onClose={() => setPendingFull(null)}
        />
      )}</Presence>
      <Presence when={confirmUndo}>{(undoId) => (
        <ConfirmModal
          title="Откатить изменения?"
          text="Файлы вернутся к состоянию до этого ответа. Результат команд, например npm install, не откатывается."
          confirmLabel="Откатить"
          onConfirm={() => undoAnswer(undoId)}
          onClose={() => setConfirmUndo(null)}
        />
      )}</Presence>
      <Presence when={confirmRevert}>{(r) => (
        <ConfirmModal
          title={r.path ? 'Вернуть файл, как было?' : 'Откатить все изменения?'}
          text={
            r.path
              ? `«${r.path}» станет таким, каким был до работы агента в этом чате. Ваши правки в нём после этого тоже пропадут.`
              : 'Все файлы из списка станут такими, какими были до работы агента в этом чате. Ваши правки в них после этого тоже пропадут.'
          }
          confirmLabel={r.path ? 'Вернуть' : 'Откатить'}
          onConfirm={() => void revertFiles(r.folder, r.path)}
          onClose={() => setConfirmRevert(null)}
        />
      )}</Presence>
      <Presence when={confirmDelete}>{(ids) => (
        <ConfirmModal
          title={ids.length > 1 ? `Удалить ${plural(ids.length, 'чат', 'чата', 'чатов')}?` : 'Удалить чат?'}
          text={
            ids.length > 1
              ? 'Выбранные чаты будут удалены без возможности восстановления.'
              : `«${chats.find((c) => c.id === ids[0])?.title ?? ''}» будет удалён без возможности восстановления.`
          }
          confirmLabel="Удалить"
          onConfirm={() => void deleteChats(ids)}
          onClose={() => setConfirmDelete(null)}
        />
      )}</Presence>
      <Presence when={confirmDeleteProject}>{(pr) => (
        <ConfirmModal
          title="Удалить проект?"
          text={`Проект «${pr.name}» пропадёт из списка, его чаты станут обычными. Папка и файлы на диске останутся.`}
          confirmLabel="Удалить"
          onConfirm={() => deleteProject(pr.id)}
          onClose={() => setConfirmDeleteProject(null)}
        />
      )}</Presence>
      <Presence when={newFolderOpen}>{() => (
        <PromptModal
          title="Новая папка"
          initial="Новый проект"
          confirmLabel="Создать"
          onConfirm={createWorkFolder}
          onClose={() => setNewFolderOpen(false)}
        />
      )}</Presence>
      <Presence when={lightbox}>{(lb) => <Lightbox src={lb.src} model={lb.model} onClose={() => setLightbox(null)} />}</Presence>
      <Presence when={dragging}>{() => <DropOverlay />}</Presence>
      <Tooltips />
      <Toasts notes={notes} offline={!connected && !updating} onClose={closeNote} />
    </div>
    </AgentContext.Provider>
    </ArtifactContext.Provider>
  );
}
