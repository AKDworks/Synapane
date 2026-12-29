/*
 * ЗАГЛУШКА (mock) для npm run dev: притворяется помощником Synapane и моделью.
 * Настоящий помощник подключает real.ts с тем же интерфейсом SynapaneApi.
 */
import type {
  CatalogModel,
  DownloadState,
  GalleryImage,
  ImageJob,
  ImageModel,
  VoiceModel,
  ApiMessage,
  ChatCompletionChunk,
  ChatCompletionRequest,
  ChatSummary,
  FileChange,
  ArtifactSummary,
  GpuInfo,
  SetupInfo,
  SetupModel,
  ModelStatus,
  NightState,
  Project,
  ProjectSummary,
  SearchResult,
  Settings,
  StoredChat,
  SynapaneApi,
  ToolResult,
  CloudModel,
  CloudState,
  CloudUsageDay,
} from './types';
import { CLOUD_FULL, DEFAULT_SETTINGS, MAX_CLOUD_MODELS, inSpace, isCloudId, spaceOf, withDefaults, type Space } from './types';
import { REPLIES_GENERAL, REPLY_ARTIFACT, REPLY_EDIT, REPLY_CODE, REPLY_IMAGE, REPLY_TABLE, SEED_CHATS, SEED_CLOUD_CHATS, SEED_PROJECTS, SEED_FILES, SEED_UNDO, type MockReply } from './mock-data';
import { artifactsFromChats } from '../artifacts';
import { applyMemory } from '../memory';
import { diffText } from '../diff';
import { mockCloudModels, mockCloudUsage, mockDays } from './mock-cloud';
import { listChatSummaries, listProjectSummaries, searchChats } from './logic';

const TOKENS_PER_SECOND = 15;
const LOADING_MS = 3500;
let startedAt = Date.now();
/** Заглушка «перезапускает модель», когда меняют размер памяти. */
let loadingMs = LOADING_MS;

// ---------- Видеокарта (изображаем 12 ГБ, модель занимает 7,4 ГБ) ----------
const GPU_TOTAL = 12288;
const GPU_MODEL = 7577;
const GPU_OTHER = 900;
/** Модель выгружена кнопкой «Освободить» или ещё не загружалась с запуска. */
let asleep = true;
/** Synapane только запустился: модель ждёт выбора в окне запуска. */
let idleStart = true;
/** Модели по API: что подключено и добавлено. ?cloud — как будто уже подключили. */
const cloudDemo = new URLSearchParams(window.location.search).has('cloud');
let mockCloud: CloudState = {
  connections: cloudDemo ? [{ service: 'openrouter', name: 'OpenRouter', hasKey: true }] : [],
  models: cloudDemo ? mockCloudModels('openrouter').slice(0, 3) : [],
  current: null,
};
/** Как на сервере: модель для новых чатов — включённая или первая из добавленных. */
const cloudState = (): CloudState => structuredClone({ ...mockCloud, current: mockCloud.models.find((m) => m.id === mockCloud.current)?.id ?? mockCloud.models[0]?.id ?? null });
/** До какого времени модель «пишет ответ» — видеокарта нагружена. */
let busyUntil = 0;
const gpuLoad: number[] = [];
let gpuTemp = 44;
const sampleGpu = () => {
  const busy = !asleep && Date.now() < busyUntil;
  const load = asleep ? Math.round(Math.random() * 3) : busy ? 84 + Math.round(Math.random() * 14) : 2 + Math.round(Math.random() * 6);
  gpuLoad.push(load);
  if (gpuLoad.length > 30) gpuLoad.shift();
  gpuTemp += (42 + load * 0.3 - gpuTemp) * 0.25;
};
for (let i = 0; i < 30; i++) sampleGpu();
setInterval(sampleGpu, 2000);

// ---------- Первоначальная настройка (заглушка: выдуманные пути и модели) ----------
const MOCK_MODELS_DIR = 'C:\\llama.cpp\\models';
const MOCK_MODELS: SetupModel[] = [
  {
    path: MOCK_MODELS_DIR + '\\Qwen4-35B-A3B-Heretic-IQ3_M.gguf',
    name: 'Qwen4 35B A3B Heretic',
    vision: true,
    thinking: true,
    tools: true,
    sizeMb: 26_454,
    tableMb: 10_987,
    maxContext: 262_144,
    lora: MOCK_MODELS_DIR + '\\Qwen4-35B-A3B-Heretic-V2-DenseOnly.gguf',
  },
  { path: MOCK_MODELS_DIR + '\\gemma-4-12b-it-Q4_K_M.gguf', name: 'Gemma 4 12B', vision: true, thinking: true, tools: true, sizeMb: 6_750, maxContext: 262_144 },
  { path: MOCK_MODELS_DIR + '\\Qwen3.5-9B-Q4_K_M.gguf', name: 'Qwen3.5 9B', vision: true, thinking: true, tools: true, sizeMb: 5_417, maxContext: 262_144 },
];
/** ?fresh — мастер как на новом компьютере: ни llama-server, ни моделей (проверить скачивание). */
const fresh = new URLSearchParams(window.location.search).has('fresh');
const MOCK_CATALOG: CatalogModel[] = ([
  { id: 'qwen3.5-4b', vision: true, thinking: true, tools: true, maxContext: 262144, quant: 'Q4_K_M', name: 'Qwen3.5 4B', family: 'qwen', desc: 'Компактная модель для простых задач', sizeMb: 2614, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=Qwen3.5-4B' },
  { id: 'qwen3.5-9b', vision: true, thinking: true, tools: true, maxContext: 262144, quant: 'Q4_K_M', name: 'Qwen3.5 9B', family: 'qwen', desc: 'Сбалансированная модель на каждый день', sizeMb: 5417, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=Qwen3.5-9B' },
  { id: 'qwen3.8-27b', vision: true, thinking: true, tools: true, maxContext: 262144, quant: 'Q4_K_M', name: 'Qwen3.8 27B', family: 'qwen', desc: 'Глубокие рассуждения, умеренная скорость', sizeMb: 15797, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=Qwen3.8-27B' },
  { id: 'qwen4-35b-a3b', vision: true, thinking: true, tools: true, maxContext: 1048576, quant: 'Q4_K_M', name: 'Qwen4 35B A3B', family: 'qwen', desc: 'Флагман линейки Qwen', sizeMb: 33555, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=Qwen4-35B-A3B' },
  { id: 'qwen4-35b-a3b-heretic', vision: true, thinking: true, tools: true, maxContext: 1048576, quant: 'IQ3_M', name: 'Qwen4 35B A3B Heretic', family: 'qwen', desc: 'Флагман Qwen без цензуры', sizeMb: 26454, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=Qwen4-35B-A3B-Heretic' },
  { id: 'gemma-4-e4b', vision: true, thinking: true, tools: true, maxContext: 131072, quant: 'Q4_K_M', name: 'Gemma 4 E4B', family: 'gemma', desc: 'Компактная и отзывчивая', sizeMb: 4747, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=gemma-4-E4B' },
  { id: 'gemma-4-12b', vision: true, thinking: true, tools: true, maxContext: 262144, quant: 'Q4_K_M', name: 'Gemma 4 12B', family: 'gemma', desc: 'Высокое качество при умеренных требованиях', sizeMb: 6792, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=gemma-4-12b' },
  { id: 'gemma-4-26b-a4b', vision: true, thinking: true, tools: true, maxContext: 262144, quant: 'Q4_K_M', name: 'Gemma 4 26B A4B', family: 'gemma', desc: 'Высокое качество на высокой скорости', sizeMb: 16162, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=gemma-4-26B-A4B' },
  { id: 'nemotron-3.5-bolt-e4b', vision: true, thinking: true, tools: true, maxContext: 131072, quant: 'Q4_K_XL', name: 'Nemotron 3.5 Bolt E4B', family: 'nvidia', desc: 'Компактная модель от NVIDIA', sizeMb: 4826, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=Nemotron-3.5-Bolt' },
  { id: 'lfm2.5-24b-a2b', vision: false, thinking: true, tools: true, maxContext: 131072, quant: 'Q4_K_XL', name: 'LFM2.5 24B A2B', family: 'liquid', desc: 'Максимальная скорость, работает только с текстом', sizeMb: 14188, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=LFM2.5-24B-A2B' },
  { id: 'glm-4.7-flash', vision: false, thinking: true, tools: true, maxContext: 202752, quant: 'Q4_K_XL', name: 'GLM-4.7-Flash 30B A3B', family: 'zhipu', desc: 'Сильна в коде и работе с инструментами, только текст', sizeMb: 16709, link: 'https://huggingface.co/models?library=gguf&sort=downloads&search=GLM-4.7-Flash' },
] as Omit<CatalogModel, 'builds'>[]).map((c) => {
  // Сборки: легче основной, основная и две точнее — как на сервере, размеры примерные
  const table = c.id.startsWith('qwen4-35b') ? 10_987 : 0;
  const sized = (quant: string, k: number, main = false) => ({ id: main ? c.id : `${c.id}@${quant}`, quant, sizeMb: Math.round((c.sizeMb - table) * k) + table, ...(table ? { tableMb: table } : {}) });
  return { ...c, builds: [sized(c.quant === 'IQ3_M' ? 'IQ2_M' : 'Q3_K_XL', 0.8), sized(c.quant!, 1, true), sized('Q6_K', 1.32), sized('Q8_0', 1.7)] };
});
const mockBuild = (id: string) => MOCK_CATALOG.flatMap((c) => c.builds).find((b) => b.id === id);
/** Заглушка скачивания: полоска идёт около 8 секунд. */
/** Модели для голоса (как на сервере); скачанных в заглушке сначала нет. */
const MOCK_VOICE: VoiceModel[] = [
  { id: 'gigaam-v4', name: 'GigaAM v4', author: 'Сбер', family: 'salute', link: 'https://huggingface.co/ai-sage/GigaAM-v4', desc: 'Лучшая точность для русского, с пунктуацией', langs: 'Русский, английский', sizeMb: 159 },
  { id: 'zipformer-ru', name: 'Zipformer RU', author: 'k2', family: 'k2', link: 'https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-ru-2025-04-20', desc: 'Лёгкая, для слабых процессоров', langs: 'Русский', sizeMb: 57 },
  { id: 'vosk-small-ru', name: 'Vosk Small RU', author: 'Alpha Cephei', family: 'vosk', link: 'https://huggingface.co/alphacep/vosk-model-small-ru', desc: 'Минимальный размер', langs: 'Русский', sizeMb: 23 },
  { id: 'moonshine-base-en', name: 'Moonshine Base', author: 'Moonshine AI', family: 'moonshine', link: 'https://huggingface.co/moonshine-ai/moonshine-base', desc: 'Быстрая и точная для английского', langs: 'Английский', sizeMb: 106 },
];

const MOCK_TRANSLATE: VoiceModel[] = [
  { id: 'firefox-ru-en', name: 'Firefox RU-EN', author: 'Mozilla', family: 'firefox', link: 'https://github.com/mozilla/translations', desc: 'Маленькая, переводит мгновенно', langs: 'Русский', sizeMb: 25 },
];

const MOCK_IMAGE: ImageModel[] = [
  { id: 'z-image-turbo', name: 'Z-Image Turbo', author: 'Tongyi-MAI', family: 'tongyi', link: 'https://huggingface.co/Tongyi-MAI/Z-Image-Turbo', desc: 'Быстрая, фотореалистичная', fits: true, sizeMb: 6387 },
  { id: 'flux2-klein-4b', name: 'FLUX.2 klein 4B', author: 'Black Forest Labs', family: 'bfl', link: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B', desc: 'Самая лёгкая и быстрая, для слабых видеокарт', fits: true, edit: true, sizeMb: 5187 },
  { id: 'flux3-klein', name: 'FLUX 3 Image Klein', author: 'Black Forest Labs', family: 'bfl', link: 'https://huggingface.co/black-forest-labs/flux-3-image-klein', desc: 'Рисует и правит изображения по образцам', fits: true, edit: true, lettering: true, sizeMb: 6451 },
  { id: 'qwen-image-2.1-turbo', name: 'Qwen-Image 2.1 Turbo', author: 'Qwen', family: 'qwen', link: 'https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo', desc: 'Больше всего возможностей, самая тяжёлая', fits: false, edit: true, lettering: true, sizeMb: 13077 },
];
// Как у помощника: одна модель — несколько сборок подряд, от лёгкой к точной
const buildsFor = (id: string, main: string, more: [quant: string, mb: number][]) => {
  const i = MOCK_IMAGE.findIndex((m) => m.id === id);
  const m = MOCK_IMAGE[i];
  const all = [{ ...m, base: id, quant: main }, ...more.map(([quant, sizeMb]) => ({ ...m, id: `${id}@${quant}`, base: id, quant, sizeMb }))];
  MOCK_IMAGE.splice(i, 1, ...all.sort((a, b) => a.sizeMb - b.sizeMb));
};
buildsFor('z-image-turbo', 'Q4_K', [['Q6_K', 7721], ['Q8_0', 8975]]);
buildsFor('flux2-klein-4b', 'Q4_K_M', [['Q6_K', 5954], ['Q8_0', 6804]]);
buildsFor('flux3-klein', 'Q4_K_XL', [['Q6_K', 7281], ['Q8_0', 8514]]);
// Одна модель для картинок уже скачана: видна страница с полем ввода, а не предложение скачать
if (!fresh) MOCK_IMAGE[0].path = MOCK_MODELS_DIR + '\\z-image-turbo-Q4_K.gguf';
/** Галерея заглушки: картинки — цветные градиенты (SVG), рисуются за пару секунд. */
const mockGallery: (GalleryImage & { url: string })[] = [];
let mockUpdateAt = 0;
let mockBuildNo = 13120;

// Ночной режим: ?night=count — идёт отсчёт, ?night=done — работа закончена
const NIGHT = new URLSearchParams(location.search).get('night');
const mockPrograms = [
  { name: 'Discord', mb: 1164, gpuMb: 92 },
  { name: 'Steam', mb: 538, gpuMb: 83 },
  { name: 'Overwolf', mb: 420, gpuMb: 121 },
  { name: 'WhatsApp', mb: 312, gpuMb: 44 },
  { name: 'Wallpaper Engine', mb: 38, gpuMb: 266 },
  { name: 'Microsoft Word', mb: 264, gpuMb: 0 },
  { name: 'Spotify', mb: 236, gpuMb: 31 },
].map((x) => ({ ...x, id: x.name, icon: null, picked: false }));
let mockNight: NightState = {
  on: NIGHT === 'count',
  finish: 'sleep',
  since: NIGHT === 'count' ? Date.now() - 4 * 3600_000 : null,
  closing: null,
  closed: NIGHT ? mockPrograms.slice(0, 4).map(({ name, icon }) => ({ name, icon })) : [],
  stayed: [],
  freedMb: 0,
  freedGpuMb: 0,
  doneAt: NIGHT === 'done' ? Date.now() - 5 * 3600_000 : null,
  actAt: NIGHT === 'count' ? Date.now() + 60_000 : null,
};
let tellNight: (s: NightState) => void = () => {};
const setMockNight = (p: Partial<NightState>) => tellNight((mockNight = { ...mockNight, ...p }));
const mockImageJobs = new Map<string, ImageJob & { cancel?: boolean }>();
const SHAPES = { square: [1024, 1024], portrait: [832, 1216], landscape: [1216, 832] } as const;
function mockPicture(prompt: string, w: number, h: number) {
  let hash = 0;
  for (const ch of prompt) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const a = hash % 360;
  const b = (a + 60 + (hash % 90)) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${a},70%,55%)"/><stop offset="1" stop-color="hsl(${b},60%,30%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.62}" cy="${h * 0.38}" r="${Math.min(w, h) * 0.18}" fill="hsla(${(a + 180) % 360},80%,80%,.55)"/></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

const mockJobs = new Map<string, DownloadState>();
function mockDownload(id: string) {
  const voice = [...MOCK_VOICE, ...MOCK_TRANSLATE].find((v) => v.id === id);
  const image = MOCK_IMAGE.find((v) => v.id === id);
  const totalMb = id === 'server' ? 624 : (voice?.sizeMb ?? image?.sizeMb ?? mockBuild(id)?.sizeMb ?? 1000);
  const job: DownloadState = { id, state: 'running', doneMb: mockJobs.get(id)?.doneMb ?? 0, totalMb };
  mockJobs.set(id, job);
  const t = window.setInterval(() => {
    if (job.state !== 'running') return window.clearInterval(t);
    job.doneMb = Math.min(totalMb, job.doneMb + totalMb / 16);
    if (job.doneMb >= totalMb) {
      window.clearInterval(t);
      job.state = 'done';
      job.path = id === 'server' ? 'C:\\Synapane\\data\\llama.cpp\\llama-server.exe' : `C:\\Synapane\\data\\models\\${id.split('@')[0]}\\${id.split('@')[0]}-${mockBuild(id)?.quant ?? 'Q4_K_M'}.gguf`;
      const item = voice ?? image ?? mockBuild(id);
      if (item) item.diskMb = totalMb;
      if (voice) voice.path = `C:\\Synapane\\data\\voice\\${id}`;
      if (image) image.path = `C:\\Synapane\\data\\images\\models\\diffusion_models\\${id}.gguf`;
      else if (!voice && id !== 'server') {
        const c = MOCK_CATALOG.find((x) => x.id === id.split('@')[0])!;
        const b = mockBuild(id)!;
        b.path = job.path;
        MOCK_MODELS.push({ path: job.path, name: c.name, sizeMb: b.sizeMb, tableMb: b.tableMb });
      }
    }
  }, 500);
}

/** Модель, выбранная в мастере настройки (её имя показывается под полем ввода). */
let mockModelName = MOCK_MODELS[0].name;
/** Включённая модель (страница «Модели»). */
let mockCurrent: string | null = fresh ? null : MOCK_MODELS[0].path;
let mockLora: string | null = null;
/** Настройку прошли — в этой вкладке больше не показываем (перезагрузка страницы её не сбрасывает). */
const setupDone = () => sessionStorage.getItem('mock-setup-done') === '1' || new URLSearchParams(window.location.search).has('skip-setup');

/** Модель на компьютере настроена (в мастере выбрали не только API). */
const localDone = () => sessionStorage.getItem('mock-no-local') !== '1';

const wakeMock = () => {
  if (!asleep) return;
  asleep = false;
  idleStart = false;
  startedAt = Date.now();
  loadingMs = 2500;
};

let facts: string[] = [];
const chats = new Map<string, StoredChat>(SEED_CHATS.map((c) => [c.id, structuredClone(c)]));
const projects = new Map<string, Project>(SEED_PROJECTS.map((p) => [p.id, structuredClone(p)]));
if (cloudDemo) {
  // Несколько чатов по API и проект, который виден в обоих режимах
  for (const c of SEED_CLOUD_CHATS) chats.set(c.id, structuredClone(c));
  for (const [id, k] of [['api-parser', 1], ['api-letter', 2], ['bot-remind', 0], ['seed-3', 2], ['seed-4', 1]] as const) {
    const c = chats.get(id)!;
    const m = mockCloud.models[k];
    // Облачная модель быстрее, под ответом стоит его цена
    for (const a of c.messages)
      if (a.stats) {
        const tokensPerSecond = a.stats.tokensPerSecond * 2.3;
        const durationMs = Math.round((a.stats.tokens / tokensPerSecond) * 1000) + 900;
        a.stats = { ...a.stats, model: m.id, tokensPerSecond, durationMs, cost: (1400 * m.priceIn! + a.stats.tokens * m.priceOut!) / 1e6 };
        a.reasoningMs = 900;
      }
    chats.set(id, { ...c, space: 'api', model: m.id });
  }
  projects.set('p-bot', { ...projects.get('p-bot')!, spaces: ['local', 'api'] });
}
/** Режим, который открыла настройка: перезагрузка страницы его не сбрасывает. */
const savedSpace: Space = sessionStorage.getItem('mock-space') === 'api' ? 'api' : 'local';
let settings: Settings = withDefaults({
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, space: savedSpace },
  model: { ...DEFAULT_SETTINGS.model, setupDone: setupDone() },
  images: { model: fresh ? null : MOCK_IMAGE[0].id, translator: null },
});
let generalIndex = 0;

const noBoost = new URLSearchParams(window.location.search).has('no-boost');
let noticedAt = 0;
function mockNoBoost() {
  const why = 'Не хватает оперативной памяти: нужно 22 ГБ, свободно 20 ГБ.';
  const first = noticedAt !== startedAt;
  noticedAt = startedAt;
  return { boost: { on: false, why }, ...(first ? { notice: `Ускорение не включилось. ${why}` } : {}) };
}
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function textOf(m: ApiMessage): string {
  return typeof m.content === 'string'
    ? m.content
    : m.content.map((p) => (p.type === 'text' ? p.text : '')).join(' ');
}

function pickReply(messages: ApiMessage[]): MockReply {
  const last = messages[messages.length - 1];
  const fileNames = [...textOf(last).matchAll(/<file name="([^"]+)"/g)].map((m) => m[1]);
  if (fileNames.length) {
    return {
      reasoning: `Пользователь прикрепил файлы (${fileNames.length} шт.). Их содержимое пришло мне как текст — можно отвечать по нему.`,
      content: `Получил ${fileNames.length > 1 ? 'файлы' : 'файл'}:\n\n${fileNames
        .slice(0, 12)
        .map((n) => `- \`${n}\``)
        .join('\n')}${fileNames.length > 12 ? `\n- …и ещё ${fileNames.length - 12}` : ''}\n\n*(Заглушка: содержимое я не анализирую. Настоящая модель отвечает по тексту этих файлов.)*`,
    };
  }
  const hasImage = Array.isArray(last.content) && last.content.some((p) => p.type === 'image_url');
  if (hasImage) return REPLY_IMAGE;
  const t = textOf(last).toLowerCase();
  // Просят поправить, а в чате уже есть артефакт — отвечаем правкой кусками
  const hasArtifact = messages.some((m) => m.role === 'assistant' && /```html/.test(textOf(m)));
  if (hasArtifact && /исправ|поправ|измени|поменя|сделай .*(крупн|больш|меньш|цвет|оранж)|крупнее/.test(t)) return REPLY_EDIT;
  if (/страниц|сайт|игр|приложен|html|svg|рисун|схем|артефакт|секундомер|таймер/.test(t)) return REPLY_ARTIFACT;
  if (/код|функц|python|скрипт|программ|js|javascript/.test(t)) return REPLY_CODE;
  if (/таблиц|сравн/.test(t)) return REPLY_TABLE;
  const r = REPLIES_GENERAL[generalIndex % REPLIES_GENERAL.length];
  generalIndex++;
  return r;
}

/** Режет текст на «токены» примерно по 3–4 символа, как настоящая модель. */
function tokenize(text: string): string[] {
  return text.match(/\s*[^\s]{1,4}|\s+/g) ?? [];
}

// ---------- Рабочая папка: «диск» в памяти и сценарий агента ----------

type AgentReply = MockReply & { toolCalls?: { name: string; args: Record<string, unknown> }[] };

const DEMO_ROOT = 'C:\\Users\\user\\Documents';
let mockFolders: string[] = SEED_PROJECTS.flatMap((p) => (p.folder ? [p.folder] : []));
/** папка → (путь файла → текст) */
const disk = new Map<string, Map<string, string>>(Object.entries(SEED_FILES).map(([f, files]) => [f, new Map(Object.entries(files))]));
const filesOf = (folder: string) => {
  if (!disk.has(folder)) disk.set(folder, new Map());
  return disk.get(folder)!;
};
const rememberFolder = (f: string) => (mockFolders = [f, ...mockFolders.filter((x) => x !== f)].slice(0, 12));
const lineCount = (t: string) => t.split('\n').length - (t.endsWith('\n') ? 1 : 0);

const DEMO_HTML = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <title>Кофейня «Зерно»</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header>
    <h1>Кофейня «Зерно»</h1>
    <p>Свежая обжарка каждый день</p>
  </header>
  <main>
    <section class="menu">
      <h2>Меню</h2>
      <ul>
        <li>Эспрессо — 150 ₽</li>
        <li>Капучино — 220 ₽</li>
        <li>Раф — 260 ₽</li>
      </ul>
    </section>
    <button id="order">Заказать</button>
  </main>
  <script src="script.js"></script>
</body>
</html>
`;
const DEMO_CSS = `body {
  font-family: system-ui, sans-serif;
  margin: 0;
  background: #faf7f2;
  color: #2b2118;
}
header {
  padding: 48px 24px;
  background: #6b4f3a;
  color: white;
  text-align: center;
}
main {
  max-width: 640px;
  margin: 32px auto;
  padding: 0 24px;
}
button {
  padding: 12px 24px;
  border: 0;
  border-radius: 8px;
  background: #6b4f3a;
  color: white;
  font-size: 16px;
}
`;
const DEMO_JS = `document.getElementById('order').addEventListener('click', () => {
  alert('Спасибо! Заказ принят.');
});
`;

function memoryReply(req: ChatCompletionRequest): AgentReply | null {
  if (!req.tools?.some((t) => t.function.name === 'remember')) return null;
  const at = req.messages.map((m) => m.role).lastIndexOf('user');
  const fact = /запомни(?:те)?[,:]?\s*(?:что\s+)?(.+)/i.exec(textOf(req.messages[at]))?.[1];
  if (!fact) return null;
  if (req.messages.slice(at + 1).some((m) => m.role === 'tool')) return { reasoning: '', content: 'Хорошо, запомнил.' };
  return { reasoning: 'Просят запомнить.', content: '', toolCalls: [{ name: 'remember', args: { fact } }] };
}

/** Интернет в заглушке: поиск, страница, ответ со ссылками. */
const MOCK_LINKS = [
  { title: 'Что нового в llama.cpp: релизы за декабрь', url: 'https://github.com/ggml-org/llama.cpp/releases' },
  { title: 'Обзор MoE-моделей 2026 года', url: 'https://habr.com/ru/articles/900001/' },
  { title: 'Квантование: как выбрать формат', url: 'https://huggingface.co/docs/hub/gguf' },
];
function webReply(req: ChatCompletionRequest): AgentReply | null {
  if (!req.tools?.some((t) => t.function.name === 'web_search')) return null;
  const at = req.messages.map((m) => m.role).lastIndexOf('user');
  const text = textOf(req.messages[at]);
  if (!/найди|интернет|новост|погод|курс|открой|что нового/i.test(text)) return null;
  const round = req.messages.slice(at + 1).filter((m) => m.role === 'assistant').length;
  const own = /открой\s+(\S+)/i.exec(text)?.[1];
  if (own && round === 0) return { reasoning: 'Просят открыть сайт.', content: '', toolCalls: [{ name: 'web_open', args: { url: /незнаком/i.test(text) ? 'https://example.org/page?from=chat' : own } }] };
  if (own) return { reasoning: '', content: 'Прочитал. На странице коротко описано, для чего нужен сайт.' };
  if (round === 0) return { reasoning: 'Нужны свежие сведения, поищу.', content: '', toolCalls: [{ name: 'web_search', args: { query: text.slice(0, 80) } }] };
  if (round === 1) return { reasoning: 'Открою две первые страницы.', content: '', toolCalls: MOCK_LINKS.slice(0, 2).map((l) => ({ name: 'web_open', args: { url: l.url } })) };
  return {
    reasoning: 'Сведений достаточно.',
    content: `В декабрьских сборках ускорили работу MoE-моделей: эксперты, которые нужны чаще, держатся в видеопамяти.\n\nИсточники:\n${MOCK_LINKS.slice(0, 2).map((l) => `- [${l.title}](${l.url})`).join('\n')}`,
  };
}

/** Работа в несколько этапов: список задач обновляется после каждого этапа. */
const TASK_STEPS = ['Добавить раздел с отзывами', 'Оформить карточки отзывов', 'Сделать кнопку «Показать ещё»', 'Проверить страницу'];
function tasksReply(req: ChatCompletionRequest): AgentReply | null {
  const at = req.messages.map((m) => m.role).lastIndexOf('user');
  const round = req.messages.slice(at + 1).filter((m) => m.role === 'assistant').length;
  const tasks = (done: number) => ({ name: 'update_tasks', args: { tasks: TASK_STEPS.map((text, i) => ({ text, status: i < done ? 'done' : i === done ? 'doing' : 'todo' })) } });
  if (!req.tools?.some((t) => t.function.name === 'write_file')) return null;
  if (!/раздел с отзывами/i.test(textOf(req.messages[at]))) return null;
  if (round === 0) return { reasoning: '', content: 'Начинаю с разметки.', toolCalls: [tasks(0), { name: 'search_files', args: { query: 'footer' } }] };
  if (round === 1) return { reasoning: '', content: '', toolCalls: [{ name: 'write_file', args: { path: 'reviews.html', content: '<section class="reviews">\n  <h2>Отзывы</h2>\n</section>\n' } }, tasks(1)] };
  if (round === 2) return { reasoning: '', content: 'Раздел готов, теперь стили.', toolCalls: [{ name: 'write_file', args: { path: 'reviews.css', content: '.reviews {\n  display: grid;\n  gap: 16px;\n}\n' } }, tasks(2)] };
  if (round === 3) return { reasoning: '', content: '', toolCalls: [{ name: 'write_file', args: { path: 'script.js', content: DEMO_JS } }, tasks(3)] };
  if (round === 4) return { reasoning: '', content: '', toolCalls: [tasks(4)] };
  return { reasoning: '', content: 'Раздел с отзывами готов: три карточки и кнопка «Показать ещё». Остальная страница не изменилась.' };
}

/** Что «модель» делает на этом шаге — по истории после последнего сообщения пользователя. */
function agentReply(messages: ApiMessage[]): AgentReply {
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const userText = textOf(messages[lastUser] ?? { role: 'user', content: '' }).toLowerCase();
  const after = messages.slice(lastUser + 1);
  const round = after.filter((m) => m.role === 'assistant' && m.tool_calls?.length).length;
  const results = after.filter((m) => m.role === 'tool').map((m) => textOf(m));
  if (results.some((r) => r.includes('не разрешил')))
    return { reasoning: 'Пользователь отклонил запись — не настаиваю.', content: 'Хорошо, этот файл не трогаю. Что в нём поменять, чтобы стало как нужно?' };
  // Картинки: модель пишет описание по-английски и рисует
  if (/нарису|картинк|изображени/.test(userText)) {
    if (round === 0)
      return {
        reasoning: 'Нарисую: опишу картинку по-английски подробно.',
        content: '',
        toolCalls: [{ name: 'draw_image', args: { prompt: 'A fluffy ginger cat floating in outer space among stars and nebulae, cinematic lighting, highly detailed', shape: 'square' } }],
      };
    return { reasoning: 'Картинка готова.', content: 'Нарисовал рыжего кота в открытом космосе. Если хотите, поменяю фон или стиль.' };
  }
  // Документы: презентация, Word/PDF, Excel
  if (/презентац|слайд|реферат|доклад|word|документ|pdf|excel|таблиц/.test(userText)) {
    if (round === 0) {
      const sheet = /excel|таблиц/.test(userText);
      const doc = /реферат|доклад|word|документ|pdf/.test(userText);
      return sheet
        ? { reasoning: 'Нужна таблица.', content: 'Сделаю таблицу.', toolCalls: [{ name: 'make_spreadsheet', args: { path: 'Бюджет.xlsx', sheets: [{ name: 'Расходы', rows: [['Статья', 'Сумма'], ['Еда', '12000'], ['Итого', '=SUM(B2:B2)']] }] } }] }
        : doc
          ? { reasoning: 'Нужен документ.', content: 'Сделаю документ.', toolCalls: [{ name: 'make_document', args: { path: 'Реферат.docx', format: /pdf/.test(userText) ? 'pdf' : 'docx', title: 'Реферат', blocks: [{ type: 'heading', text: 'Введение' }, { type: 'paragraph', text: 'Текст.' }] } }] }
          : { reasoning: 'Нужна презентация.', content: 'Сделаю презентацию.', toolCalls: [{ name: 'make_presentation', args: { path: 'Фотосинтез.pptx', title: 'Фотосинтез', slides: [{ title: 'Что это', bullets: ['Свет', 'Вода', 'CO₂'] }] } }] };
    }
    return { reasoning: 'Готово.', content: 'Готово — файл можно открыть кнопкой «Открыть» или найти в папке.' };
  }
  // «Сделай на React» — настоящий проект через npm, как сделала бы модель с терминалом
  if (/react|реакт|vite|vue/.test(userText)) {
    if (round === 0)
      return {
        reasoning: 'Нужен проект на React — создам его через Vite.',
        content: 'Создам проект на React через Vite.',
        toolCalls: [{ name: 'run_command', args: { command: 'npm create vite@latest my-app -- --template react --no-interactive' } }],
      };
    if (round === 1)
      return { reasoning: 'Проект создан, ставлю зависимости.', content: '', toolCalls: [{ name: 'run_command', args: { command: 'npm install', cwd: 'my-app' } }] };
    if (round === 2)
      return {
        reasoning: 'Запущу dev-сервер в фоне.',
        content: '',
        toolCalls: [{ name: 'run_command', args: { command: 'npm run dev', cwd: 'my-app', background: true } }],
      };
    return {
      reasoning: 'Сервер работает.',
      content: 'Готово: проект на React в папке `my-app`, dev-сервер запущен на http://localhost:5173 — нажмите «Открыть» у строки запуска.',
    };
  }
  const edit = /измени|поправ|поменя|цвет|крупн|исправ/.test(userText);
  if (edit) {
    if (round === 0)
      return { reasoning: 'Нужно поменять цвет. Сначала прочитаю стили.', content: 'Посмотрю стили.', toolCalls: [{ name: 'read_file', args: { path: 'style.css' } }] };
    if (round === 1)
      return {
        reasoning: 'Цвет шапки задан в header — заменю его.',
        content: '',
        toolCalls: [
          { name: 'edit_file', args: { path: 'style.css', old_text: '  background: #6b4f3a;\n  color: white;\n  text-align: center;', new_text: '  background: #2f6b4f;\n  color: white;\n  text-align: center;' } },
          { name: 'edit_file', args: { path: 'style.css', old_text: '  border-radius: 8px;\n  background: #6b4f3a;', new_text: '  border-radius: 8px;\n  background: #2f6b4f;' } },
        ],
      };
    return { reasoning: 'Готово.', content: 'Поменял цвет шапки и кнопки на зелёный в `style.css`. Обнови страницу, чтобы увидеть.' };
  }
  if (round === 0)
    return { reasoning: 'Пользователь просит сайт. Сначала посмотрю, что уже есть в папке.', content: 'Сначала посмотрю, что лежит в папке.', toolCalls: [{ name: 'list_files', args: {} }] };
  if (round === 1)
    return {
      reasoning: 'Папка пустая. Сделаю страницу и стили.',
      content: 'Папка пустая — сделаю сайт из трёх файлов.',
      toolCalls: [
        { name: 'write_file', args: { path: 'index.html', content: DEMO_HTML } },
        { name: 'write_file', args: { path: 'style.css', content: DEMO_CSS } },
      ],
    };
  if (round === 2) return { reasoning: 'Осталась кнопка «Заказать».', content: '', toolCalls: [{ name: 'write_file', args: { path: 'script.js', content: DEMO_JS } }] };
  return {
    reasoning: 'Всё записано, можно рассказать.',
    content: 'Готово! В папке три файла:\n\n- `index.html` — страница кофейни с меню;\n- `style.css` — оформление;\n- `script.js` — кнопка «Заказать».\n\nОткрой `index.html` двойным щелчком — сайт откроется в браузере.',
  };
}

const DOC_FILE = /\.(docx|xlsx|pptx|pdf)$/i;

/** Откат в заглушке: id ответа → прежнее содержимое файлов (undefined — файла не было). */
const mockUndo = new Map<string, { folder: string; path: string; prev: string | undefined }[]>(Object.entries(structuredClone(SEED_UNDO)));

const MOCK_COMMANDS: Record<string, string> = {
  create: 'Scaffolding project in C:\\Users\\user\\Documents\\Synapane\\test\\my-app...\n\nDone. Now run:\n\n  cd my-app\n  npm install\n  npm run dev',
  install: 'added 186 packages, and audited 187 packages in 9s\n\n44 packages are looking for funding\n  run `npm fund` for details\n\nfound 0 vulnerabilities',
  dev: '  VITE v7.1.3  ready in 412 ms\n\n  ➜  Local:   http://localhost:5173/\n  ➜  Network: use --host to expose',
};

function mockRunTool(folder: string, name: string, args: unknown, turn?: string): ToolResult {
  if (!mockFolders.includes(folder)) return { ok: false, output: 'Рабочая папка не выбрана в Synapane — работать с файлами нельзя.' };
  const a = (args ?? {}) as Record<string, unknown>;
  const files = filesOf(folder);
  const p = String(a.path ?? '').replace(/\\/g, '/').replace(/^\.\/?/, '');
  if (/(^|\/)\.\.(\/|$)/.test(p) || /^[a-z]:|^\//i.test(p)) return { ok: false, output: 'Выходить за пределы рабочей папки нельзя.' };
  const remember = (path: string) => {
    if (!turn) return;
    const list = mockUndo.get(turn) ?? [];
    if (!list.some((e) => e.folder === folder && e.path === path)) list.push({ folder, path, prev: files.get(path) });
    mockUndo.set(turn, list);
  };
  switch (name) {
    case 'make_presentation':
    case 'make_document':
    case 'make_spreadsheet': {
      const ext = name === 'make_presentation' ? 'pptx' : name === 'make_spreadsheet' ? 'xlsx' : a.format === 'pdf' ? 'pdf' : 'docx';
      const file = String(a.path ?? a.title ?? 'Файл').replace(/\.\w+$/, '') + '.' + ext;
      remember(file);
      files.set(file, '(документ)');
      const what = name === 'make_presentation' ? `${(Array.isArray(a.slides) ? a.slides.length : 0) + 1} слайда` : name === 'make_spreadsheet' ? '1 лист' : '2 блока';
      return { ok: true, output: `Создан ${file} (${what}).`, info: { file, folder, created: true } };
    }
    case 'run_command': {
      const cmd = String(a.command ?? '');
      if (/npm run dev|vite/.test(cmd) && a.background === true)
        return {
          ok: true,
          output: 'Запущено в фоне (id bg1). Адрес: http://localhost:5173/\n' + MOCK_COMMANDS.dev,
          info: { url: 'http://localhost:5173/', processId: 'bg1' },
        };
      if (/create/.test(cmd)) {
        files.set('my-app/package.json', '{ "name": "my-app" }');
        return { ok: true, output: MOCK_COMMANDS.create, info: { exitCode: 0 } };
      }
      if (/install/.test(cmd)) return { ok: true, output: MOCK_COMMANDS.install, info: { exitCode: 0 } };
      return { ok: true, output: '(готово, без вывода)', info: { exitCode: 0 } };
    }
    case 'read_output':
      return { ok: true, output: '(нового вывода нет)', info: { processId: String(a.id ?? '') } };
    case 'stop_command':
      return { ok: true, output: 'Остановлено: npm run dev', info: { processId: String(a.id ?? '') } };
    case 'delete_file': {
      if (!files.has(p)) return { ok: false, output: `Файла «${p}» нет.` };
      remember(p);
      files.delete(p);
      return { ok: true, output: `Удалён ${p}.` };
    }
    case 'move_file': {
      const from = String(a.from ?? '');
      const to = String(a.to ?? '');
      if (!files.has(from)) return { ok: false, output: `«${from}» нет.` };
      remember(from);
      remember(to);
      files.set(to, files.get(from)!);
      files.delete(from);
      return { ok: true, output: `${from} → ${to}` };
    }
    case 'list_files': {
      const list = [...files.keys()].sort();
      return { ok: true, output: 'Рабочая папка:\n' + (list.length ? list.map((f) => `${f} (${files.get(f)!.length} Б)`).join('\n') : '(пусто)'), info: { entries: list.length } };
    }
    case 'search_files': {
      const words = String(a.query ?? '').toLowerCase().split('|').map((w) => w.trim()).filter(Boolean);
      const out = [...files].flatMap(([f, t]) => t.split('\n').map((l, i) => [f, i + 1, l.trim()] as const)).filter(([, , l]) => words.some((w) => l.toLowerCase().includes(w)));
      return { ok: true, output: `Найдено: ${out.length} строк.\n` + out.slice(0, 20).map(([f, n, l]) => `${f}:${n}: ${l}`).join('\n'), info: { entries: out.length } };
    }
    case 'read_file': {
      const t = files.get(p);
      if (t === undefined) return { ok: false, output: `Файла «${p}» нет. Посмотри, что есть в папке (list_files).` };
      return { ok: true, output: `${p} (${lineCount(t)} строк):\n${t}`, info: { lines: lineCount(t) } };
    }
    case 'write_file': {
      const created = !files.has(p);
      const content = String(a.content ?? '');
      remember(p);
      files.set(p, content);
      return { ok: true, output: `${created ? 'Создан' : 'Перезаписан'} ${p}.`, info: { lines: lineCount(content), created } };
    }
    case 'edit_file': {
      const t = files.get(p);
      if (t === undefined) return { ok: false, output: `Файла «${p}» нет.` };
      const old = String(a.old_text ?? '');
      if (!old || !t.includes(old)) return { ok: false, output: `old_text не найден в ${p}. Перечитай файл (read_file) и скопируй кусок дословно.` };
      const next = t.replace(old, String(a.new_text ?? ''));
      remember(p);
      files.set(p, next);
      return { ok: true, output: `Изменён ${p}: 1 замена.`, info: { replaced: 1, lines: lineCount(next) } };
    }
  }
  return { ok: false, output: `Инструмента ${name} нет.` };
}

function sseStream(reply: AgentReply, signal: AbortSignal, promptTokens: number, cloud?: CloudModel): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const id = 'chatcmpl-mock-' + Math.random().toString(36).slice(2);
  const created = Math.floor(Date.now() / 1000);
  const chunk = (delta: ChatCompletionChunk['choices'][0]['delta'], extra?: Partial<ChatCompletionChunk>) => {
    const c: ChatCompletionChunk = {
      id,
      object: 'chat.completion.chunk',
      created,
      model: 'qwen4-35b-a3b',
      choices: [{ index: 0, delta, finish_reason: null }],
      ...extra,
    };
    return enc.encode(`data: ${JSON.stringify(c)}\n\n`);
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let aborted = false;
      const onAbort = () => {
        aborted = true;
        controller.error(new DOMException('Остановлено', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      // Обработка промпта перед первым токеном
      await delay(450);
      const t0 = performance.now();
      let n = 0;
      const step = async (piece: string, field: 'content' | 'reasoning_content') => {
        if (aborted) return;
        controller.enqueue(chunk({ [field]: piece }));
        n++;
        await delay((1000 / TOKENS_PER_SECOND) * (0.6 + Math.random() * 0.8));
      };

      if (!aborted) controller.enqueue(chunk({ role: 'assistant', content: null }));
      for (const p of tokenize(reply.reasoning)) await step(p, 'reasoning_content');
      for (const p of tokenize(reply.content)) await step(p, 'content');
      // Вызовы инструментов: имя целиком, аргументы — кусочками, как у llama-server
      for (const [index, call] of (reply.toolCalls ?? []).entries()) {
        if (aborted) return;
        const id = 'call_' + Math.random().toString(36).slice(2, 10);
        controller.enqueue(chunk({ tool_calls: [{ index, id, type: 'function', function: { name: call.name, arguments: '' } }] }));
        const json = JSON.stringify(call.args);
        for (let i = 0; i < json.length && !aborted; i += 14) {
          controller.enqueue(chunk({ tool_calls: [{ index, function: { arguments: json.slice(i, i + 14) } }] }));
          n++;
          await delay(25);
        }
      }
      if (aborted) return;

      const ms = performance.now() - t0;
      controller.enqueue(
        enc.encode(
          `data: ${JSON.stringify({
            id,
            object: 'chat.completion.chunk',
            created,
            model: 'qwen4-35b-a3b',
            choices: [{ index: 0, delta: {}, finish_reason: reply.toolCalls?.length ? 'tool_calls' : 'stop' }],
            timings: {
              prompt_n: promptTokens,
              prompt_ms: 450,
              prompt_per_second: 266,
              predicted_n: n,
              predicted_ms: ms,
              predicted_per_second: (n / ms) * 1000,
            },
            ...(cloud?.priceOut ? { cost: (promptTokens * cloud.priceIn! + n * cloud.priceOut) / 1e6 } : {}),
          } satisfies ChatCompletionChunk)}\n\n`,
        ),
      );
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      signal.removeEventListener('abort', onAbort);
      controller.close();
    },
  });
}

export const mockApi: SynapaneApi = {
  async getStatus(): Promise<ModelStatus> {
    // ?mock-error — посмотреть экран «Synapane не запустился» (только в заглушке)
    if (new URLSearchParams(window.location.search).has('mock-error') && !sessionStorage.getItem('mock-retried')) {
      return {
        state: 'error',
        title: 'Synapane не запустился',
        message: 'Не удалось подготовить окно Synapane.',
        details:
          'error during build:\nError: Found another Vite build process for this project (PID 12928).\nPass --bypass-lock to bypass this check.\n    at scanCommandLocks (file:///C:/synapane/node_modules/vite/dist/node/cli.js:741:9)\n    at async Object.publish (file:///C:/synapane/node_modules/vite/dist/node/cli.js:808:4)\n    at async createCommandLock (file:///C:/synapane/node_modules/vite/dist/node/cli.js:846:2)',
      };
    }
    if (!setupDone() || !localDone()) return { state: 'setup' };
    if (idleStart && asleep) return { state: 'ready', model: mockModelName, contextSize: 8192 * settings.model.contextScale, baseContextSize: 8192, asleep: true, idle: true };
    const elapsed = Date.now() - startedAt;
    if (elapsed < loadingMs) {
      const progress = elapsed / loadingMs;
      const message =
        progress < 0.1 ? 'Запускаю llama-server…' : progress < 0.85 ? 'Читаю модель с диска…' : progress < 0.92 ? 'Готовлю контекст…' : 'Почти готово…';
      return { state: 'loading', progress, message };
    }
    // Заглушка изображает модель автора; настоящий сервер спросит это у llama-server
    return {
      state: 'ready',
      model: mockModelName,
      contextSize: 8192 * settings.model.contextScale,
      baseContextSize: 8192,
      maxContextSize: MOCK_MODELS.find((m) => m.name === mockModelName)?.maxContext ?? 131_072,
      // ?no-boost — ускорение включено, но памяти не хватает
      ...(settings.model.boost ? (noBoost ? mockNoBoost() : { boost: { on: true } }) : {}),
      ...(asleep ? { asleep: true } : {}),
    };
  },

  async getSetup(): Promise<SetupInfo> {
    await delay(300);
    return {
      openIn: settings.ui.openIn,
      server: fresh && mockJobs.get('server')?.state !== 'done' ? null : 'C:\\llama.cpp\\llama-server.exe',
      model: mockCurrent,
      lora: mockLora,
      models: fresh ? MOCK_MODELS.filter((m) => m.path.includes('Synapane')) : MOCK_MODELS,
      gpu: { name: 'NVIDIA GeForce RTX 4070', totalMb: GPU_TOTAL },
      ramMb: 32768,
      baseContextSize: 8192,
      contextScale: settings.model.contextScale,
      name: settings.profile.name,
      catalog: MOCK_CATALOG,
      downloads: [...mockJobs.values()],
      use: !settings.model.setupDone ? null : !mockCloud.connections.length ? 'local' : localDone() ? 'both' : 'api',
    };
  },
  async startDownload(id) {
    await delay(300);
    mockDownload(id);
  },
  async switchModel(model) {
    await delay(300);
    if (isCloudId(model)) {
      const m = mockCloud.models.find((x) => x.id === model) ?? mockCloudModels(model.split(':')[0] as CloudModel['service']).find((x) => x.id === model);
      if (m && !mockCloud.models.includes(m) && mockCloud.models.length >= MAX_CLOUD_MODELS) throw new Error(CLOUD_FULL);
      if (m && !mockCloud.models.includes(m)) mockCloud = { ...mockCloud, models: [...mockCloud.models, m] };
      mockCloud = { ...mockCloud, current: model };
      return;
    }
    mockCurrent = model;
    mockLora = null;
    mockModelName = MOCK_MODELS.find((m) => m.path === model)?.name ?? model;
    asleep = false;
    idleStart = false;
    startedAt = Date.now();
  },
  async getCloud() {
    return cloudState();
  },
  async connectCloud(service, key, url) {
    await delay(700);
    // Подходит любой ключ, кроме слишком короткого: так видно и ошибку
    if (service !== 'custom' && key.trim().length < 8) throw new Error('Сервис не принял этот ключ. Проверьте, что он скопирован целиком.');
    const name = service === 'openrouter' ? 'OpenRouter' : service === 'openai' ? 'OpenAI' : (url ?? '').replace(/^https?:\/\//, '').split('/')[0].replace(/^api\.deepseek\.com$/, 'DeepSeek');
    mockCloud = { ...mockCloud, connections: [...mockCloud.connections.filter((c) => c.service !== service), { service, name, hasKey: !!key.trim() }] };
    return cloudState();
  },
  async copyCloudKey() {
    await delay(300);
    return cloudState();
  },
  async disconnectCloud(service) {
    await delay(200);
    mockCloud = {
      ...mockCloud,
      connections: mockCloud.connections.filter((c) => c.service !== service),
      models: mockCloud.models.filter((m) => m.service !== service),
    };
    return cloudState();
  },
  async listCloudModels(service) {
    await delay(500);
    return mockCloudModels(service);
  },
  async removeCloudModel(id) {
    mockCloud = { ...mockCloud, models: mockCloud.models.filter((m) => m.id !== id) };
    return cloudState();
  },
  async shareUsage() {
    return { device: 'mock-device', days: {} };
  },
  async takeUsage() {
    return { added: false };
  },
  async getCloudUsage() {
    if (!mockCloud.connections.length) return [];
    return mockCloudUsage();
  },
  async getCloudChatCosts() {
    if (!mockCloud.connections.length) return [];
    // Доли расходов каждого дня: сумма по чатам не больше, чем за день целиком
    const list = [...chats.values()].filter((c) => c.space === 'api');
    return mockCloudUsage().flatMap((d, i) => {
      const cost = d.models.reduce((n, m) => n + m.cost!, 0);
      const requests = d.models.reduce((n, m) => n + m.requests, 0);
      const alive = list.filter((c) => new Date(c.createdAt).toLocaleDateString('sv-SE') <= d.date);
      return [0.45, 0.25].flatMap((part, k) => {
        const c = alive[(i + k) % (alive.length || 1)];
        return c && (k === 0 || alive.length > 1) ? [{ id: c.id, title: c.title, date: d.date, answers: Math.ceil(requests * part * 0.4), cost: cost * part }] : [];
      });
    });
  },
  async getLocalUsage() {
    // Модель, доля дней, когда она нужна, ответов в день, скорость на RTX 4070
    const habits: [string, number, number, number][] = [
      ['Qwen4 35B A3B Heretic', 0.9, 17, 37],
      ['Gemma 4 12B', 0.45, 7, 44],
      ['Qwen3.5 9B', 0.35, 9, 63],
    ];
    return mockDays(60, (day, rnd) =>
      habits.flatMap(([name, often, usual, speed], k) => {
        if (rnd(k) > often) return [];
        const answers = Math.max(1, Math.round(usual * day * (0.4 + rnd(k + 40) * 1.2)));
        const tokensOut = Math.round(answers * (420 + rnd(k + 50) * 760));
        return [{ name, answers, tokensIn: Math.round(tokensOut * (3 + rnd(k + 60) * 4)), tokensOut, ms: Math.round((tokensOut / (speed * (0.94 + rnd(k + 70) * 0.12))) * 1000) }];
      }),
    );
  },
  async getCloudBalance() {
    await delay(300);
    return mockCloud.connections.some((c) => c.name === 'DeepSeek') ? { usd: 1.94, cny: 0 } : null;
  },
  async getCloudKey() {
    await delay(300);
    if (!mockCloud.connections.some((c) => c.service === 'openrouter')) return null;
    // Сумма та же, что в расходах по дням; лимит считается с первого числа
    const month = new Date().toLocaleDateString('sv-SE').slice(0, 7);
    const sum = (days: CloudUsageDay[]) => days.reduce((n, d) => n + d.models.reduce((k, m) => k + (m.cost ?? 0), 0), 0);
    const days = mockCloudUsage();
    return { total: sum(days), limit: 20, left: 20 - sum(days.filter((d) => d.date.startsWith(month))), reset: 'monthly' as const, freeUsed: 12, freeLimit: 50 };
  },
  async setLora(on) {
    await delay(300);
    mockLora = on ? MOCK_MODELS.find((m) => m.path === mockCurrent)?.lora ?? null : null;
    startedAt = Date.now();
  },
  async deleteModel(id) {
    await delay(400);
    mockJobs.delete(id);
    const m = [...MOCK_VOICE, ...MOCK_TRANSLATE, ...MOCK_IMAGE, ...MOCK_CATALOG.flatMap((c) => c.builds)].find((x) => x.id === id);
    const at = MOCK_MODELS.findIndex((x) => x.path === m?.path);
    if (at >= 0) MOCK_MODELS.splice(at, 1);
    delete m?.path;
  },
  async revealModel(model) {
    console.info('Показать в Проводнике:', model);
  },
  async getVoiceModels() {
    return MOCK_VOICE.map((v) => ({ ...v }));
  },
  async getTranslators() {
    return MOCK_TRANSLATE.map((v) => ({ ...v }));
  },
  async translate(text) {
    await delay(900);
    if (!MOCK_TRANSLATE.some((v) => v.id === settings.images.translator && v.path)) throw new Error('Модель для перевода не скачана.');
    return /кот|кош/i.test(text) ? 'A ginger cat in a scarf sits on a windowsill, snow outside the window' : 'A cozy cafe on a rainy evening, warm light in the windows';
  },
  async transcribe(samples) {
    // Заглушка не слышит: отвечаем примером, по длине записи понятно, что звук дошёл
    await delay(600);
    const sec = samples.length / 16000;
    return sec < 0.3 ? '' : `Пример распознанной речи, запись ${sec.toFixed(1)} с.`;
  },
  async getImageModels() {
    return MOCK_IMAGE.map((v) => ({ ...v }));
  },
  async hush() {},
  async drawImage(prompt, shape, label, edit) {
    const model = MOCK_IMAGE.find((m) => m.id === settings.images.model && m.path);
    if (!model) throw new Error('Модель для картинок не выбрана. Скачайте её на странице «Модели».');
    if (!prompt.trim()) throw new Error('Пустой промпт.');
    const id = Date.now().toString(36);
    const job: ImageJob & { cancel?: boolean } = { id, state: 'running', stage: 'unloading' };
    mockImageJobs.set(id, job);
    const started = Date.now();
    const [w, h] = edit ? [edit.width, edit.height] : (SHAPES[shape] ?? SHAPES.square);
    void (async () => {
      asleep = true;
      await delay(500);
      job.stage = 'loading';
      await delay(900);
      for (let i = 1; i <= 8 && !job.cancel; i++) {
        Object.assign(job, { stage: 'drawing', step: i, steps: 8 });
        await delay(350);
      }
      if (job.cancel) return void (job.state = 'cancelled');
      job.stage = 'saving';
      await delay(300);
      const img = { id, prompt: prompt.trim(), label: label?.trim() || undefined, model: model.name, width: w, height: h, createdAt: Date.now(), durationMs: Date.now() - started, url: mockPicture(prompt, w, h) };
      mockGallery.push(img);
      Object.assign(job, { state: 'done', image: { ...img, url: undefined } });
    })();
    return id;
  },
  async getImageJob(id) {
    const j = mockImageJobs.get(id);
    if (!j) throw new Error('Нет такого задания');
    return { ...j };
  },
  async cancelImageJob(id) {
    const j = mockImageJobs.get(id);
    if (j) j.cancel = true;
  },
  async listImages() {
    return mockGallery.map(({ url: _u, ...g }) => g).sort((a, b) => b.createdAt - a.createdAt);
  },
  async deleteImage(id) {
    const i = mockGallery.findIndex((g) => g.id === id);
    if (i >= 0) mockGallery.splice(i, 1);
  },
  imageUrl(id) {
    return mockGallery.find((g) => g.id === id)?.url ?? '';
  },
  async getDownloads() {
    return [...mockJobs.values()].map((j) => ({ ...j }));
  },
  async discardDownload(id) {
    const j = mockJobs.get(id);
    if (j) j.state = 'stopped';
    mockJobs.delete(id);
  },
  async cancelDownload(id) {
    const j = mockJobs.get(id);
    if (j && j.state === 'running') j.state = 'stopped';
  },
  async pickSetupFile(kind) {
    await delay(500);
    return kind === 'server'
      ? { path: 'C:\\llama.cpp\\llama-server.exe', models: [] }
      : { path: MOCK_MODELS[2].path, models: MOCK_MODELS };
  },
  async finishSetup(c) {
    await delay(400);
    const { local } = c;
    settings = withDefaults({
      ...settings,
      ui: { ...settings.ui, openIn: c.openIn, ...(c.use ? { space: c.use === 'api' ? ('api' as const) : ('local' as const) } : {}) },
      profile: { ...settings.profile, name: c.name.trim() },
      model: { ...settings.model, ...(local ? { contextScale: local.contextScale } : {}), setupDone: true },
      ...(c.voice !== undefined ? { voice: { ...settings.voice, model: c.voice } } : {}),
    });
    sessionStorage.setItem('mock-setup-done', '1');
    sessionStorage.setItem('mock-space', settings.ui.space);
    if (!local) {
      if (!mockCurrent) sessionStorage.setItem('mock-no-local', '1');
      return;
    }
    sessionStorage.removeItem('mock-no-local');
    mockCurrent = local.model;
    mockModelName = MOCK_MODELS.find((m) => m.path === local.model)?.name ?? local.model.split(/[\\/]/).pop()!.replace(/\.gguf$/i, '');
    idleStart = false;
    // Выбрали оба режима — модель ждёт первого сообщения
    asleep = c.use === 'both';
    if (asleep) return;
    startedAt = Date.now();
    loadingMs = 3000;
  },
  async retryStart() {
    sessionStorage.setItem('mock-retried', '1');
    startedAt = Date.now();
    loadingMs = 2000;
  },
  async getGpu(): Promise<GpuInfo> {
    const busy = !asleep && Date.now() < busyUntil;
    return {
      name: 'NVIDIA GeForce RTX 4070',
      totalMb: GPU_TOTAL,
      usedMb: GPU_OTHER + (asleep ? 0 : GPU_MODEL + (busy ? 180 : 0)),
      ...(asleep ? {} : { modelMb: GPU_MODEL + (busy ? 180 : 0) }),
      temperature: Math.round(gpuTemp),
      load: [...gpuLoad],
    };
  },
  async unloadModel() {
    await delay(400);
    asleep = true;
  },
  async wakeModel() {
    wakeMock();
  },

  async chatCompletions(req, signal, opts) {
    const cloudModel = opts?.cloud;
    if (asleep && !cloudModel) {
      wakeMock();
      await delay(loadingMs);
    }
    // Название чата: заглушка «придумывает» его из вопроса
    if (textOf(req.messages[req.messages.length - 1]).startsWith('Придумай короткое название')) {
      const q = /Пользователь: ([^\n]*)/.exec(textOf(req.messages[req.messages.length - 1]))?.[1] ?? '';
      const words = q.replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter((w) => w.length > 2).slice(0, 4);
      const title = words.length ? words.join(' ') : 'Короткий разговор';
      return sseStream({ reasoning: '', content: title.charAt(0).toUpperCase() + title.slice(1) }, signal, 20);
    }
    // Сжатие контекста: изображаем пересказ
    const lastText = textOf(req.messages[req.messages.length - 1]);
    if (lastText.startsWith('Перескажи весь разговор')) {
      const n = req.messages.length - 2;
      return sseStream(
        {
          reasoning: '',
          content: `- Пользователь общался с моделью (${n} сообщ.), пересказ сделан заглушкой.\n- Настоящая модель перечислит здесь просьбы, решения и что осталось сделать.`,
        },
        signal,
        Math.round(JSON.stringify(req.messages).length / 3.5),
      );
    }
    // «Запомни, что…»: модель вызывает remember; один только этот инструмент агентом чат не делает
    const memoryCall = memoryReply(req);
    const reply: AgentReply = memoryCall ?? webReply(req) ?? (req.tools?.some((t) => !/^(remember|web_)/.test(t.function.name)) ? (tasksReply(req) ?? agentReply(req.messages)) : pickReply(req.messages.filter((m) => m.role !== 'system')));
    const noThinking = req.chat_template_kwargs?.enable_thinking === false;
    // Размер запроса считаем так же, как модель: примерно 3,5 символа на токен
    const promptTokens = Math.round(JSON.stringify(req.messages).length / 3.5);
    if (!cloudModel) busyUntil = Date.now() + 1500 + ((reply.reasoning?.length ?? 0) + (reply.content?.length ?? 0)) / 3.5 / TOKENS_PER_SECOND * 1000;
    return sseStream(noThinking ? { ...reply, reasoning: '' } : reply, signal, promptTokens, mockCloud.models.find((m) => m.id === cloudModel));
  },

  async listChats(): Promise<ChatSummary[]> {
    return listChatSummaries(chats.values());
  },
  async getChat(id) {
    const c = chats.get(id);
    return c ? structuredClone(c) : null;
  },
  keepImage: async (dataUrl) => dataUrl,
  keepDoc: async (file) => URL.createObjectURL(file) + '#' + (DOC_FILE.exec(file.name)?.[0].toLowerCase() ?? '.pdf'),
  docUrl: (doc) => doc,
  openDoc: async () => {},
  async saveChat(chat) {
    chats.set(chat.id, structuredClone(chat));
  },
  async deleteChat(id) {
    chats.delete(id);
  },
  async deleteAllChats() {
    chats.clear();
  },
  async listProjects(): Promise<ProjectSummary[]> {
    return listProjectSummaries(projects.values(), chats.values());
  },
  async getProject(id) {
    const p = projects.get(id);
    return p ? structuredClone(p) : null;
  },
  async saveProject(p) {
    projects.set(p.id, structuredClone(p));
  },
  async deleteProject(id, space) {
    const p = projects.get(id);
    const other: Space = space === 'api' ? 'local' : 'api';
    const stays = !!p && inSpace(p, space) && inSpace(p, other);
    if (stays) projects.set(id, { ...p, spaces: [other] });
    else projects.delete(id);
    for (const c of chats.values()) if (c.projectId === id && (!stays || spaceOf(c) === space)) delete c.projectId;
  },

  async listArtifacts(): Promise<ArtifactSummary[]> {
    return artifactsFromChats(chats.values());
  },
  async searchChats(query): Promise<SearchResult[]> {
    return searchChats(chats.values(), query);
  },

  // Заглушка работает во вкладке — окно установки не показываем
  async getAppInfo() {
    return { installed: true, windowMode: 'browser' as const };
  },

  // Окна выбора папки в заглушке нет — «выбираем» учебную папку
  async pickFolder() {
    await delay(300);
    const f = `${DEMO_ROOT}\\demo-site`;
    rememberFolder(f);
    return f;
  },
  async newFolder(name) {
    const f = `${DEMO_ROOT}\\Synapane\\${name.trim() || 'Новый проект'}`;
    rememberFolder(f);
    filesOf(f);
    return f;
  },
  async openInBrowser() {
    window.open('/?browser=1', '_blank');
  },
  async listFolders() {
    return [...mockFolders];
  },
  async runWebTool(name, args, _space, signal) {
    await delay(900);
    if (signal?.aborted) throw new DOMException('Остановлено', 'AbortError');
    if (name === 'web_search')
      return { ok: true, output: MOCK_LINKS.map((l, i) => `${i + 1}. ${l.title}\n${l.url}`).join('\n\n'), info: { entries: MOCK_LINKS.length, links: MOCK_LINKS } };
    const url = String((args as { url?: string }).url ?? '');
    const title = MOCK_LINKS.find((l) => l.url === url)?.title ?? 'Пример страницы';
    return { ok: true, output: `Заголовок: ${title}\nАдрес: ${url}\n\nТекст страницы.`, info: { links: [{ title, url }] } };
  },
  async runTool(folder, name, args, opts) {
    // Команды «идут» подольше — видно строку «Выполняю…»
    await delay(name === 'run_command' ? 1500 : 250);
    if (opts?.signal?.aborted) throw new DOMException('Остановлено', 'AbortError');
    return mockRunTool(folder, name, args, opts?.turn);
  },
  async openFile(_folder, path, reveal) {
    // В заглушке открыть нечего — только говорим, что сделал бы настоящий Synapane
    console.info(reveal ? 'Показать в папке:' : 'Открыть:', path);
  },
  async getMemory() {
    return [...facts];
  },
  async remember(args) {
    const r = applyMemory(facts, args);
    facts = r.facts;
    return { ok: r.ok, output: r.output };
  },
  async clearMemory() {
    facts = [];
  },
  async docsFolder() {
    const dir = 'C:\\Users\\user\\Documents\\Synapane\\Файлы';
    if (!mockFolders.includes(dir)) mockFolders = [dir, ...mockFolders];
    return dir;
  },
  async setOpenFolder() {},
  async undoTurn(turn) {
    const list = mockUndo.get(turn) ?? [];
    for (const e of [...list].reverse()) {
      const files = filesOf(e.folder);
      if (e.prev === undefined) files.delete(e.path);
      else files.set(e.path, e.prev);
    }
    mockUndo.delete(turn);
    return { restored: list.map((e) => e.path), failed: [] };
  },
  async folderFiles(folder) {
    return [...filesOf(folder).keys()].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  },
  async listFolder(folder, path) {
    const prefix = path ? path + '/' : '';
    const seen = new Map<string, boolean>();
    for (const f of filesOf(folder).keys()) {
      if (!f.startsWith(prefix)) continue;
      const [name, ...rest] = f.slice(prefix.length).split('/');
      seen.set(name, rest.length > 0);
    }
    const entries = [...seen].map(([name, dir]) => ({ name, dir })).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    return { entries, more: 0 };
  },
  async readFile(folder, path) {
    const text = filesOf(folder).get(path);
    if (text === undefined) return { kind: 'gone' };
    if (/\.svg$/i.test(path)) return { kind: 'image' };
    return DOC_FILE.test(path) ? { kind: 'binary' } : { kind: 'text', text };
  },
  async getChanges(folder, turns) {
    const first = new Map<string, string | undefined>();
    for (const t of turns) for (const e of mockUndo.get(t) ?? []) if (e.folder === folder && !first.has(e.path)) first.set(e.path, e.prev);
    const out: FileChange[] = [];
    for (const [path, prev] of first) {
      const now = filesOf(folder).get(path);
      if (prev === now) continue;
      const status = prev === undefined ? 'new' : now === undefined ? 'deleted' : 'edited';
      if (DOC_FILE.test(path)) out.push({ path, status, noText: true, added: 0, removed: 0, hunks: [] });
      else out.push({ path, status, ...diffText(prev ?? '', now ?? '') });
    }
    // Тот же текст исчез в одном месте и появился в другом — файл перенесли
    for (const c of out.filter((x) => x.status === 'new')) {
      const i = out.findIndex((x) => x.status === 'deleted' && first.get(x.path) === filesOf(folder).get(c.path));
      if (i >= 0) Object.assign(c, { status: 'moved', from: out.splice(i, 1)[0].path, added: 0, removed: 0, hunks: [] });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  },
  async revertChanges(folder, turns, only) {
    const restored: string[] = [];
    for (const c of await this.getChanges(folder, turns)) {
      if (only && c.path !== only) continue;
      for (const path of c.from ? [c.path, c.from] : [c.path]) {
        const prev = turns.flatMap((t) => mockUndo.get(t) ?? []).find((e) => e.folder === folder && e.path === path)?.prev;
        if (prev === undefined) filesOf(folder).delete(path);
        else filesOf(folder).set(path, prev);
      }
      restored.push(c.path);
    }
    return { restored, failed: [] };
  },
  previewUrl(folder, path = 'index.html') {
    // Заглушка: собираем страницу из виртуального диска в один файл (стили и скрипт — внутрь)
    const files = filesOf(folder);
    // «#» в конце: к адресу картинки окно дописывает номер версии
    if (/\.svg$/i.test(path)) return 'data:image/svg+xml,' + encodeURIComponent(files.get(path) ?? '') + '#';
    let html = files.get(path) ?? '<p style="font-family:sans-serif">Файла нет</p>';
    html = html.replace(/<link[^>]+href="([^"]+\.css)"[^>]*>/g, (m, f) => (files.has(f) ? `<style>${files.get(f)}</style>` : m));
    html = html.replace(/<script[^>]+src="([^"]+\.js)"[^>]*><\/script>/g, (m, f) => (files.has(f) ? `<script>${files.get(f)}</script>` : m));
    return URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  },

  async getSettings() {
    return withDefaults(structuredClone(settings));
  },
  async saveSettings(s) {
    if (s.model.contextScale !== settings.model.contextScale || s.model.boost !== settings.model.boost) {
      startedAt = Date.now();
      loadingMs = 2000;
    }
    settings = structuredClone(s);
  },

  async getEngine() {
    return { build: mockBuildNo };
  },
  async checkEngine() {
    await delay(700);
    return { build: mockBuildNo, latest: 13706, sizeMb: 624 };
  },
  async updateEngine() {
    mockDownload('server');
    window.setTimeout(() => (mockBuildNo = 13706), 7900);
  },
  async getNight() {
    return mockNight;
  },
  async nightPrograms() {
    await delay(900);
    return { battery: false, list: mockPrograms.map((x) => ({ ...x })) };
  },
  async night(q) {
    if (q.do === 'finish') setMockNight({ finish: q.finish, actAt: null });
    if (q.do === 'stop') setMockNight({ on: false, since: null, actAt: null });
    if (q.do === 'seen') setMockNight({ doneAt: null });
    if (q.do === 'restore' || q.do === 'forget') setMockNight({ closed: [], doneAt: null, stayed: [] });
    if (q.do === 'start') {
      const mine = mockPrograms.filter((x) => q.close.includes(x.id));
      for (const x of mockPrograms) x.picked = mine.includes(x);
      setMockNight({ closing: { done: 0, total: mine.length }, stayed: [], closed: [], freedMb: 0, freedGpuMb: 0 });
      for (const [i, x] of mine.entries()) {
        await delay(350);
        const { closed, stayed, freedMb, freedGpuMb } = mockNight;
        // В заглушке Word спрашивает о несохранённом документе
        if (x.name === 'Microsoft Word') setMockNight({ stayed: [...stayed, x.name] });
        else setMockNight({ closed: [...closed, { name: x.name, icon: x.icon }], freedMb: freedMb + x.mb, freedGpuMb: freedGpuMb + x.gpuMb });
        setMockNight({ closing: { done: i + 1, total: mine.length } });
      }
      setMockNight({ on: true, finish: q.finish, since: Date.now(), closing: null, doneAt: null });
    }
    return { ...mockNight };
  },
  async checkUpdate() {
    await delay(700);
    return { current: '0.3.2', latest: '1.0.0', newer: true, page: 'https://github.com/AKDworks/Synapane/releases', git: false };
  },
  async startUpdate() {
    mockUpdateAt = Date.now();
  },
  async getUpdate() {
    const step = (['download', 'install', 'build'] as const)[Math.floor((Date.now() - mockUpdateAt) / 1500)];
    return step ? { current: '0.2.2', state: 'working', step } : { current: '0.2.2', state: 'error', error: 'Это заглушка, обновлять нечего.' };
  },

  keepAlive(onChange, _onSleep, onNight) {
    tellNight = onNight;
    onChange(true);
    return () => {};
  },
};
