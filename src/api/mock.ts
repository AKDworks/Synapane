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
  ArtifactSummary,
  GpuInfo,
  SetupInfo,
  SetupModel,
  ModelStatus,
  Project,
  ProjectSummary,
  SearchResult,
  Settings,
  StoredChat,
  SynapaneApi,
  ToolResult,
} from './types';
import { DEFAULT_SETTINGS, withDefaults } from './types';
import { REPLIES_GENERAL, REPLY_ARTIFACT, REPLY_EDIT, REPLY_CODE, REPLY_IMAGE, REPLY_TABLE, SEED_CHATS, SEED_PROJECTS, SEED_FILES, type MockReply } from './mock-data';
import { artifactsFromChats } from '../artifacts';
import { applyMemory } from '../memory';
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
    maxContext: 262_144,
    lora: MOCK_MODELS_DIR + '\\Qwen4-35B-A3B-Heretic-V2-DenseOnly.gguf',
  },
  { path: MOCK_MODELS_DIR + '\\Qwen4-14B-Q4_K_M.gguf', name: 'Qwen4 14B', thinking: true, tools: true, sizeMb: 8_700, maxContext: 262_144 },
  { path: MOCK_MODELS_DIR + '\\Gemma-3-12B-it-Q4_K_M.gguf', name: 'Gemma 3 12B it', sizeMb: 7_300, maxContext: 131_072 },
  { path: MOCK_MODELS_DIR + '\\Qwen4-4B-Q8_0.gguf', name: 'Qwen4 4B', sizeMb: 4_100, maxContext: 32_768 },
];
/** ?fresh — мастер как на новом компьютере: ни llama-server, ни моделей (проверить скачивание). */
const fresh = new URLSearchParams(window.location.search).has('fresh');
const MOCK_CATALOG: CatalogModel[] = [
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
];
/** Заглушка скачивания: полоска идёт около 8 секунд. */
/** Модели для голоса (как на сервере); скачанных в заглушке сначала нет. */
const MOCK_VOICE: VoiceModel[] = [
  { id: 'gigaam-v4', name: 'GigaAM v4', author: 'Сбер', family: 'salute', link: 'https://huggingface.co/ai-sage/GigaAM-v4', desc: 'Лучшая точность для русского, сама ставит знаки препинания', langs: 'Русский, английский', sizeMb: 159 },
  { id: 'zipformer-ru', name: 'Zipformer RU', author: 'k2', family: 'k2', link: 'https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-ru-2025-04-20', desc: 'Лёгкая модель для слабых компьютеров', langs: 'Русский', sizeMb: 57 },
  { id: 'vosk-small-ru', name: 'Vosk Small RU', author: 'Alpha Cephei', family: 'vosk', link: 'https://huggingface.co/alphacep/vosk-model-small-ru', desc: 'Самая лёгкая, подойдёт любому компьютеру', langs: 'Русский', sizeMb: 23 },
  { id: 'moonshine-base-en', name: 'Moonshine Base', author: 'Moonshine AI', family: 'moonshine', link: 'https://huggingface.co/moonshine-ai/moonshine-base', desc: 'Быстрая и точная для английского', langs: 'Английский', sizeMb: 106 },
];

const MOCK_IMAGE: ImageModel[] = [
  { id: 'z-image-turbo', name: 'Z-Image Turbo', author: 'Tongyi-MAI', family: 'tongyi', link: 'https://huggingface.co/Tongyi-MAI/Z-Image-Turbo', desc: 'Основная модель: быстрая, фотореалистичная', fits: true, sizeMb: 6387 },
  { id: 'flux2-klein-4b', name: 'FLUX.2 klein 4B', author: 'Black Forest Labs', family: 'bfl', link: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B', desc: 'Самая лёгкая и быстрая, для слабых видеокарт', fits: true, edit: true, sizeMb: 5187 },
  { id: 'qwen-image-2.1-turbo', name: 'Qwen-Image 2.1 Turbo', author: 'Qwen', family: 'qwen', link: 'https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo', desc: 'Самая умелая, но тяжелее остальных', fits: false, edit: true, lettering: true, sizeMb: 13077 },
];
/** Галерея заглушки: картинки — цветные градиенты (SVG), рисуются за пару секунд. */
const mockGallery: (GalleryImage & { url: string })[] = [];
let mockUpdateAt = 0;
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
  const voice = MOCK_VOICE.find((v) => v.id === id);
  const image = MOCK_IMAGE.find((v) => v.id === id);
  const totalMb = id === 'server' ? 624 : (voice?.sizeMb ?? image?.sizeMb ?? MOCK_CATALOG.find((c) => c.id === id)?.sizeMb ?? 1000);
  const job: DownloadState = { id, state: 'running', doneMb: mockJobs.get(id)?.doneMb ?? 0, totalMb };
  mockJobs.set(id, job);
  const t = window.setInterval(() => {
    if (job.state !== 'running') return window.clearInterval(t);
    job.doneMb = Math.min(totalMb, job.doneMb + totalMb / 16);
    if (job.doneMb >= totalMb) {
      window.clearInterval(t);
      job.state = 'done';
      job.path = id === 'server' ? 'C:\\Synapane\\data\\llama.cpp\\llama-server.exe' : `C:\\Synapane\\data\\models\\${id}\\${id}.gguf`;
      const item = voice ?? image ?? MOCK_CATALOG.find((x) => x.id === id);
      if (item) item.diskMb = totalMb;
      if (voice) voice.path = `C:\\Synapane\\data\\voice\\${id}`;
      if (image) image.path = `C:\\Synapane\\data\\images\\models\\diffusion_models\\${id}.gguf`;
      else if (!voice && id !== 'server') {
        const c = MOCK_CATALOG.find((x) => x.id === id)!;
        c.path = job.path;
        MOCK_MODELS.push({ path: job.path, name: c.name, sizeMb: c.sizeMb });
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
let settings: Settings = structuredClone(DEFAULT_SETTINGS);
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

/** Откат в заглушке: id ответа → прежнее содержимое файлов (undefined — файла не было). */
const mockUndo = new Map<string, { folder: string; path: string; prev: string | undefined }[]>();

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

function sseStream(reply: AgentReply, signal: AbortSignal, promptTokens: number): ReadableStream<Uint8Array> {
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
    if (!setupDone()) return { state: 'setup' };
    if (idleStart && asleep) return { state: 'ready', model: mockModelName, contextSize: 8192 * settings.model.contextScale, baseContextSize: 8192, asleep: true, idle: true };
    const elapsed = Date.now() - startedAt;
    if (elapsed < loadingMs) {
      const progress = elapsed / loadingMs;
      const message =
        progress < 0.1 ? 'Запускаю llama-server…' : progress < 0.85 ? 'Читаю модель с диска…' : progress < 0.92 ? 'Готовлю память модели…' : 'Почти готово…';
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
    };
  },
  async startDownload(id) {
    await delay(300);
    mockDownload(id);
  },
  async switchModel(model) {
    await delay(300);
    mockCurrent = model;
    mockLora = null;
    mockModelName = MOCK_MODELS.find((m) => m.path === model)?.name ?? model;
    asleep = false;
    idleStart = false;
    startedAt = Date.now();
  },
  async setLora(on) {
    await delay(300);
    mockLora = on ? MOCK_MODELS.find((m) => m.path === mockCurrent)?.lora ?? null : null;
    startedAt = Date.now();
  },
  async deleteModel(id) {
    await delay(400);
    mockJobs.delete(id);
    const m = [...MOCK_VOICE, ...MOCK_IMAGE, ...MOCK_CATALOG].find((x) => x.id === id);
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
    if (!prompt.trim()) throw new Error('Пустое описание картинки.');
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
    mockCurrent = c.model;
    mockModelName = MOCK_MODELS.find((m) => m.path === c.model)?.name ?? c.model.split(/[\\/]/).pop()!.replace(/\.gguf$/i, '');
    settings = {
      ...settings,
      ui: { ...settings.ui, openIn: c.openIn },
      profile: { ...settings.profile, name: c.name.trim() },
      model: { ...settings.model, contextScale: c.contextScale, setupDone: true },
      ...(c.voice !== undefined ? { voice: { ...settings.voice, model: c.voice } } : {}),
    };
    sessionStorage.setItem('mock-setup-done', '1');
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

  async chatCompletions(req: ChatCompletionRequest, signal: AbortSignal) {
    if (asleep) {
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
    const reply: AgentReply = memoryCall ?? (req.tools?.some((t) => t.function.name !== 'remember') ? agentReply(req.messages) : pickReply(req.messages.filter((m) => m.role !== 'system')));
    const noThinking = req.chat_template_kwargs?.enable_thinking === false;
    // Размер запроса считаем так же, как модель: примерно 3,5 символа на токен
    const promptTokens = Math.round(JSON.stringify(req.messages).length / 3.5);
    busyUntil = Date.now() + 1500 + ((reply.reasoning?.length ?? 0) + (reply.content?.length ?? 0)) / 3.5 / TOKENS_PER_SECOND * 1000;
    return sseStream(noThinking ? { ...reply, reasoning: '' } : reply, signal, promptTokens);
  },

  async listChats(): Promise<ChatSummary[]> {
    return listChatSummaries(chats.values());
  },
  async getChat(id) {
    const c = chats.get(id);
    return c ? structuredClone(c) : null;
  },
  keepImage: async (dataUrl) => dataUrl,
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
  async deleteProject(id) {
    projects.delete(id);
    for (const c of chats.values()) if (c.projectId === id) delete c.projectId;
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
  previewUrl(folder, path = 'index.html') {
    // Заглушка: собираем страницу из виртуального диска в один файл (стили и скрипт — внутрь)
    const files = filesOf(folder);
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

  async checkUpdate() {
    await delay(700);
    return { current: '0.2.2', latest: '0.3.0', newer: true, page: 'https://github.com/AKDworks/Synapane/releases', git: false };
  },
  async startUpdate() {
    mockUpdateAt = Date.now();
  },
  async getUpdate() {
    const step = (['download', 'install', 'build'] as const)[Math.floor((Date.now() - mockUpdateAt) / 1500)];
    return step ? { current: '0.2.2', state: 'working', step } : { current: '0.2.2', state: 'error', error: 'Это заглушка, обновлять нечего.' };
  },

  keepAlive(onChange) {
    onChange(true);
    return () => {};
  },
};
