/*
 * Synapane — помощник, который работает только на этом компьютере (127.0.0.1).
 *  - запускает модель (llama-server) и выключает её, когда окно закрыто;
 *  - хранит чаты, проекты и настройки в папке data/;
 *  - отдаёт интерфейс и пересылает сообщения модели;
 *  - с флагом --open открывает окно Synapane (Edge в режиме приложения).
 *
 * Запуск: node server/index.ts [--open]
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Llama, type LlamaConfig } from './llama.ts';
import { GpuMonitor, gpuMemory, gpuSummary } from './gpu.ts';
import { CHAT_IMAGES, IMAGE_MIME, Store, safeId } from './store.ts';
import { Memory } from './memory.ts';
import { Folders, docsFolder, newFolder, openDocument, openOnTop, pickFile, pickFolder, previewFile, runTool, setUndoDir, undoTurn } from './agent.ts';
import { folderChanges, folderFiles, listFolder, openFileText, revertChanges } from './files.ts';
import { stopAllCommands, stopAllCommandsNow, stopFolderCommands, stopOtherCommands } from './terminal.ts';
import { findModels, findServer, loraNear, modelsIn } from './setup.ts';
import {
  cancelDownload,
  catalog,
  deleteModel,
  latestServer,
  ownsFile,
  serverBuild,
  discardDownload,
  downloads,
  imageModels,
  imagesDir,
  initDownloads,
  isImageModel,
  bergamotDir,
  isTranslator,
  isVoiceModel,
  llamaDir,
  modelsDir,
  startImageDownload,
  startModelDownload,
  startServerDownload,
  startTranslatorDownload,
  startVoiceDownload,
  translatorDir,
  translatorFile,
  translators,
  voiceDir,
  voiceModels,
} from './download.ts';
import { cancelImage, deleteImage, imageFilePath, imageJob, imagesIdle, initImages, isDrawing, listImages, startImage, stopImages } from './images.ts';
import { stopTranslator, toEnglish } from './translate.ts';
import { checkUpdate, startUpdate, updateState } from './update.ts';
import { hush, stopHush } from './hush.ts';
import { forgetNight, initNight, nightPrograms, nightState, restoreNight, seenNight, setNightFinish, startNight, stopNight, stopNightHelper } from './night.ts';
import { stopVoice, transcribe } from './voice.ts';
import { Cloud, CloudError } from './cloud.ts';
import { LocalUsage, StreamMeter } from './usage.ts';
import { letSleep, stayAwake } from './awake.ts';
import { webTool } from './web.ts';
import { listChatSummaries, listProjectSummaries, searchChats } from '../src/api/logic.ts';
import { artifactsFromChats } from '../src/artifacts.ts';
import { FINISHES, isCloudId, type CloudService, type ContextScale, type ImageEdit, type ImageShape, type LocalChoice, type ModelStatus, type NightRequest, type SetupChoice, type SetupInfo, type Space } from '../src/api/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
// Папку данных можно переопределить (для проверок и переносной установки)
const DATA = process.env.SYNAPANE_DATA ? path.resolve(process.env.SYNAPANE_DATA) : path.join(ROOT, 'data');
initDownloads(DATA);
initImages(path.join(DATA, 'logs'));
const DIST = path.join(ROOT, 'dist');
const VITE = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const OPEN_WINDOW = process.argv.includes('--open');
/** Запущен после обновления: окно уже открыто и ждёт. */
const UPDATED = process.argv.includes('--updated');
/** Как открыть окно: ярлык может сказать прямо (--browser / --app), иначе — по настройке «Как открывать Synapane». */
const FORCED_MODE: 'app' | 'browser' | null = process.argv.includes('--browser')
  ? 'browser'
  : process.argv.includes('--app')
    ? 'app'
    : null;

interface Config {
  /** Порт Synapane */
  port: number;
  /** Название модели в интерфейсе; пусто — возьмём из имени файла */
  modelName: string;
  /** Через сколько секунд без окна выключать модель */
  shutdownAfterSeconds: number;
  /** Устарело: теперь это настройка «Как открывать Synapane» (Настройки → Общие). */
  windowMode?: 'app' | 'browser';
  llama: LlamaConfig;
}

await fsp.mkdir(path.join(DATA, 'logs'), { recursive: true });
const serverLog = fs.createWriteStream(path.join(DATA, 'logs', 'server.log'), { flags: 'a' });
const log = (...a: unknown[]) => {
  const line = `[${new Date().toLocaleString('ru-RU')}] ${a.join(' ')}`;
  serverLog.write(line + '\n');
  console.log(line);
};

// ---------- Настройки запуска (data/config.json) ----------

async function loadConfig(): Promise<{ cfg: Config; error?: string }> {
  const file = path.join(DATA, 'config.json');
  const example = JSON.parse(await fsp.readFile(path.join(ROOT, 'config.example.json'), 'utf8')) as Config;
  if (!fs.existsSync(file)) {
    await fsp.writeFile(file, JSON.stringify(example, null, 2));
    return { cfg: example, error: `Укажите пути к llama-server и модели в файле ${file} и перезапустите Synapane.` };
  }
  try {
    const user = JSON.parse(await fsp.readFile(file, 'utf8'));
    // Раньше модель сидела на 8080 — этот порт любят и сайты, которые запускает агент. Переезжаем на редкий
    if (user.llama?.port === 8080) delete user.llama.port;
    return { cfg: { ...example, ...user, llama: { ...example.llama, ...user.llama } } };
  } catch (e) {
    return { cfg: example, error: `Не получилось прочитать ${file}: ${(e as Error).message}` };
  }
}

const loaded = await loadConfig();
/** Путь к модели из примера настроек: такой в файле, пока свою модель не выбирали. */
const EXAMPLE_MODEL = (JSON.parse(await fsp.readFile(path.join(ROOT, 'config.example.json'), 'utf8')) as Config).llama.model;
const cfg = loaded.cfg;
/** Ошибка чтения data/config.json; первоначальная настройка перезаписывает файл и снимает её. */
let configError = loaded.error;
const URL_SELF = `http://127.0.0.1:${cfg.port}`;

// ---------- Окно ----------

function findEdge(): string | null {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft\\Edge\\Application\\msedge.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/** Внутренние функции Edge, которые лезут в поле ввода. Названия взяты из самого Edge (msedge.dll). */
const EDGE_DISABLED_FEATURES = [
  'msEdgeComposeInlineStartWriting',
  'msEdgeComposeInlineNewUX',
  'msEdgeComposeInlineMiniMenu',
  'msEdgeComposeInlineTooltipAsDialog',
  'msEdgeComposeInlineConsentUX',
  'msEdgeComposeInlineRewriteContextMenuEntry',
  'msEdgeComposeInlineRewriteKeyboardSelectionEntry',
  'msEdgeComposeInlineRewriteMouseSelectionEntry',
  'msInlineComposeWebUI',
  'msEdgeComposeNext',
  'msEdgeComposeVoiceInput',
  'msNurturingDotUX',
  'msCopilotSummarizeNudge',
];

const EDGE_PROFILE = path.join(DATA, 'edge-profile');

/**
 * Synapane, «установленный» в Edge как приложение: своё окно, имя и чёткий значок в панели задач.
 * Edge не говорит прямо, установлено ли приложение, поэтому:
 *  - номер приложения узнаём по значку — Edge хранит у себя ровно наш icon-192.png;
 *  - «установлено» считаем, только когда окно приложения само отметилось у помощника (/api/alive?standalone=1).
 * Если ярлык однажды не смог открыть приложение — снимаем отметку и показываем экран установки.
 * Всё это хранится в data/edge-app.json.
 */
const APP_FILE = path.join(DATA, 'edge-app.json');
const APPS_DIR = path.join(EDGE_PROFILE, 'Default', 'Web Applications', 'Manifest Resources');

function readAppFile(): { appId?: string; confirmed?: boolean } {
  try {
    return JSON.parse(fs.readFileSync(APP_FILE, 'utf8'));
  } catch {
    return {};
  }
}

/** Номер нашего приложения в профиле Edge (по значку) — есть ли оно вообще у Edge. */
function candidateAppId(): string | null {
  try {
    const ours = fs.readFileSync(path.join(DIST, 'icon-192.png'));
    const saved = readAppFile().appId;
    const ids = fs.readdirSync(APPS_DIR);
    for (const id of saved && ids.includes(saved) ? [saved, ...ids] : ids) {
      const icon = path.join(APPS_DIR, id, 'Icons', '192.png');
      if (fs.existsSync(icon) && fs.readFileSync(icon).equals(ours)) return id;
    }
  } catch {
    // профиля Edge ещё нет
  }
  return null;
}

function installedAppId(): string | null {
  const f = readAppFile();
  return f.confirmed && f.appId && fs.existsSync(path.join(APPS_DIR, f.appId)) ? f.appId : null;
}

/** Окно приложения отметилось — значит, установка настоящая. */
function confirmApp() {
  const id = candidateAppId();
  if (!id) return;
  const f = readAppFile();
  if (f.confirmed && f.appId === id) return;
  fs.writeFileSync(APP_FILE, JSON.stringify({ appId: id, confirmed: true, url: URL_SELF + '/' }, null, 2));
  log('Synapane установлен как приложение:', id);
}

function forgetApp(reason: string) {
  fs.rmSync(APP_FILE, { force: true });
  log('Приложение не открылось (' + reason + ') — покажу экран установки');
}

/** Synapane в браузере по умолчанию, как чат llama.cpp (?browser=1 — без экрана установки). */
function openInBrowser() {
  spawn('cmd', ['/c', 'start', '', `${URL_SELF}/?browser=1`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

/** watch=false — когда помощник уже работал и мы только открываем ещё одно окно (без проверки). */
function openWindow(watch = true, mode: 'app' | 'browser' = 'app') {
  if (mode === 'browser') return openInBrowser();
  const edge = findEdge();
  if (!edge) {
    log('Edge не найден — открываю в браузере по умолчанию');
    spawn('cmd', ['/c', 'start', '', URL_SELF], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return;
  }
  // Отмеченное приложение, а если отметки нет, но у Edge есть наше приложение — пробуем открыть его:
  // откроется — окно само отметится; не откроется за 20 секунд — покажем экран установки во вкладке.
  const appId = installedAppId() ?? candidateAppId();
  if (appId && watch) {
    // Проверка: если окно приложения так и не отметилось — открываем вкладку с экраном установки
    const before = aliveCount;
    setTimeout(() => {
      if (aliveCount <= before && !everConnected) {
        forgetApp('нет окна через 20 секунд');
        openEdge(edge, null);
      }
    }, 20_000);
  }
  openEdge(edge, appId);
}

/**
 * Перед запуском стираем прошлый сеанс браузера в профиле Synapane, иначе Edge вместе с приложением
 * восстанавливает оставшиеся окна (например, пустую вкладку). Пока Edge с этим профилем работает,
 * файлы заняты и не удаляются — тогда ничего не трогаем. Обычный Edge пользователя не затрагивается.
 */
function forgetBrowserSession() {
  const dir = path.join(EDGE_PROFILE, 'Default', 'Sessions');
  let cleared = false;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!/^(Session|Tabs)_/.test(f)) continue;
      try {
        fs.rmSync(path.join(dir, f));
        cleared = true;
      } catch {
        return; // занято — Edge сейчас работает
      }
    }
  } catch {
    return; // сеансов ещё нет
  }
  if (!cleared) return;
  // Без отметки «закрылся аварийно» Edge не предлагает восстановить вкладки
  const prefs = path.join(EDGE_PROFILE, 'Default', 'Preferences');
  try {
    const p = JSON.parse(fs.readFileSync(prefs, 'utf8'));
    p.profile = { ...p.profile, exit_type: 'Normal', exited_cleanly: true };
    fs.writeFileSync(prefs, JSON.stringify(p));
  } catch {
    // не критично
  }
}

/** Окно Synapane в Edge: установленное приложение или обычная вкладка (там предложит установиться). */
function openEdge(edge: string, appId: string | null) {
  if (appId) forgetBrowserSession();
  // Отдельный профиль: окно Synapane — свой процесс, его закрытие не трогает обычный Edge.
  spawn(
    edge,
    [
      ...(appId ? [`--app-id=${appId}`] : ['--new-window', URL_SELF]),
      `--user-data-dir=${EDGE_PROFILE}`,
      '--profile-directory=Default',
      '--no-first-run',
      '--no-default-browser-check',
      // Убираем встроенный помощник Edge («Попросить Edge помочь написать текст», синяя точка у поля ввода)
      `--disable-features=${EDGE_DISABLED_FEATURES.join(',')}`,
      '--window-size=1320,880',
    ],
    { detached: true, stdio: 'ignore' },
  ).unref();
}

// Уже запущен? Тогда только открываем окно и выходим.
try {
  const r = await fetch(URL_SELF + '/api/status', { signal: AbortSignal.timeout(1500) });
  if (r.ok) {
    log('Synapane уже работает');
    if (OPEN_WINDOW) {
      // Как открывать — спрашиваем у уже работающего помощника (его настройки)
      let mode = FORCED_MODE;
      if (!mode) {
        try {
          const st = await (await fetch(URL_SELF + '/api/settings')).json();
          mode = st?.ui?.openIn === 'browser' ? 'browser' : 'app';
        } catch {
          mode = 'app';
        }
      }
      openWindow(false, mode);
    }
    process.exit(0);
  }
} catch {
  // Не запущен — продолжаем
}

// ---------- Свежая сборка интерфейса ----------

function newestMtime(p: string): number {
  if (!fs.existsSync(p)) return 0;
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = 0;
  for (const f of fs.readdirSync(p)) max = Math.max(max, newestMtime(path.join(p, f)));
  return max;
}

/** Сборка не удалась: понятный текст для окна и подробности (вывод сборки) отдельно. */
class BuildError extends Error {
  details: string;
  constructor(details: string) {
    super('Не удалось подготовить окно Synapane.');
    this.details = details;
  }
}

/** Убираем из вывода сборки цветовые коды терминала («[31m»). */
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').trim();

function runBuild(): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [VITE, 'build'], {
      cwd: ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (out += b));
    p.on('error', (e) => resolve({ ok: false, out: e.message }));
    p.on('exit', (code) => resolve({ ok: code === 0, out: plain(out) }));
  });
}

/**
 * Если интерфейс меняли после прошлой сборки — пересобираем (несколько секунд).
 * Две сборки сразу Vite не разрешает («Found another Vite build process») — тогда ждём, пока другая закончит,
 * и пробуем снова: обычно та сборка уже всё сделала.
 */
async function ensureBuilt() {
  const needed = () => {
    const built = newestMtime(path.join(DIST, 'index.html'));
    const source = Math.max(
      newestMtime(path.join(ROOT, 'src')),
      newestMtime(path.join(ROOT, 'index.html')),
      newestMtime(path.join(ROOT, 'public')),
    );
    return !built || built < source;
  };
  if (!needed()) return;
  // Копия без исходников и сборщика (готовый архив): собирать нечем и незачем
  if (fs.existsSync(path.join(DIST, 'index.html')) && !fs.existsSync(VITE)) return;
  log('Собираю интерфейс…');
  for (let attempt = 0; ; attempt++) {
    const r = await runBuild();
    if (r.ok) break;
    const busy = /another Vite build process/i.test(r.out);
    if (!busy || attempt >= 20) throw new BuildError(r.out.slice(-2000));
    log('Интерфейс уже собирается в другом процессе — жду');
    await new Promise((res) => setTimeout(res, 2000));
    if (!needed()) break;
  }
  log('Интерфейс собран');
}

// ---------- Модель и данные ----------

const store = new Store(DATA);
const memory = new Memory(DATA);
await store.load();
const folders = new Folders(DATA);
setUndoDir(path.join(DATA, 'undo'));

/** Режим этого запуска: указан ярлыком, иначе — из настроек (старый ключ windowMode в config тоже понимаем). */
function launchMode(): 'app' | 'browser' {
  return FORCED_MODE ?? (store.settings.ui.openIn === 'browser' || cfg.windowMode === 'browser' ? 'browser' : 'app');
}

const llama = new Llama(cfg.llama, cfg.modelName, path.join(DATA, 'logs', 'llama.log'), path.join(DATA, 'state.json'));
llama.scale = store.settings.model.contextScale;
llama.boost = store.settings.model.boost;
llama.onScaleLimited = (scale) => {
  log('Память модели уменьшена до её предела: ×' + scale);
  store.saveSettings({ ...store.settings, model: { ...store.settings.model, contextScale: scale as ContextScale } }).catch(() => {});
};
const cloud = new Cloud(DATA);
await cloud.load();
const usage = new LocalUsage(DATA);
await usage.load(store.chats.values());
const gpu = new GpuMonitor();

/**
 * Модель с увеличенной памятью не запустилась. Полная видеокарта — не повод: llama-server сам
 * раскладывает модель так, чтобы влезла, и почти полная видеопамять у него — норма. Раньше по этому
 * признаку модель перезагружалась второй раз, и компьютер надолго подвисал.
 */
function memoryTooBig(): boolean {
  return llama.status.state === 'error';
}

/**
 * Поменяли «Память модели» — перезапускаем модель. Не запустилась (обычно не хватило видеопамяти) —
 * возвращаем обычный размер и говорим об этом.
 */
async function applyContextScale(scale: number) {
  log('Память модели: ×' + scale + (llama.boost ? ', с ускорением' : ''));
  await llama.restart(scale);
  if (scale > 1 && memoryTooBig()) {
    log('Не влезла с памятью ×' + scale + ':', llama.status.state === 'error' ? llama.status.message : '');
    await store.saveSettings({ ...store.settings, model: { ...store.settings.model, contextScale: 1 } });
    await llama.restart(
      1,
      `С памятью ×${scale} модель не запустилась, вернул обычный размер.`,
    );
  }
}
/** Ошибка, после которой работать нельзя (сборка интерфейса не удалась): её показываем вместо статуса модели. */
let fatal: ModelStatus | null = null;

/** Запуск модели — только у того процесса, который занял адрес (второй запуск ярлыка её не трогает). */
/** lazy: при запуске Synapane модель не грузим, окно спросит, с какой работать. */
function startModel(lazy = false) {
  // Настройка не пройдена или выбрали только API — модель не трогаем, окно предложит её настроить
  if (!store.settings.model.setupDone || !cfg.llama.model || cfg.llama.model === EXAMPLE_MODEL) {
    llama.status = { state: 'setup' };
    return;
  }
  if (configError) {
    llama.status = { state: 'error', message: configError };
    return;
  }
  if (lazy) {
    llama.idle().catch((e) => (llama.status = { state: 'error', message: String(e) }));
    return;
  }
  runModel(llama.start());
}

/** Модель грузится: с увеличенной памятью не влезла — пробуем обычный размер. */
function runModel(loading: Promise<void>) {
  loading
    .then(async () => {
      // С увеличенной памятью не запустилась — пробуем обычный размер
      if (llama.scale > 1 && memoryTooBig()) {
        const scale = llama.scale;
        log('Не влезла с памятью ×' + scale + ':', llama.status.state === 'error' ? llama.status.message : '');
        await store.saveSettings({ ...store.settings, model: { ...store.settings.model, contextScale: 1 } });
        await llama.restart(1, `С памятью ×${scale} модель не запустилась, вернул обычный размер.`);
      }
    })
    .catch((e) => (llama.status = { state: 'error', message: String(e) }));
}

/** «Глаза» модели (mmproj) в той же папке — тогда модель видит картинки. Берём, только если он там один. */
/** Сила дополнения LoRA: с 1,5 Heretic V2 работал у автора и у нас. */
const LORA_SCALE = 1.5;

function mmprojNear(model: string): string {
  try {
    const dir = path.dirname(model);
    const found = fs.readdirSync(dir).filter((n) => /mmproj.*\.gguf$/i.test(n));
    return found.length === 1 ? path.join(dir, found[0]) : '';
  } catch {
    return '';
  }
}

/**
 * Сохранить выбор первоначальной настройки: пути — в data/config.json, остальное — в настройки.
 * Модель та же — её особые параметры (LoRA, mmproj, args) оставляем; новая — llama.cpp подберёт сам.
 */
/** load: false — только запомнить модель, она загрузится при первом сообщении. */
async function applySetup(c: LocalChoice, load = true) {
  const file = path.join(DATA, 'config.json');
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    // файла нет или он испорчен — пишем заново
  }
  const sameModel = path.resolve(c.model).toLowerCase() === path.resolve(cfg.llama.model || '.').toLowerCase();
  const llamaCfg: LlamaConfig = {
    ...cfg.llama,
    server: c.server,
    model: c.model,
    ...(sameModel ? {} : { mmproj: mmprojNear(c.model), lora: undefined, args: ['--jinja'] }),
  };
  const rawLlama = { ...((raw.llama as object) ?? {}), ...llamaCfg, lora: llamaCfg.lora ?? null };
  raw = { ...raw, llama: rawLlama, ...(sameModel ? {} : { modelName: '' }) };
  await fsp.writeFile(file, JSON.stringify(raw, null, 2));
  cfg.llama = llamaCfg;
  if (!sameModel) cfg.modelName = '';
  await store.saveSettings({ ...store.settings, model: { ...store.settings.model, contextScale: c.contextScale } });
  configError = undefined;
  log('Модель на компьютере:', c.model);
  await llama.reconfigure(llamaCfg, cfg.modelName, c.contextScale, load);
}

/** Модель выгрузили ради новой сборки — потом вернуть. */
let engineAwake = false;
async function freeEngine() {
  while (activeStreams > 0) await new Promise((r) => setTimeout(r, 500));
  engineAwake = llama.status.state === 'ready' && !llama.status.asleep;
  return llama.freeEngine();
}
/** Перейти на другую сборку llama.cpp с той же моделью. Спящую модель не будим. */
async function useEngine(server: string) {
  const file = path.join(DATA, 'config.json');
  const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
  await fsp.writeFile(file, JSON.stringify({ ...raw, llama: { ...raw.llama, server } }, null, 2));
  while (activeStreams > 0) await new Promise((r) => setTimeout(r, 500));
  cfg.llama = { ...cfg.llama, server };
  log('Сборка llama.cpp:', String(await serverBuild(server)));
  await llama.changeServer(cfg.llama);
  if (engineAwake) void llama.wake();
  engineAwake = false;
}

// ---------- HTTP ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res: http.ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data ?? null));
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  return (await readRaw(req)).toString('utf8');
}

async function readRaw(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024 * 1024) throw new Error('Слишком большой запрос');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function serveStatic(urlPath: string, res: http.ServerResponse) {
  // Интерфейс ещё собирается — ждём (несколько секунд), чтобы не отдать старую версию
  if (building) await building;
  let file = path.join(DIST, decodeURIComponent(urlPath));
  if (!file.startsWith(DIST)) return sendJson(res, { error: 'Нет доступа' }, 403);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  const body = await fsp.readFile(file);
  const immutable = file.includes(path.join(DIST, 'assets'));
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(body);
}

/** В чате вместо картинки ссылка на файл — модели отдаём саму картинку. */
async function withChatImages(body: string): Promise<string> {
  if (!body.includes(CHAT_IMAGES)) return body;
  const data = JSON.parse(body);
  for (const m of data.messages ?? []) {
    if (!Array.isArray(m.content)) continue;
    for (const [i, part] of m.content.entries()) {
      if (part?.type !== 'image_url') continue;
      const url = await store.inlineImage(String(part.image_url?.url ?? ''));
      m.content[i] = url ? { type: 'image_url', image_url: { url } } : { type: 'text', text: '[картинка не сохранилась]' };
    }
  }
  return JSON.stringify(data);
}

/** То же самое для чата по API: видеокарта и модель на компьютере не участвуют. */
async function cloudCompletions(req: http.IncomingMessage, res: http.ServerResponse, model: string) {
  const body = JSON.parse(await withChatImages(await readBody(req)));
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  let answer: AsyncGenerator<string>;
  try {
    answer = await cloud.ask(model, body, ac.signal);
  } catch (e) {
    if (ac.signal.aborted) return res.end();
    log('Модель по API:', (e as Error).message, (e as CloudError).detail ?? '');
    return sendJson(res, { error: (e as Error).message }, e instanceof CloudError ? e.status : 502);
  }
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
  activeStreams++;
  try {
    for await (const chunk of answer) res.write(chunk);
  } finally {
    activeStreams--;
  }
  res.end();
}

/** Сообщения уходят в модель, ответ кусочками идёт обратно в окно. */
async function proxyCompletions(req: http.IncomingMessage, res: http.ServerResponse, answer: boolean) {
  // Идёт рисование — модель чата ждёт, пока движок картинок закончит и отдаст память
  await imagesIdle();
  freed = false;
  // Модель выгрузили кнопкой «Освободить» — сначала загружаем её снова
  if (llama.status.state === 'ready' && llama.status.asleep) await llama.wake();
  else if (llama.status.state === 'loading') await llama.wake();
  if (llama.status.state !== 'ready') return sendJson(res, { error: 'Модель ещё не загрузилась' }, 503);
  const body = await withChatImages(await readBody(req));
  const ac = new AbortController();
  // Нажали «стоп» или закрыли окно — обрываем запрос, и llama-server перестаёт писать
  res.on('close', () => ac.abort());
  let upstream: Response;
  try {
    upstream = await fetch(llama.url + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: ac.signal,
    });
  } catch (e) {
    return sendJson(res, { error: 'Модель не отвечает: ' + (e as Error).message }, 502);
  }
  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '');
    let message = text;
    try {
      message = JSON.parse(text)?.error?.message ?? text;
    } catch {
      // ответ не JSON — отдаём как есть
    }
    return sendJson(res, { error: message || `Ошибка модели ${upstream.status}` }, upstream.status || 502);
  }
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
  activeStreams++;
  const meter = new StreamMeter();
  try {
    for await (const chunk of upstream.body) {
      meter.push(chunk);
      res.write(chunk);
    }
  } catch {
    // оборвали — это нормально
  } finally {
    activeStreams--;
  }
  const n = meter.result();
  if (n && llama.status.state === 'ready') usage.add(llama.status.model, answer, n.tokensIn, n.tokensOut, n.ms);
  res.end();
}

// ---------- Связь с окном ----------
// Окно держит открытым соединение /api/alive. Закрыли окно — соединение рвётся.
// (Раньше был «пульс» по таймеру, но Edge в фоне притормаживает таймеры, и модель выключалась зря.)
let aliveCount = 0;
let everConnected = false;
let lastDisconnect = 0;
let activeStreams = 0;
/** Открытые окна: им говорим, что модель уснула. */
const windows = new Set<http.ServerResponse>();

function keepAlive(res: http.ServerResponse, standalone: boolean) {
  if (standalone) confirmApp();
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
  res.write(': ok\n\n');
  aliveCount++;
  windows.add(res);
  everConnected = true;
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
  // Именно res: у запроса «close» срабатывает сразу после чтения, а у ответа — только при обрыве связи
  res.on('close', () => {
    clearInterval(ping);
    aliveCount--;
    windows.delete(res);
    // Окно закрыли посреди диктовки — возвращаем громкость
    if (aliveCount === 0) hush(false);
    lastDisconnect = Date.now();
  });
}

/**
 * Запрос пришёл из окна Synapane (или из режима разработки на этом же компьютере)?
 * Чужая страница в браузере тоже может отправить запрос на 127.0.0.1 — у неё будет чужой Origin.
 * Плюс требуем JSON: такой запрос с чужого сайта браузер без спроса не отправит.
 */
function sameOrigin(req: http.IncomingMessage, type = 'application/json'): boolean {
  // Такой тип чужой сайт не может прислать без отдельного разрешения браузера (CORS)
  if (!String(req.headers['content-type'] ?? '').startsWith(type)) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  // Точный адрес окна Synapane — вместе с портом. Сайт, который агент запустил на localhost:5173,
  // тоже «localhost», но отдавать команды Synapane не должен.
  return origin === `http://127.0.0.1:${cfg.port}` || origin === `http://localhost:${cfg.port}`;
}

// ---------- Сон модели ----------
/** Сколько ответов модель пишет и инструментов выполняет сейчас, вместе с ожиданием первого слова. */
let working = 0;
/** Когда моделью пользовались в последний раз. */
let lastUsed = Date.now();

async function whileWorking<T>(job: () => Promise<T>): Promise<T> {
  working++;
  try {
    return await job();
  } finally {
    working--;
    lastUsed = Date.now();
  }
}

/** Давно ничего не просили — модель освобождает видеокарту, а с новым сообщением загрузится сама. */
setInterval(async () => {
  const minutes = store.settings.model.sleepMinutes;
  // Загрузка и рисование — тоже дело: отсчёт начинается после них
  if (working || isDrawing() || llama.status.state !== 'ready' || llama.status.asleep) return void (lastUsed = Date.now());
  if (!(minutes > 0) || Date.now() - lastUsed < minutes * 60_000) return;
  if (!(await llama.sleep())) return;
  log('Модель уснула: ей не пользовались', minutes, 'мин');
  for (const w of windows) w.write('event: sleep\ndata: 1\n\n');
}, 5000);

// ---------- Ночной режим ----------
initNight({
  data: DATA,
  port: cfg.port,
  busy: () => working > 0 || activeStreams > 0 || isDrawing() || llama.status.state === 'loading' || downloads().some((d) => d.state === 'running'),
  tell: (s) => {
    for (const w of windows) w.write(`event: night\ndata: ${JSON.stringify(s)}\n\n`);
  },
  log,
});

// ---------- Команды агента в закрытых папках ----------
/** Папка, открытая сейчас в окне. */
let openFolder: string | null = null;
/** Видеокарту освободили кнопкой и модель ещё не вернули. */
let freed = false;

function logStopped(what: Promise<number>) {
  what.then((n) => n && log('Остановил фоновые команды агента:', n)).catch((e) => log('Команды агента не остановились:', String(e)));
}
/** Видеокарта свободна, папка закрыта — человек закончил работу, запущенное в ней больше не нужно. */
function stopClosedFolders() {
  if (freed && llama.status.state === 'ready' && llama.status.asleep) logStopped(stopOtherCommands(openFolder));
}
/** Чаты удалили: папка, которой больше нет ни в чатах, ни в проектах, закрыта. */
function stopForgotten(gone: (string | undefined)[]) {
  const used = new Set([...store.chats.values(), ...store.projects.values()].map((x) => x.folder?.toLowerCase()));
  for (const f of new Set(gone)) if (f && !used.has(f.toLowerCase())) logStopped(stopFolderCommands(f));
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? '/', URL_SELF);
  const p = url.pathname;
  const m = req.method ?? 'GET';
  const idOf = (prefix: string) => {
    const id = decodeURIComponent(p.slice(prefix.length));
    return safeId(id) ? id : null;
  };

  // Просмотр сайта из рабочей папки. Окно просмотра открывается без доступа к Synapane (sandbox без same-origin),
  // поэтому разрешаем ему читать файлы (модули JS просят CORS).
  if (p.startsWith('/preview/')) {
    const [, , key, ...rest] = p.split('/');
    const file = await previewFile(folders, key, decodeURIComponent(rest.join('/')));
    if (!file) return sendJson(res, { error: 'Файла нет' }, 404);
    const body = await fsp.readFile(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    });
    return res.end(body);
  }
  if (!p.startsWith('/api/')) return serveStatic(p, res);

  if (p === '/api/status') {
    if (fatal) return sendJson(res, fatal);
    const s = llama.status;
    if (s.state === 'ready' && s.notice) llama.clearNotice();
    return sendJson(res, s);
  }
  // ---------- Обновление ----------
  if (p === '/api/update' && m === 'GET') return sendJson(res, updateState());
  if (p === '/api/update/check' && m === 'POST') return sendJson(res, await checkUpdate());
  if (p === '/api/update' && m === 'POST') {
    if (downloads().some((d) => d.state === 'running')) return sendJson(res, { error: 'Сначала дождитесь конца загрузки модели или остановите её.' }, 409);
    const whenFree = async () => {
      await imagesIdle();
      while (activeStreams > 0) await new Promise((r) => setTimeout(r, 500));
    };
    startUpdate(cfg.port, DATA, log, whenFree, () => shutdown('обновление'));
    return sendJson(res, updateState());
  }
  // ---------- Движок: сборка llama.cpp ----------
  if (p === '/api/engine' && m === 'GET') return sendJson(res, { build: await serverBuild(cfg.llama.server) });
  if (p === '/api/engine/check' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    try {
      const [build, last] = await Promise.all([serverBuild(cfg.llama.server), latestServer()]);
      return sendJson(res, { build, latest: last.build, sizeMb: Math.round(last.totalMb) });
    } catch (e) {
      return sendJson(res, { error: `Не удалось проверить: ${(e as Error).message}` }, 502);
    }
  }
  if (p === '/api/engine/update' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    try {
      // Новая сборка встаёт в папку Synapane; ту, что человек поставил сам, не трогаем
      await startServerDownload(freeEngine, useEngine);
    } catch (e) {
      return sendJson(res, { error: `Не удалось обновить: ${(e as Error).message}` }, 400);
    }
    return sendJson(res, { ok: true });
  }
  // ---------- Ночной режим ----------
  if (p === '/api/night' && m === 'GET') return sendJson(res, nightState());
  if (p === '/api/night/programs' && m === 'GET') return sendJson(res, await nightPrograms());
  if (p === '/api/night' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const q = JSON.parse(await readBody(req)) as NightRequest;
    if (q.do === 'start') await startNight(q.close.map(String), FINISHES.includes(q.finish) ? q.finish : 'none');
    else if (q.do === 'finish' && FINISHES.includes(q.finish)) setNightFinish(q.finish);
    else if (q.do === 'stop') stopNight();
    else if (q.do === 'forget') forgetNight();
    else if (q.do === 'seen') seenNight();
    else if (q.do === 'restore') return sendJson(res, { ...nightState(), failed: await restoreNight(), closed: [] });
    return sendJson(res, nightState());
  }
  // ---------- Первоначальная настройка ----------
  if (p === '/api/setup' && m === 'GET') {
    const model = cfg.llama.model && fs.existsSync(cfg.llama.model) ? cfg.llama.model : null;
    const server = findServer(cfg.llama.server, [llamaDir()]);
    const info: SetupInfo = {
      openIn: launchMode(),
      server,
      model,
      models: findModels(model, server, modelsDir()),
      lora: cfg.llama.lora?.path ?? null,
      gpu: gpuSummary(),
      ramMb: Math.round(os.totalmem() / 1048576),
      baseContextSize: cfg.llama.contextSize,
      contextScale: store.settings.model.contextScale,
      name: store.settings.profile.name,
      catalog: catalog(),
      downloads: downloads(),
      use: !store.settings.model.setupDone ? null : !cloud.state().connections.length ? 'local' : model ? 'both' : 'api',
    };
    return sendJson(res, info);
  }
  if (p === '/api/setup/pick' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { kind, start } = JSON.parse(await readBody(req)) as { kind: 'server' | 'model'; start?: string };
    const picked = await pickFile(typeof start === 'string' ? start : undefined, kind === 'server' ? 'server' : 'model');
    if (!picked) return sendJson(res, null);
    return sendJson(res, { path: picked, models: kind === 'model' ? modelsIn(path.dirname(picked)) : [] });
  }
  if (p === '/api/setup/downloads' && m === 'GET') return sendJson(res, downloads());
  // Страница «Модели»: включить другую модель — остальные настройки как были
  // Показать файл модели в Проводнике (например, чтобы удалить ненужную)
  if (p === '/api/model/reveal' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { model } = JSON.parse(await readBody(req)) as { model: string };
    // Модель чата (.gguf) или папка голосовой модели в data/voice
    const inside = (dir: string) => !!model && path.resolve(model).toLowerCase().startsWith(dir.toLowerCase() + path.sep);
    // …или модель для картинок в data/images
    if (!model || !(inside(voiceDir()) || inside(translatorDir()) || inside(imagesDir()) || /\.gguf$/i.test(model)) || !fs.existsSync(model))
      return sendJson(res, { error: 'Не нашёл файл модели.' }, 400);
    openOnTop(path.resolve(model), true);
    return sendJson(res, { ok: true });
  }
  // Удалить скачанную модель: чата, для картинок или голоса
  if (p === '/api/model/delete' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const id = String((JSON.parse(await readBody(req)) as { id: string }).id);
    if (cfg.llama.model && ownsFile(id, cfg.llama.model))
      return sendJson(res, { error: 'Эта модель сейчас включена. Сначала включите другую.' }, 409);
    if (isImageModel(id) && isDrawing()) return sendJson(res, { error: 'Дождитесь, пока закончится рисование.' }, 409);
    if (isVoiceModel(id)) stopVoice();
    if (isTranslator(id)) stopTranslator();
    try {
      await deleteModel(id);
    } catch (e) {
      return sendJson(res, { error: (e as Error).message }, 400);
    }
    log('Модель удалена:', id);
    return sendJson(res, { ok: true });
  }
  // Голосовой ввод: модели и распознавание (звук 16 кГц, моно, float32)
  if (p === '/api/voice/hush' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { on } = JSON.parse(await readBody(req)) as { on: boolean };
    hush(on === true && store.settings.voice.hush);
    return sendJson(res, { ok: true });
  }
  // Перевод описаний на английский: модели и сам перевод (на процессоре)
  if (p === '/api/translate/models' && m === 'GET') return sendJson(res, translators());
  if (p === '/api/translate' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { text } = JSON.parse(await readBody(req)) as { text: string };
    const file = translatorFile(store.settings.images.translator);
    if (!file) return sendJson(res, { error: 'Модель для перевода не скачана.' }, 400);
    try {
      return sendJson(res, { text: await toEnglish(bergamotDir(), file, String(text ?? '')) });
    } catch (e) {
      log('Перевод:', (e as Error).message);
      return sendJson(res, { error: 'Перевести не получилось. Попробуйте ещё раз.' }, 500);
    }
  }
  if (p === '/api/voice/models' && m === 'GET') return sendJson(res, voiceModels());
  if (p === '/api/voice/transcribe' && m === 'POST') {
    if (!sameOrigin(req, 'application/octet-stream')) return sendJson(res, { error: 'Нет доступа' }, 403);
    const id = store.settings.voice.model;
    if (!id) return sendJson(res, { error: 'Модель для голоса не выбрана.' }, 400);
    const raw = await readRaw(req);
    const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength - (raw.byteLength % 4)));
    try {
      return sendJson(res, { text: samples.length ? await transcribe(id, samples) : '' });
    } catch (e) {
      log('Голос:', (e as Error).message);
      return sendJson(res, { error: (e as Error).message }, 500);
    }
  }
  // Картинки: модели, рисование (модель чата на это время выгружается), галерея
  if (p === '/api/images/models' && m === 'GET') return sendJson(res, imageModels());
  if (p === '/api/images' && m === 'GET') return sendJson(res, listImages());
  if (p === '/api/images/draw' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { prompt, shape, label, edit } = JSON.parse(await readBody(req)) as { prompt: string; shape: ImageShape; label?: string; edit?: ImageEdit };
    const id = store.settings.images.model;
    if (!id) return sendJson(res, { error: 'Модель для картинок не выбрана. Скачайте её на странице «Модели».' }, 400);
    try {
      const job = startImage(id, String(prompt ?? ''), shape, String(label ?? ''), async (vramMb, ramMb) => {
        if (llama.status.state !== 'ready' || llama.status.asleep) return;
        // Обеим моделям хватает и видеопамяти, и оперативной — модель чата не трогаем, перезагружать её тяжело.
        // Большая модель чата часто лежит в оперативной памяти наполовину, тогда для рисования места нет
        const g = await gpuMemory();
        if (g && !gpuSummary()?.integrated && g.total - g.used >= vramMb && os.freemem() / 1048576 >= ramMb) return;
        // Модель чата загрузится сама при следующем сообщении (см. proxyCompletions)
        if (!(await llama.unload())) log('Модель чата выгружена на время рисования');
      }, edit);
      return sendJson(res, { id: job });
    } catch (e) {
      return sendJson(res, { error: (e as Error).message }, 400);
    }
  }
  if (p.startsWith('/api/images/jobs/')) {
    const [id, action] = p.slice('/api/images/jobs/'.length).split('/');
    if (action === 'cancel' && m === 'POST') {
      if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
      await cancelImage(id);
      return sendJson(res, { ok: true });
    }
    const job = imageJob(id);
    return job ? sendJson(res, job) : sendJson(res, { error: 'Нет такого задания' }, 404);
  }
  if (p.startsWith('/api/images/file/') && m === 'GET') {
    const file = imageFilePath(p.slice('/api/images/file/'.length).replace(/\.png$/i, ''));
    if (!file) return sendJson(res, { error: 'Нет такой картинки' }, 404);
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=31536000, immutable' });
    return res.end(await fsp.readFile(file));
  }
  if (p.startsWith('/api/images/') && m === 'DELETE') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    await deleteImage(p.slice('/api/images/'.length));
    return sendJson(res, { ok: true });
  }
  // Переключатель «V2»: дополнение LoRA рядом с моделью. Модель перезапускается с ним или без него.
  if (p === '/api/model/lora' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { on } = JSON.parse(await readBody(req)) as { on: boolean };
    const lora = on ? loraNear(cfg.llama.model) : undefined;
    if (on && !lora) return sendJson(res, { error: 'Не нашёл дополнение рядом с моделью.' }, 400);
    const file = path.join(DATA, 'config.json');
    let raw: Record<string, unknown> = {};
    try {
      raw = JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch {
      // файла нет — пишем заново
    }
    cfg.llama = { ...cfg.llama, lora: lora ? { path: lora, scale: LORA_SCALE } : undefined };
    raw = { ...raw, llama: { ...((raw.llama as object) ?? {}), lora: cfg.llama.lora ?? null } };
    await fsp.writeFile(file, JSON.stringify(raw, null, 2));
    log(lora ? 'Включаю дополнение: ' + lora : 'Выключаю дополнение');
    await llama.reconfigure(cfg.llama, cfg.modelName, store.settings.model.contextScale);
    return sendJson(res, { ok: true });
  }
  if (p === '/api/model/switch' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { model } = JSON.parse(await readBody(req)) as { model: string };
    if (isCloudId(String(model))) {
      try {
        await cloud.use(model);
      } catch (e) {
        return sendJson(res, { error: (e as Error).message }, 400);
      }
      log('Включена модель по API:', model);
      return sendJson(res, { ok: true });
    }
    if (!model || !fs.existsSync(model) || !/\.gguf$/i.test(model)) return sendJson(res, { error: 'Не нашёл файл модели.' }, 400);
    if (!cfg.llama.server || !fs.existsSync(cfg.llama.server)) return sendJson(res, { error: 'Не нашёл llama-server — пройдите настройку заново.' }, 400);
    await applySetup({ server: cfg.llama.server, model, contextScale: store.settings.model.contextScale });
    return sendJson(res, { ok: true });
  }
  if (p === '/api/setup/download' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { id } = JSON.parse(await readBody(req)) as { id: string };
    try {
      if (id === 'server') await startServerDownload(freeEngine);
      else if (isVoiceModel(String(id))) await startVoiceDownload(String(id));
      else if (isTranslator(String(id))) await startTranslatorDownload(String(id));
      else if (isImageModel(String(id))) await startImageDownload(String(id));
      else await startModelDownload(String(id));
    } catch (e) {
      return sendJson(res, { error: `Не удалось скачать: ${(e as Error).message}` }, 400);
    }
    return sendJson(res, { ok: true });
  }
  if (p === '/api/setup/download/discard' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    await discardDownload(String((JSON.parse(await readBody(req)) as { id: string }).id));
    return sendJson(res, { ok: true });
  }
  if (p === '/api/setup/download/cancel' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    cancelDownload(String((JSON.parse(await readBody(req)) as { id: string }).id));
    return sendJson(res, { ok: true });
  }
  if (p === '/api/setup' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const c = JSON.parse(await readBody(req)) as SetupChoice;
    const { local } = c;
    if (local) {
      if (!local.server || !fs.existsSync(local.server) || !/\.exe$/i.test(local.server))
        return sendJson(res, { error: 'Не нашёл llama-server по этому пути. Укажите файл заново.' }, 400);
      if (!local.model || !fs.existsSync(local.model) || !/\.gguf$/i.test(local.model))
        return sendJson(res, { error: 'Не нашёл файл модели. Укажите его заново.' }, 400);
    } else if (c.use !== 'api') return sendJson(res, { error: 'Выберите модель.' }, 400);
    await store.saveSettings({
      ...store.settings,
      ui: { ...store.settings.ui, openIn: c.openIn === 'app' ? 'app' : 'browser', ...(c.use ? { space: c.use === 'api' ? ('api' as const) : ('local' as const) } : {}) },
      profile: { ...store.settings.profile, name: String(c.name ?? '').trim().slice(0, 40) },
      model: { ...store.settings.model, setupDone: true },
      ...(c.voice !== undefined ? { voice: { ...store.settings.voice, model: c.voice } } : {}),
    });
    // Выбрали оба режима — может, начнут с API: видеокарту без спроса не занимаем
    if (local) await applySetup(local, c.use !== 'both');
    // Модель на компьютере больше не нужна — освобождаем видеокарту
    else if (llama.status.state === 'ready' && !llama.status.asleep) await llama.unload();
    return sendJson(res, { ok: true });
  }
  // «Попробовать снова» на экране ошибки: заново собрать интерфейс и/или запустить модель
  if (p === '/api/retry' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    log('Пробую запуститься снова');
    if (fatal) {
      fatal = null;
      building = ensureBuilt().catch((e) => {
        log((e as Error).message, (e as BuildError).details ?? '');
        fatal = { state: 'error', title: 'Synapane не запустился', message: (e as Error).message, details: (e as BuildError).details };
      });
    }
    if (llama.status.state === 'error') {
      llama.status = { state: 'loading', progress: 0, message: 'Запускаю модель…' };
      startModel();
    }
    return sendJson(res, { ok: true });
  }
  // ---------- Модели по API ----------
  if (p === '/api/cloud' && m === 'GET') return sendJson(res, cloud.state());
  if (p === '/api/cloud/usage' && m === 'GET') return sendJson(res, cloud.usage.list());
  // Расходы вместе с чатами переезжают на другой компьютер
  if (p === '/api/cloud/usage/share' && m === 'GET') return sendJson(res, await cloud.usage.share());
  if (p === '/api/cloud/usage/share' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    return sendJson(res, { added: await cloud.usage.take(JSON.parse(await readBody(req))) });
  }
  if (p === '/api/cloud/chats' && m === 'GET') return sendJson(res, store.chatCosts());
  if (p === '/api/usage' && m === 'GET') return sendJson(res, usage.list());
  if (p === '/api/cloud/balance' && m === 'GET') return sendJson(res, await cloud.balance().catch(() => null));
  if (p === '/api/cloud/key' && m === 'GET') return sendJson(res, await cloud.keyInfo().catch(() => null));
  if (p === '/api/cloud/models' && m === 'GET') {
    try {
      return sendJson(res, await cloud.list(url.searchParams.get('service') as CloudService));
    } catch (e) {
      return sendJson(res, { error: (e as Error).message }, 400);
    }
  }
  if (p.startsWith('/api/cloud/') && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const b = JSON.parse(await readBody(req)) as { service?: CloudService; key?: string; url?: string; id?: string };
    const known = b.service === 'openrouter' || b.service === 'openai' || b.service === 'custom';
    try {
      if (p === '/api/cloud/connect' && known) await cloud.connect(b.service!, String(b.key ?? ''), String(b.url ?? ''));
      else if (p === '/api/cloud/disconnect' && known) await cloud.disconnect(b.service!);
      else if (p === '/api/cloud/copy-key' && known) await cloud.copyKey(b.service!);
      else if (p === '/api/cloud/remove') await cloud.remove(String(b.id));
      else return sendJson(res, { error: 'Не найдено' }, 404);
    } catch (e) {
      return sendJson(res, { error: (e as Error).message }, 400);
    }
    return sendJson(res, cloud.state());
  }
  // Видеокарта: память, нагрузка, нагрев
  if (p === '/api/gpu') return sendJson(res, gpu.info(llama.modelMb, llama.onCpu));
  // «Освободить видеокарту» и обратная загрузка
  if (p === '/api/model/unload' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const why = await llama.unload();
    if (why) return sendJson(res, { error: why }, 409);
    log('Модель выгружена кнопкой «Освободить»');
    freed = true;
    stopClosedFolders();
    return sendJson(res, { ok: true });
  }
  if (p === '/api/model/wake' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    freed = false;
    runModel(imagesIdle().then(() => llama.wake()));
    return sendJson(res, { ok: true });
  }
  // «Работать в обычном браузере» с экрана установки: открываем вкладку и дальше запускаемся так же
  if (p === '/api/open-browser' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    await store.saveSettings({ ...store.settings, ui: { ...store.settings.ui, openIn: 'browser' } });
    log('Открываю в браузере по умолчанию');
    openInBrowser();
    return sendJson(res, { ok: true });
  }
  if (p === '/api/alive') return keepAlive(res, url.searchParams.get('standalone') === '1');
  // Установлен ли Synapane как приложение (окно установки спрашивает, пока не увидит «да»)
  if (p === '/api/app') return sendJson(res, { installed: !!installedAppId(), windowMode: launchMode() });
  // Модель работает только по просьбе окна Synapane — чужой сайт в браузере не может гонять её вхолостую
  if (p === '/api/chat/completions' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    // В интернет уходит только запрос, где окно само назвало модель по API. Сон модели на компьютере он не отодвигает
    const online = url.searchParams.get('cloud');
    if (online) return cloudCompletions(req, res, online);
    return whileWorking(() => proxyCompletions(req, res, url.searchParams.has('answer')));
  }

  // Картинки из чатов
  if (p === '/api/chat-images' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    return sendJson(res, { url: await store.keepImage(String(JSON.parse(await readBody(req)).image ?? '')) });
  }
  if (p.startsWith(CHAT_IMAGES) && m === 'GET') {
    const file = store.imageFile(p.slice(CHAT_IMAGES.length));
    const data = file && (await fsp.readFile(file).catch(() => null));
    if (!data) return sendJson(res, { error: 'Нет такой картинки' }, 404);
    res.writeHead(200, { 'content-type': IMAGE_MIME[path.extname(file).slice(1)], 'cache-control': 'max-age=31536000, immutable' });
    return res.end(data);
  }

  // Прикреплённые документы
  if (p === '/api/chat-docs' && m === 'POST') {
    if (!sameOrigin(req, 'application/octet-stream')) return sendJson(res, { error: 'Нет доступа' }, 403);
    return sendJson(res, { doc: await store.keepDoc(await readRaw(req), url.searchParams.get('type') ?? '') });
  }
  if (p === '/api/chat-docs/open' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { doc, name } = JSON.parse(await readBody(req));
    const file = store.docFile(String(doc));
    if (!file || !fs.existsSync(file)) return sendJson(res, { error: 'Файла уже нет.' }, 404);
    // Открываем копию с настоящим именем: правки в ней не испортят документ в чате
    const dir = path.join(os.tmpdir(), 'Synapane');
    const ext = path.extname(file);
    const base = path.basename(String(name ?? ''), path.extname(String(name ?? ''))).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 120) || 'Документ';
    const copy = path.join(dir, base + ext);
    await fsp.mkdir(dir, { recursive: true });
    // Копия уже открыта в Word — он её не отдаёт: показываем её же
    await fsp.copyFile(file, copy).catch((e) => {
      if (!fs.existsSync(copy)) throw e;
    });
    openOnTop(copy);
    return sendJson(res, { ok: true });
  }
  if (p.startsWith('/api/chat-docs/') && m === 'GET') {
    const file = store.docFile(p.slice('/api/chat-docs/'.length));
    const data = file && (await fsp.readFile(file).catch(() => null));
    if (!data) return sendJson(res, { error: 'Нет такого документа' }, 404);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'max-age=31536000, immutable' });
    return res.end(data);
  }

  // Чаты
  if (p === '/api/chats' && m === 'GET') return sendJson(res, listChatSummaries(store.chats.values()));
  if (p === '/api/chats' && m === 'DELETE') {
    const gone = [...store.chats.values()].map((c) => c.folder);
    await store.deleteAllChats();
    stopForgotten(gone);
    return sendJson(res, { ok: true });
  }
  if (p === '/api/search') return sendJson(res, searchChats(store.chats.values(), url.searchParams.get('q') ?? ''));
  if (p === '/api/artifacts') return sendJson(res, artifactsFromChats(store.chats.values()));
  if (p.startsWith('/api/chats/')) {
    const id = idOf('/api/chats/');
    if (!id) return sendJson(res, { error: 'Неверный id' }, 400);
    if (m === 'GET') {
      const chat = store.chats.get(id);
      return sendJson(res, chat && url.searchParams.has('full') ? await store.withImages(chat) : (chat ?? null));
    }
    if (m === 'PUT') {
      await store.saveChat({ ...JSON.parse(await readBody(req)), id });
      return sendJson(res, { ok: true });
    }
    if (m === 'DELETE') {
      const gone = store.chats.get(id)?.folder;
      await store.deleteChat(id);
      stopForgotten([gone]);
      return sendJson(res, { ok: true });
    }
  }

  // Проекты
  if (p === '/api/projects' && m === 'GET')
    return sendJson(res, listProjectSummaries(store.projects.values(), store.chats.values()));
  if (p.startsWith('/api/projects/')) {
    const id = idOf('/api/projects/');
    if (!id) return sendJson(res, { error: 'Неверный id' }, 400);
    if (m === 'GET') return sendJson(res, store.projects.get(id) ?? null);
    if (m === 'PUT') {
      await store.saveProject({ ...JSON.parse(await readBody(req)), id });
      return sendJson(res, { ok: true });
    }
    if (m === 'DELETE') {
      const folder = store.projects.get(id)?.folder;
      const { gone } = await store.deleteProject(id, url.searchParams.get('space') === 'api' ? 'api' : 'local');
      if (folder && gone) logStopped(stopFolderCommands(folder));
      return sendJson(res, { ok: true });
    }
  }

  // Рабочая папка: выбор в окне Windows и инструменты модели
  if (p === '/api/folders' && m === 'GET') return sendJson(res, folders.list());
  if (p === '/api/folders/open' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { folder } = JSON.parse(await readBody(req));
    openFolder = typeof folder === 'string' && folder ? folder : null;
    stopClosedFolders();
    return sendJson(res, { ok: true });
  }
  // Панель справа: дерево папки, просмотр файла, изменения агента и их откат
  if (/^\/api\/files\/(list|names|read|changes|revert)$/.test(p) && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const b = JSON.parse(await readBody(req));
    try {
      if (p.endsWith('/list')) return sendJson(res, await listFolder(folders, b.folder, b.path));
      if (p.endsWith('/names')) return sendJson(res, await folderFiles(folders, b.folder));
      if (p.endsWith('/read')) return sendJson(res, await openFileText(folders, b.folder, b.path));
      if (p.endsWith('/changes')) return sendJson(res, await folderChanges(folders, b.folder, b.turns));
      const r = await revertChanges(folders, b.folder, b.turns, b.path);
      log('Откат из панели:', r.restored.length, 'вернул,', r.failed.length, 'не вышло');
      return sendJson(res, r);
    } catch (e) {
      return sendJson(res, { error: (e as Error).message }, 400);
    }
  }
  // «Открыть» документ (Word, PowerPoint…) или «Показать в папке»
  if (p === '/api/files/open' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { folder, path: rel, reveal } = JSON.parse(await readBody(req));
    try {
      await openDocument(folders, String(folder ?? ''), String(rel ?? ''), reveal === true);
      return sendJson(res, { ok: true });
    } catch (e) {
      return sendJson(res, { error: (e as Error).message }, 400);
    }
  }
  // Память о пользователе: прочитать, записать факт от модели, очистить
  if (p === '/api/memory') {
    if (m === 'GET') return sendJson(res, { facts: await memory.list() });
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    if (m === 'POST') return sendJson(res, await memory.remember(JSON.parse(await readBody(req))));
    if (m === 'DELETE') {
      await memory.clear();
      return sendJson(res, { ok: true });
    }
  }
  // Папка для документов из обычного чата (без проекта): Документы\Synapane
  if (p === '/api/files/docs-folder' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    return sendJson(res, { path: docsFolder(folders) });
  }
  // Откат изменений одного ответа модели
  if (p === '/api/tools/undo' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { turn } = JSON.parse(await readBody(req));
    const r = await undoTurn(String(turn ?? ''));
    log('Откат:', r.restored.length, 'вернул,', r.failed.length, 'не вышло');
    return sendJson(res, r);
  }
  if ((p === '/api/folders/pick' || p === '/api/folders/new' || p === '/api/tools') && m === 'POST') {
    // Пишем на диск — только по просьбе нашего же окна, не чужой страницы из браузера
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    if (p === '/api/folders/pick') {
      const picked = await pickFolder(folders.list()[0]);
      if (!picked) return sendJson(res, { path: null });
      try {
        folders.add(picked);
      } catch (e) {
        return sendJson(res, { error: (e as Error).message }, 400);
      }
      log('Рабочая папка:', picked);
      return sendJson(res, { path: picked });
    }
    if (p === '/api/folders/new') {
      const dir = newFolder(folders, JSON.parse(await readBody(req))?.name);
      log('Новая рабочая папка:', dir);
      return sendJson(res, { path: dir });
    }
    const { folder, name, args, turn } = JSON.parse(await readBody(req));
    // «Стоп» в окне обрывает запрос — обрываем и команду
    const ac = new AbortController();
    res.on('close', () => !res.writableEnded && ac.abort());
    if (name === 'run_command') log('Команда:', folder, String(args?.command ?? '').slice(0, 300));
    const result = await whileWorking(() => runTool(folders, folder, name, args, { turn: typeof turn === 'string' ? turn : undefined, signal: ac.signal }));
    if (name !== 'list_files' && name !== 'read_file' && name !== 'read_output')
      log(`Инструмент ${name}:`, String(args?.path ?? args?.from ?? ''), result.ok ? 'ок' : result.output.slice(-300));
    return sendJson(res, result);
  }

  // Интернет для модели — только пока он включён
  if (p === '/api/web' && m === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, { error: 'Нет доступа' }, 403);
    const { name, args, space } = JSON.parse(await readBody(req)) as { name: string; args: unknown; space?: Space };
    if (!store.settings.chat[space === 'api' ? 'webApi' : 'web']) return sendJson(res, { ok: false, output: 'Интернет выключен пользователем.' });
    const ac = new AbortController();
    res.on('close', () => !res.writableEnded && ac.abort());
    return sendJson(res, await whileWorking(() => webTool(name, args, ac.signal)));
  }

  // Настройки
  if (p === '/api/settings' && m === 'GET') return sendJson(res, store.settings);
  if (p === '/api/settings' && m === 'PUT') {
    const before = store.settings.model;
    await store.saveSettings(JSON.parse(await readBody(req)));
    const after = store.settings.model;
    if (!store.settings.ui.keepAwake) letSleep();
    llama.boost = after.boost;
    // Перезапуск идёт в фоне: окно следит за ним через /api/status
    // Выгруженную модель ради ускорения не грузим: оно включится при следующей загрузке
    const boosted = after.boost !== before.boost && !(llama.status.state === 'ready' && llama.status.asleep);
    // Открыт режим «API», а модель на компьютере выгружена — не грузим её, новый размер пригодится потом
    if (store.settings.ui.space === 'api' && llama.status.state === 'ready' && llama.status.asleep) llama.keepScale(after.contextScale);
    else if (after.contextScale !== before.contextScale || boosted) applyContextScale(after.contextScale).catch((e) => log('Перезапуск модели:', (e as Error).message));
    return sendJson(res, { ok: true });
  }

  sendJson(res, { error: 'Не найдено' }, 404);
}

/** Долгая работа: ответ модели, команды агента, рисование (окно всё время спрашивает, сколько готово). */
const longWork = (req: http.IncomingMessage) =>
  req.method === 'POST' ? req.url === '/api/chat/completions' || req.url === '/api/tools' : !!req.url?.startsWith('/api/images/jobs/');

const server = http.createServer((req, res) => {
  if (store.settings.ui.keepAwake && longWork(req)) res.on('close', stayAwake());
  handle(req, res).catch((e) => {
    log('Ошибка:', req.method, req.url, (e as Error).stack ?? e);
    if (!res.headersSent) sendJson(res, { error: (e as Error).message }, 500);
    else res.end();
  });
});

// ---------- Выключение ----------

let shuttingDown = false;
function shutdown(reason: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('Выключаюсь:', reason);
  llama.stop();
  gpu.stop();
  stopVoice();
  stopHush();
  stopNightHelper();
  letSleep();
  stopImages();
  stopTranslator();
  server.close();
  // Ждём, пока остановится запущенное агентом: иначе оно останется работать и не даст удалить папку
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  void Promise.all([wait(300), Promise.race([stopAllCommands().catch(() => {}), wait(8000)])]).then(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('Ctrl+C'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('exit', () => {
  llama.stop();
  stopAllCommandsNow();
  stopVoice();
  stopImages();
  stopTranslator();
});

// Все окна закрыты дольше нескольких секунд (перезагрузка страницы успевает переподключиться) — выключаемся.
// Пока модель отвечает, не выключаемся.
const startedAt = Date.now();
setInterval(() => {
  const idle = everConnected && aliveCount === 0 && activeStreams === 0;
  if (idle && Date.now() - lastDisconnect > cfg.shutdownAfterSeconds * 1000) shutdown('окно закрыто');
  // Окно так и не открылось за 3 минуты — не держим модель в видеокарте зря
  if ((OPEN_WINDOW || UPDATED) && !everConnected && Date.now() - startedAt > 180_000) shutdown('окно не открылось');
}, 2000);

// ---------- Старт ----------

// Сначала занимаем адрес, потом собираем интерфейс: второй запуск ярлыка во время сборки увидит,
// что Synapane уже работает, и просто откроет окно (раньше он начинал вторую сборку и падал).
let building: Promise<void> | null = null;

server.on('error', async (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE') {
    log('Не удалось запустить помощника:', e.message);
    process.exit(1);
  }
  // Другой запуск успел раньше — пользуемся им
  log('Synapane уже запускается в другом процессе — открываю его окно');
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(URL_SELF + '/api/status', { signal: AbortSignal.timeout(1500) });
      if (r.ok) break;
    } catch {
      // ещё не готов
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  if (OPEN_WINDOW) openWindow(false, launchMode());
  process.exit(0);
});

server.listen(cfg.port, '127.0.0.1', async () => {
  log(`Synapane работает: ${URL_SELF}`);
  startModel(true);
  building = ensureBuilt().catch((e) => {
    log((e as Error).message, (e as BuildError).details ?? '');
    fatal = {
      state: 'error',
      title: 'Synapane не запустился',
      message: (e as Error).message,
      details: (e as BuildError).details,
    };
  });
  await building;
  if (OPEN_WINDOW) openWindow(true, launchMode());
});
