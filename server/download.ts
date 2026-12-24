/*
 * Скачивание в мастере настройки: llama.cpp (официальная сборка с GitHub) и проверенные модели (Hugging Face).
 * Всё ложится в data/: llama.cpp — в data/llama.cpp, модели — каждая в свою папку data/models/<id>.
 * Качаем в файл .part и продолжаем с того же места, если загрузку остановили или оборвалась сеть.
 * Большие файлы — в несколько потоков: Hugging Face ограничивает скорость одного соединения.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { CatalogModel, DownloadState, ImageModel, VoiceModel } from '../src/api/types.ts';
import { quantOf } from '../src/api/logic.ts';
import { gpuSummary } from './gpu.ts';

/**
 * Проверенные модели (сборки unsloth на Hugging Face), по семействам и размеру. В files первым идёт сам файл модели,
 * mmproj — «глаза» для картинок, последнее число — предел памяти модели в тысячах токенов. Инструменты и размышления
 * есть у всех (проверено по шаблонам разговора). base — имя для ссылки «другие версии» (в том числе переделанные, вроде Heretic).
 */
const CATALOG: (CatalogModel & { repo: string; base: string; files: { path: string; mb: number }[] })[] = [
  m('qwen3.5-4b', 'Qwen3.5 4B', 'qwen', 'Компактная модель для простых задач', 'unsloth/Qwen3.5-4B-GGUF', 'Qwen3.5-4B', [['Qwen3.5-4B-Q4_K_M.gguf', 2614], ['mmproj-F16.gguf', 641]], 256),
  m('qwen3.5-9b', 'Qwen3.5 9B', 'qwen', 'Сбалансированная модель на каждый день', 'unsloth/Qwen3.5-9B-GGUF', 'Qwen3.5-9B', [['Qwen3.5-9B-Q4_K_M.gguf', 5417], ['mmproj-F16.gguf', 876]], 256),
  m('qwen3.8-27b', 'Qwen3.8 27B', 'qwen', 'Глубокие рассуждения, умеренная скорость', 'unsloth/Qwen3.8-27B-GGUF', 'Qwen3.8-27B', [['Qwen3.8-27B-UD-Q4_K_M.gguf', 15797], ['mmproj-F16.gguf', 885]], 256),
  m('qwen4-35b-a3b', 'Qwen4 35B A3B', 'qwen', 'Флагман линейки Qwen', 'unsloth/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B', [
    ['UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf', 22568],
    ['UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf', 10987],
    ['mmproj-F16.gguf', 858],
  ], 1024),
  m('qwen4-35b-a3b-heretic', 'Qwen4 35B A3B Heretic', 'qwen', 'Флагман Qwen без цензуры', 'synthetic0x/Qwen4-35B-A3B-Heretic-GGUF', 'Qwen4-35B-A3B-Heretic', [
    ['Qwen4-35B-A3B-Heretic-IQ3_M.gguf', 26454],
    ['mmproj-Qwen4-35B-A3B-Heretic-BF16.gguf', 861],
    // Дополнение V2: включается переключателем на странице «Модели»
    ['Qwen4-35B-A3B-Heretic-V2-DenseOnly.gguf', 2],
  ], 1024),
  m('gemma-4-e4b', 'Gemma 4 E4B', 'gemma', 'Компактная и отзывчивая', 'unsloth/gemma-4-E4B-it-GGUF', 'gemma-4-E4B', [['gemma-4-E4B-it-Q4_K_M.gguf', 4747], ['mmproj-F16.gguf', 944]], 128),
  m('gemma-4-12b', 'Gemma 4 12B', 'gemma', 'Высокое качество при умеренных требованиях', 'unsloth/gemma-4-12b-it-GGUF', 'gemma-4-12b', [['gemma-4-12b-it-Q4_K_M.gguf', 6792], ['mmproj-F16.gguf', 167]], 256),
  m('gemma-4-26b-a4b', 'Gemma 4 26B A4B', 'gemma', 'Высокое качество на высокой скорости', 'unsloth/gemma-4-26B-A4B-it-GGUF', 'gemma-4-26B-A4B', [['gemma-4-26B-A4B-it-UD-Q4_K_M.gguf', 16162], ['mmproj-F16.gguf', 1138]], 256),
  m('nemotron-3.5-bolt-e4b', 'Nemotron 3.5 Bolt E4B', 'nvidia', 'Компактная модель от NVIDIA', 'unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF', 'Nemotron-3.5-Bolt', [['NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q4_K_XL.gguf', 4826], ['mmproj-F16.gguf', 944]], 128),
  m('lfm2.5-24b-a2b', 'LFM2.5 24B A2B', 'liquid', 'Максимальная скорость, работает только с текстом', 'unsloth/LFM2.5-24B-A2B-GGUF', 'LFM2.5-24B-A2B', [['LFM2.5-24B-A2B-UD-Q4_K_XL.gguf', 14188]], 128),
  m('glm-4.7-flash', 'GLM-4.7-Flash 30B A3B', 'zhipu', 'Сильна в коде и работе с инструментами, только текст', 'unsloth/GLM-4.7-Flash-GGUF', 'GLM-4.7-Flash', [['GLM-4.7-Flash-UD-Q4_K_XL.gguf', 16709]], 198),
];

function m(id: string, name: string, family: string, desc: string, repo: string, base: string, files: [string, number][], contextK: number) {
  return {
    id,
    name,
    family,
    desc,
    repo,
    base,
    files: files.map(([path, mb]) => ({ path, mb })),
    sizeMb: files.filter(([p]) => !/mmproj/i.test(p)).reduce((s, [, mb]) => s + mb, 0),
    link: `https://huggingface.co/models?library=gguf&sort=downloads&search=${encodeURIComponent(base)}`,
    quant: quantOf(files[0][0]),
    vision: files.some(([p]) => /mmproj/i.test(p)),
    thinking: true,
    tools: true,
    maxContext: contextK * 1024,
  };
}

export const catalog = (): CatalogModel[] =>
  CATALOG.map(({ repo: _r, base: _b, files: _f, ...m }) => {
    const path = downloadedModel(m.id);
    return path ? { ...m, path, diskMb: diskMb(m.id) } : m;
  });

/** files — что качает загрузка: при отмене это удаляется вместе с недокачанными кусками. */
const jobs = new Map<string, DownloadState & { abort?: AbortController; files?: string[] }>();
export const downloads = (): DownloadState[] => [...jobs.values()].map(({ abort: _a, files: _f, ...s }) => s);

let dataDir = '';
export const llamaDir = () => path.join(dataDir, 'llama.cpp');
export const modelsDir = () => path.join(dataDir, 'models');
export function initDownloads(data: string) {
  dataDir = data;
}

const MB = 1048576;

/** Сколько потоков качают один файл и на какие куски он режется. */
const THREADS = 8;
const PIECE = 64 * MB;
/** Кусок файла: от start до end включительно, скачано до pos. */
interface Piece {
  start: number;
  end: number;
  pos: number;
}
/** Что скачано у многопоточной загрузки: лежит рядом с .part, чтобы продолжить после остановки. */
const mapFile = (file: string) => file + '.part.json';
function readMap(file: string): { total: number; pieces: Piece[] } | null {
  try {
    return JSON.parse(fs.readFileSync(mapFile(file), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Скачать url в file. Есть file.part — докачиваем с того места. onBytes — сколько байт пришло с прошлого раза.
 * Сервер умеет отдавать файл частями, а файл большой — качаем в несколько потоков, иначе одним.
 */
async function fetchTo(url: string, file: string, signal: AbortSignal, onBytes: (n: number) => void) {
  if (fs.existsSync(file)) return;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // Узнаём размер и умеет ли сервер отдавать куски; заодно берём адрес после переадресаций
  const probe = await fetch(url, { headers: { 'user-agent': 'Synapane', range: 'bytes=0-0' }, signal });
  await probe.body?.cancel().catch(() => {});
  const total = Number(/\/(\d+)$/.exec(probe.headers.get('content-range') ?? '')?.[1]);
  if (probe.status === 206 && total > PIECE * 2) return fetchParallel(url, probe.url || url, file, total, signal, onBytes);
  return fetchSingle(url, file, signal, onBytes);
}

/** Несколько потоков: каждый берёт следующий недокачанный кусок и пишет его на своё место в .part. */
async function fetchParallel(origin: string, url: string, file: string, total: number, signal: AbortSignal, onBytes: (n: number) => void) {
  const part = file + '.part';
  let map = readMap(file);
  if (!map || map.total !== total || !fs.existsSync(part)) {
    // Начало могло остаться от загрузки одним потоком — его не качаем заново
    const have = !map && fs.existsSync(part) ? Math.min(fs.statSync(part).size, total) : 0;
    if (!fs.existsSync(part) || map) await fsp.writeFile(part, '');
    const pieces: Piece[] = [];
    if (have) pieces.push({ start: 0, end: have - 1, pos: have });
    for (let s = have; s < total; s += PIECE) pieces.push({ start: s, end: Math.min(s + PIECE, total) - 1, pos: s });
    map = { total, pieces };
  }
  const saveMap = () => fsp.writeFile(mapFile(file), JSON.stringify(map)).catch(() => {});
  await saveMap();
  const fd = await fsp.open(part, 'r+');
  // Ошибка одного потока останавливает остальные
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const saver = setInterval(saveMap, 2000);
  const queue = map.pieces.filter((p) => p.pos <= p.end);

  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      // Сеть оборвалась посреди куска — пробуем ещё пару раз с того же места
      for (let attempt = 0; p.pos <= p.end; attempt++) {
        try {
          const res = await fetch(url, { headers: { 'user-agent': 'Synapane', range: `bytes=${p.pos}-${p.end}` }, signal: stop.signal });
          if (res.status !== 206 || !res.body) throw new Error(`сервер ответил ${res.status}`);
          for await (const chunk of Readable.fromWeb(res.body as import('node:stream/web').ReadableStream) as AsyncIterable<Buffer>) {
            const len = Math.min(chunk.length, p.end - p.pos + 1);
            await fd.write(chunk, 0, len, p.pos);
            p.pos += len;
            onBytes(len);
          }
        } catch (e) {
          if (stop.signal.aborted || attempt >= 3) throw e;
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
          // Ссылка на хранилище Hugging Face временная — могла истечь, берём свежую
          try {
            const r = await fetch(origin, { headers: { 'user-agent': 'Synapane', range: 'bytes=0-0' }, signal: stop.signal });
            await r.body?.cancel().catch(() => {});
            if (r.status === 206 && r.url) url = r.url;
          } catch {
            // попробуем со старой
          }
        }
      }
    }
  };
  // Ждём все потоки до конца, даже если один упал: файл закрываем, только когда в него никто не пишет
  const results = await Promise.allSettled(Array.from({ length: THREADS }, () => worker().catch((e) => (stop.abort(), Promise.reject(e)))));
  clearInterval(saver);
  signal.removeEventListener('abort', onAbort);
  await fd.close();
  await saveMap();
  const errors = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as Error] : []));
  if (errors.length) throw errors.find((e) => e?.name !== 'AbortError') ?? errors[0];
  await fsp.rename(part, file);
  await fsp.rm(mapFile(file), { force: true });
}

/** Одним потоком: для маленьких файлов и серверов, которые не отдают файл частями. */
async function fetchSingle(url: string, file: string, signal: AbortSignal, onBytes: (n: number) => void) {
  const part = file + '.part';
  if (readMap(file)) {
    // Остался .part от многопоточной загрузки — одним потоком его не продолжить
    await fsp.rm(part, { force: true });
    await fsp.rm(mapFile(file), { force: true });
  }
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  const res = await fetch(url, { headers: { 'user-agent': 'Synapane', ...(have ? { range: `bytes=${have}-` } : {}) }, signal });
  if (res.status === 416) {
    // Файл уже скачан целиком
    await fsp.rename(part, file);
    return;
  }
  if (!res.ok || !res.body) throw new Error(`сервер ответил ${res.status}`);
  if (res.status === 200 && have) {
    // Сервер не умеет продолжать — качаем заново
    onBytes(-have);
    have = 0;
  }
  const count = new Transform({
    transform(chunk: Buffer, _enc, done) {
      onBytes(chunk.length);
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), count, fs.createWriteStream(part, { flags: have ? 'a' : 'w' }), {
    signal,
  });
  await fsp.rename(part, file);
}

/** Сколько уже лежит на диске (готовые файлы и куски .part) — чтобы полоска продолжалась, а не начиналась с нуля. */
function already(file: string): number {
  if (fs.existsSync(file)) return fs.statSync(file).size;
  // Многопоточная загрузка: .part уже полного размера, скачанное — по кускам
  const map = readMap(file);
  if (map) return map.pieces.reduce((s, p) => s + (p.pos - p.start), 0);
  if (fs.existsSync(file + '.part')) return fs.statSync(file + '.part').size;
  return 0;
}

/** Хватит ли места на диске (с запасом 1 ГБ). */
async function checkSpace(dir: string, needMb: number) {
  await fsp.mkdir(dir, { recursive: true });
  const st = await fsp.statfs(dir);
  const freeMb = (st.bavail * st.bsize) / MB;
  if (freeMb < needMb + 1024)
    throw new Error(`не хватает места на диске: нужно ${(needMb / 1024).toFixed(1)} ГБ, свободно ${(freeMb / 1024).toFixed(1)} ГБ`);
}

/** Запустить загрузку в фоне; ход виден через downloads(). Уже идёт — ничего не делаем. */
function run(id: string, totalMb: number, files: string[], work: (job: DownloadState, signal: AbortSignal) => Promise<string>) {
  const cur = jobs.get(id);
  if (cur?.state === 'running') return;
  const abort = new AbortController();
  const job: DownloadState & { abort?: AbortController; files?: string[] } = { id, state: 'running', doneMb: 0, totalMb, abort, files };
  jobs.set(id, job);
  work(job, abort.signal).then(
    (p) => Object.assign(job, { state: 'done', path: p, doneMb: job.totalMb, abort: undefined }),
    (e) =>
      Object.assign(job, {
        state: abort.signal.aborted ? 'stopped' : 'error',
        error: abort.signal.aborted ? undefined : `Не удалось скачать: ${(e as Error).message}`,
        abort: undefined,
      }),
  );
}

export function cancelDownload(id: string) {
  jobs.get(id)?.abort?.abort();
}

/** «Отменить»: остановить и удалить всё, что успело скачаться, — следующая загрузка начнётся с нуля. */
export async function discardDownload(id: string) {
  const job = jobs.get(id);
  if (!job) return;
  job.abort?.abort();
  // Ждём, пока загрузка правда встанет и закроет файлы
  for (let i = 0; i < 50 && job.state === 'running'; i++) await new Promise((r) => setTimeout(r, 100));
  for (const f of job.files ?? []) for (const x of [f, f + '.part', f + '.part.json']) await fsp.rm(x, { force: true }).catch(() => {});
  jobs.delete(id);
}

// ---------- llama.cpp ----------

/** Какую сборку брать: CUDA 13 или 12 для NVIDIA (по версии драйвера), иначе Vulkan — работает на AMD и Intel. */
function buildKind(): 'cuda-13' | 'cuda-12' | 'vulkan' {
  try {
    const out = execFileSync('nvidia-smi', { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const m = out.match(/CUDA(?: UMD)? Version:\s*(\d+)\.(\d+)/);
    if (m) {
      const major = Number(m[1]);
      const minor = Number(m[2]);
      if (major >= 13) return 'cuda-13';
      if (major === 12 && minor >= 4) return 'cuda-12';
    }
  } catch {
    // не NVIDIA или nvidia-smi нет
  }
  return 'vulkan';
}

/** Ищем llama-server.exe в распакованной папке (сборка может лежать во вложенной папке). */
function findExe(dir: string): string | null {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === 'llama-server.exe') return p;
    if (e.isDirectory()) {
      const inner = findExe(p);
      if (inner) return inner;
    }
  }
  return null;
}

/** Распаковать zip встроенным в Windows tar. */
export function unzip(zip: string, to: string): Promise<void> {
  return new Promise((resolve, reject) =>
    // Полный путь: в PATH может стоять tar из Git, он не понимает пути вида D:\...
    execFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', to], { windowsHide: true }, (e, _o, err) => (e ? reject(new Error(err.trim() || e.message)) : resolve())),
  );
}

/** stopModel — перед заменой старой сборки: файлы работающей программы Windows удалить не даст. */
export async function startServerDownload(stopModel: () => Promise<unknown>) {
  const kind = buildKind();
  type Asset = { name: string; size: number; browser_download_url: string };
  const res = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10', {
    headers: { 'user-agent': 'Synapane', accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub ответил ${res.status}`);
  const releases = (await res.json()) as { assets: Asset[] }[];
  const want =
    kind === 'vulkan'
      ? [/^llama-b\d+-bin-win-vulkan-x64\.zip$/]
      : kind === 'cuda-13'
        ? [/^llama-b\d+-bin-win-cuda-13[\d.]*-x64\.zip$/, /^cudart-llama-bin-win-cuda-13[\d.]*-x64\.zip$/]
        : [/^llama-b\d+-bin-win-cuda-12[\d.]*-x64\.zip$/, /^cudart-llama-bin-win-cuda-12[\d.]*-x64\.zip$/];
  let assets: Asset[] | null = null;
  for (const r of releases) {
    const found = want.map((re) => r.assets.find((a) => re.test(a.name)));
    if (found.every(Boolean)) {
      assets = found as Asset[];
      break;
    }
  }
  if (!assets) throw new Error('не нашёл сборку llama.cpp для Windows');
  const totalMb = assets.reduce((s, a) => s + a.size, 0) / MB;
  await checkSpace(dataDir, totalMb * 2.5);
  const tmp = path.join(dataDir, 'downloads');
  run('server', totalMb, assets.map((a) => path.join(tmp, a.name)), async (job, signal) => {
    const files = assets.map((a) => ({ a, file: path.join(tmp, a.name) }));
    job.doneMb = files.reduce((s, f) => s + already(f.file), 0) / MB;
    for (const { a, file } of files) await fetchTo(a.browser_download_url, file, signal, (n) => (job.doneMb += n / MB));
    // Распаковываем в чистую папку: старые файлы другой сборки не смешиваются с новыми
    const dir = llamaDir();
    if (fs.existsSync(dir)) await stopModel();
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true });
    for (const { file } of files) await unzip(file, dir);
    const exe = findExe(dir);
    if (!exe) throw new Error('в архиве нет llama-server.exe');
    for (const { file } of files) await fsp.rm(file, { force: true });
    return exe;
  });
}

// ---------- Модели ----------

export async function startModelDownload(id: string) {
  const m = CATALOG.find((x) => x.id === id);
  if (!m) throw new Error('нет такой модели');
  const dir = path.join(modelsDir(), m.id);
  const totalMb = m.files.reduce((s, f) => s + f.mb, 0);
  const files = m.files.map((f) => ({ url: `https://huggingface.co/${m.repo}/resolve/main/${f.path}`, file: path.join(dir, path.basename(f.path)) }));
  const haveMb = files.reduce((s, f) => s + already(f.file), 0) / MB;
  await checkSpace(dir, totalMb - haveMb);
  run(id, totalMb, files.map((f) => f.file), async (job, signal) => {
    job.doneMb = haveMb;
    for (const f of files) await fetchTo(f.url, f.file, signal, (n) => (job.doneMb += n / MB));
    return files[0].file;
  });
}

// ---------- Голос: модели распознавания речи (sherpa-onnx) ----------

/**
 * Модели для голосового ввода: работают на процессоре через sherpa-onnx, видеопамять не занимают.
 * Архивы — из релизов sherpa-onnx на GitHub; каждая модель распаковывается в data/voice/<id>.
 */
export type VoiceKind = 'transducer' | 'nemo' | 'streaming' | 'moonshine';
const VOICE: (VoiceModel & { archive: string; kind: VoiceKind })[] = [
  {
    id: 'gigaam-v4',
    name: 'GigaAM v4',
    author: 'Сбер',
    family: 'salute',
    link: 'https://huggingface.co/ai-sage/GigaAM-v4',
    desc: 'Лучшая точность для русского, сама ставит знаки препинания',
    langs: 'Русский, английский',
    sizeMb: 159,
    archive: 'sherpa-onnx-nemo-transducer-punct-giga-am-v4-ru-en-2026-11-28',
    kind: 'nemo',
  },
  {
    id: 'zipformer-ru',
    name: 'Zipformer RU',
    author: 'k2',
    family: 'k2',
    link: 'https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-ru-2025-04-20',
    desc: 'Лёгкая модель для слабых компьютеров',
    langs: 'Русский',
    sizeMb: 57,
    archive: 'sherpa-onnx-zipformer-ru-int8-2025-04-20',
    kind: 'transducer',
  },
  {
    id: 'vosk-small-ru',
    name: 'Vosk Small RU',
    author: 'Alpha Cephei',
    family: 'vosk',
    link: 'https://huggingface.co/alphacep/vosk-model-small-ru',
    desc: 'Самая лёгкая, подойдёт любому компьютеру',
    langs: 'Русский',
    sizeMb: 23,
    archive: 'sherpa-onnx-streaming-zipformer-small-ru-vosk-int8-2025-08-16',
    kind: 'streaming',
  },
  {
    id: 'moonshine-base-en',
    name: 'Moonshine Base',
    author: 'Moonshine AI',
    family: 'moonshine',
    link: 'https://huggingface.co/moonshine-ai/moonshine-base',
    desc: 'Быстрая и точная для английского',
    langs: 'Английский',
    sizeMb: 106,
    archive: 'sherpa-onnx-moonshine-base-en-quantized-2026-02-27',
    kind: 'moonshine',
  },
];

export const voiceDir = () => path.join(dataDir, 'voice');
/** Папка распакованной модели (внутри архива всё лежит в папке с его именем). */
const voicePath = (m: { id: string; archive: string }) => path.join(voiceDir(), m.id, m.archive);
const voiceReady = (m: { id: string; archive: string }) => fs.existsSync(path.join(voicePath(m), 'tokens.txt'));

export const voiceModels = (): VoiceModel[] =>
  VOICE.map(({ archive: _a, kind: _k, ...v }) => {
    const m = VOICE.find((x) => x.id === v.id)!;
    return voiceReady(m) ? { ...v, path: voicePath(m), diskMb: diskMb(m.id) } : v;
  });

/** Скачанная модель: папка с файлами и как её запускать. */
export function voiceModel(id: string): { dir: string; kind: VoiceKind } | null {
  const m = VOICE.find((x) => x.id === id);
  return m && voiceReady(m) ? { dir: voicePath(m), kind: m.kind } : null;
}

export const isVoiceModel = (id: string) => VOICE.some((x) => x.id === id);

export async function startVoiceDownload(id: string) {
  const m = VOICE.find((x) => x.id === id);
  if (!m) throw new Error('нет такой модели');
  const file = path.join(dataDir, 'downloads', m.archive + '.tar.bz2');
  const haveMb = already(file) / MB;
  await checkSpace(dataDir, m.sizeMb * 2.5 - haveMb);
  run(id, m.sizeMb, [file], async (job, signal) => {
    job.doneMb = haveMb;
    await fetchTo(`https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${m.archive}.tar.bz2`, file, signal, (n) => (job.doneMb += n / MB));
    const dir = path.join(voiceDir(), m.id);
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true });
    await unzip(file, dir);
    if (!voiceReady(m)) throw new Error('в архиве нет модели');
    await fsp.rm(file, { force: true });
    return voicePath(m);
  });
}

/** Модель скачана раньше — путь к её файлу (для мастера: показать как «уже есть»). */
export function downloadedModel(id: string): string | null {
  const m = CATALOG.find((x) => x.id === id);
  if (!m) return null;
  const f = path.join(modelsDir(), m.id, path.basename(m.files[0].path));
  return m.files.every((x) => fs.existsSync(path.join(modelsDir(), m.id, path.basename(x.path)))) ? f : null;
}

// ---------- Картинки: движок stable-diffusion.cpp и модели ----------

/** Папка для всего, что связано с картинками: движок, модели, галерея. */
export const imagesDir = () => path.join(dataDir, 'images');
export const imageEngineDir = () => path.join(imagesDir(), 'engine');
/** Модели лежат по папкам, как их ищет sd-server: diffusion_models, text_encoders, vae. */
export const imageModelsDir = () => path.join(imagesDir(), 'models');

/** forEdit — файл нужен только для правки готовых картинок: рисовать с нуля модель может и без него. */
type ImageFile = { repo: string; path: string; dir: 'diffusion_models' | 'text_encoders' | 'vae'; mb: number; forEdit?: boolean };
/**
 * Модели для картинок. recipe — готовый набор настроек sd-server (шаги, сила подсказки, способ рисования):
 * ему нужны три файла — сама модель, «понимающая текст» языковая модель и VAE (переводит результат в пиксели).
 */
type ImageEntry = ImageModel & { recipe: string; files: ImageFile[] };
const IMAGE: ImageEntry[] = (
  [
  {
    id: 'z-image-turbo',
    name: 'Z-Image Turbo',
    author: 'Tongyi-MAI',
    family: 'tongyi',
    link: 'https://huggingface.co/Tongyi-MAI/Z-Image-Turbo',
    desc: 'Основная модель: быстрая, фотореалистичная',
    sizeMb: 0,
    recipe: 'z-image-turbo',
    files: [
      { repo: 'leejet/Z-Image-Turbo-GGUF', path: 'z_image_turbo-Q4_K.gguf', dir: 'diffusion_models', mb: 3685 },
      { repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF', path: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', dir: 'text_encoders', mb: 2382 },
      { repo: 'Comfy-Org/Z-Image-Turbo', path: 'split_files/vae/ae.safetensors', dir: 'vae', mb: 320 },
    ],
  },
  {
    id: 'flux2-klein-4b',
    name: 'FLUX.2 klein 4B',
    author: 'Black Forest Labs',
    family: 'bfl',
    link: 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B',
    desc: 'Самая лёгкая и быстрая, для слабых видеокарт',
    sizeMb: 0,
    edit: true,
    recipe: 'flux2-klein-4b',
    files: [
      { repo: 'unsloth/FLUX.2-klein-4B-GGUF', path: 'flux-2-klein-4b-Q4_K_M.gguf', dir: 'diffusion_models', mb: 2484 },
      { repo: 'unsloth/Qwen3-4B-GGUF', path: 'Qwen3-4B-Q4_K_M.gguf', dir: 'text_encoders', mb: 2382 },
      { repo: 'Comfy-Org/flux2-klein-4B', path: 'split_files/vae/flux2-vae.safetensors', dir: 'vae', mb: 321 },
    ],
  },
  {
    id: 'qwen-image-2.1-turbo',
    name: 'Qwen-Image 2.1 Turbo',
    author: 'Qwen',
    family: 'qwen',
    link: 'https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo',
    desc: 'Самая умелая, но тяжелее остальных',
    sizeMb: 0,
    edit: true,
    lettering: true,
    recipe: 'qwen-image-21-turbo',
    files: [
      { repo: 'Comfy-Org/Qwen-Image-2.1', path: 'diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors', dir: 'diffusion_models', mb: 6921 },
      { repo: 'Qwen/Qwen3-VL-8B-Instruct-GGUF', path: 'Qwen3VL-8B-Instruct-Q4_K_M.gguf', dir: 'text_encoders', mb: 4795 },
      // «Глаза»: с ними модель видит картинку, которую просят изменить
      { repo: 'Qwen/Qwen3-VL-8B-Instruct-GGUF', path: 'mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf', dir: 'text_encoders', mb: 717, forEdit: true },
      { repo: 'Comfy-Org/Qwen-Image-2.1', path: 'vae/qwen_image_2.1_vae_bf16.safetensors', dir: 'vae', mb: 644 },
    ],
  },
  ] as ImageEntry[]
).map((m) => ({ ...m, sizeMb: m.files.reduce((s, f) => s + f.mb, 0) }));

/** Путь файла модели внутри папки моделей (так его и называет sd-server). */
const imageRel = (f: ImageFile) => `${f.dir}/${path.basename(f.path)}`;
const imageFile = (f: ImageFile) => path.join(imageModelsDir(), f.dir, path.basename(f.path));
const imageReady = (m: { files: ImageFile[] }) => m.files.every((f) => f.forEdit || fs.existsSync(imageFile(f)));
/** Запас видеопамяти на сам рисунок (промежуточные данные) и на Windows, МБ. */
export const VRAM_SPARE = 2500;

export const imageModels = (): ImageModel[] =>
  IMAGE.map(({ recipe: _r, files, ...m }) => {
    const gpu = gpuSummary();
    const fits = gpu ? { fits: gpu.totalMb >= files.reduce((s, f) => s + (f.forEdit ? 0 : f.mb), 0) + VRAM_SPARE } : {};
    if (!imageReady({ files })) return { ...m, ...fits };
    const missing = files.filter((f) => !fs.existsSync(imageFile(f))).reduce((s, f) => s + f.mb, 0);
    return { ...m, ...fits, ...(missing ? { editMissingMb: missing } : {}), path: imageFile(files[0]), diskMb: diskMb(m.id) };
  });
export const isImageModel = (id: string) => IMAGE.some((x) => x.id === id);

/** Скачанная модель: набор настроек sd-server и файлы по местам (diffusion_model, llm, vae). */
/** largestMb — самая большая из частей: части работают по очереди, и в памяти разом нужна только она. */
export function imageModel(id: string, edit = false): { name: string; recipe: string; sizeMb: number; largestMb: number; models: Record<string, string> } | null {
  const m = IMAGE.find((x) => x.id === id);
  if (!m || !imageReady(m)) return null;
  // Правке нужны все файлы, рисованию с нуля — без «глаз»
  const files = m.files.filter((f) => edit || !f.forEdit);
  if (edit && !(m.edit && files.every((f) => fs.existsSync(imageFile(f))))) return null;
  const slot = { diffusion_models: 'diffusion_model', text_encoders: 'llm', vae: 'vae' } as const;
  return {
    name: m.name,
    recipe: m.recipe,
    sizeMb: files.reduce((s, f) => s + f.mb, 0),
    largestMb: Math.max(...files.map((f) => f.mb)),
    models: Object.fromEntries(files.map((f) => [f.forEdit ? 'llm_vision' : slot[f.dir], imageRel(f)])),
  };
}

/** Найти файл по имени в папке (сборки бывают во вложенных папках). */
function findFile(dir: string, name: string): string | null {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p;
    if (e.isDirectory()) {
      const inner = findFile(p, name);
      if (inner) return inner;
    }
  }
  return null;
}

/** sd-server.exe, если движок уже скачан. */
export const imageEngineExe = () => findFile(imageEngineDir(), 'sd-server.exe');

/**
 * Сборка движка с GitHub: CUDA 12 для NVIDIA, иначе Vulkan. Библиотеки CUDA (полгигабайта) берём
 * у llama.cpp, если там сборка под CUDA 12, — иначе докачиваем их отдельным архивом.
 * API GitHub не трогаем: без входа он пускает лишь 60 запросов в час с адреса, и этот лимит часто
 * съедают другие программы. Последнюю версию узнаём по обычной ссылке /releases/latest, имена архивов
 * у движка всегда одинаковые: sd-master-<коммит>-bin-win-….zip.
 */
const SD_REPO = 'https://github.com/leejet/stable-diffusion.cpp/releases';
async function engineAssets(): Promise<{ assets: { name: string; size: number; browser_download_url: string }[]; copyCuda: string | null }> {
  const latest = await fetch(SD_REPO + '/latest', { headers: { 'user-agent': 'Synapane' }, redirect: 'manual' });
  await latest.body?.cancel().catch(() => {});
  const tag = /\/releases\/tag\/([\w.-]+)/.exec(latest.headers.get('location') ?? '')?.[1];
  if (!tag) throw new Error(`не нашёл последнюю версию stable-diffusion.cpp (GitHub ответил ${latest.status})`);
  const sha = tag.split('-').pop();
  const asset = async (name: string) => {
    const url = `${SD_REPO}/download/${tag}/${name}`;
    const r = await fetch(url, { method: 'HEAD', headers: { 'user-agent': 'Synapane' } });
    if (!r.ok) throw new Error(`нет файла ${name} (GitHub ответил ${r.status})`);
    return { name, size: Number(r.headers.get('content-length')) || 0, browser_download_url: url };
  };
  const cuda = buildKind() !== 'vulkan';
  const main = await asset(`sd-master-${sha}-bin-win-${cuda ? 'cuda12' : 'vulkan'}-x64.zip`);
  if (!cuda) return { assets: [main], copyCuda: null };
  const lib = findFile(llamaDir(), 'cublasLt64_12.dll');
  if (lib) return { assets: [main], copyCuda: path.dirname(lib) };
  return { assets: [main, await asset('cudart-sd-bin-win-cu12-x64.zip')], copyCuda: null };
}

/** Скачать модель для картинок; движок, если его ещё нет, качается в той же загрузке. */
export async function startImageDownload(id: string) {
  const m = IMAGE.find((x) => x.id === id);
  if (!m) throw new Error('нет такой модели');
  const engine = imageEngineExe() ? null : await engineAssets();
  const tmp = path.join(dataDir, 'downloads');
  const engineFiles = (engine?.assets ?? []).map((a) => ({ url: a.browser_download_url, file: path.join(tmp, a.name), mb: a.size / MB }));
  const files = [...engineFiles, ...m.files.map((f) => ({ url: `https://huggingface.co/${f.repo}/resolve/main/${f.path}`, file: imageFile(f), mb: f.mb }))];
  const totalMb = files.reduce((s, f) => s + f.mb, 0);
  const haveMb = files.reduce((s, f) => s + already(f.file), 0) / MB;
  await checkSpace(dataDir, totalMb - haveMb + (engine ? 1024 : 0));
  // «Отменить» удаляет только то, что качала эта загрузка: уже скачанные файлы не трогаем
  const fresh = files.filter((f) => !fs.existsSync(f.file)).map((f) => f.file);
  run(id, totalMb, fresh, async (job, signal) => {
    job.doneMb = haveMb;
    for (const f of files) await fetchTo(f.url, f.file, signal, (n) => (job.doneMb += n / MB));
    if (engine) {
      const dir = imageEngineDir();
      await fsp.rm(dir, { recursive: true, force: true });
      await fsp.mkdir(dir, { recursive: true });
      for (const f of engineFiles) await unzip(f.file, dir);
      const exe = imageEngineExe();
      if (!exe) throw new Error('в архиве нет sd-server.exe');
      if (engine.copyCuda)
        for (const n of fs.readdirSync(engine.copyCuda).filter((x) => /^(cudart|cublas|cublasLt)64_\d+\.dll$/i.test(x)))
          await fsp.copyFile(path.join(engine.copyCuda, n), path.join(path.dirname(exe), n));
      for (const f of engineFiles) await fsp.rm(f.file, { force: true });
    }
    return imageFile(m.files[0]);
  });
}

// ---------- Удаление ----------

/**
 * Что стирается вместе с моделью: только то, что скачал сам Synapane. Файл, который нужен ещё одной модели
 * для картинок (скачанной или недокачанной), остаётся.
 */
function modelFiles(id: string): string[] {
  const voice = VOICE.find((x) => x.id === id);
  if (voice) return [path.join(voiceDir(), voice.id)];
  const image = IMAGE.find((x) => x.id === id);
  if (image) {
    const others = IMAGE.filter((x) => x.id !== id && (imageReady(x) || jobs.has(x.id)));
    const needed = new Set(others.flatMap((x) => x.files.map(imageFile)));
    return image.files.map(imageFile).filter((f) => !needed.has(f));
  }
  const chat = CATALOG.find((x) => x.id === id);
  return (chat?.files ?? []).map((f) => path.join(modelsDir(), id, path.basename(f.path)));
}

/** Сколько места освободится, МБ. */
function diskMb(id: string): number {
  const size = (p: string): number => {
    try {
      const st = fs.statSync(p);
      return st.isDirectory() ? fs.readdirSync(p).reduce((s, n) => s + size(path.join(p, n)), 0) : st.size;
    } catch {
      return 0;
    }
  };
  return Math.round(modelFiles(id).reduce((s, f) => s + size(f), 0) / MB);
}

export async function deleteModel(id: string) {
  if (jobs.get(id)?.state === 'running') throw new Error('Модель ещё скачивается. Сначала остановите загрузку.');
  const files = modelFiles(id);
  if (!files.length) throw new Error('Эту модель скачивал не Synapane. Удалите её через Проводник.');
  try {
    for (const f of files)
      for (const x of [f, f + '.part', f + '.part.json']) await fsp.rm(x, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    throw new Error('Файл модели занят другой программой. Закройте её и попробуйте снова.');
  }
  jobs.delete(id);
  // Папка модели чата: если там лежит что-то ещё, она останется
  if (CATALOG.some((x) => x.id === id)) await fsp.rmdir(path.join(modelsDir(), id)).catch(() => {});
}
