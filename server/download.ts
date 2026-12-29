/*
 * Скачивание в мастере настройки: llama.cpp (официальная сборка с GitHub) и проверенные модели (Hugging Face).
 * Всё ложится в data/: llama.cpp — в data/llama.cpp, модели — каждая в свою папку data/models/<id>.
 * Качаем в файл .part и продолжаем с того же места, если загрузку остановили или оборвалась сеть.
 * Большие файлы — в несколько потоков: Hugging Face ограничивает скорость одного соединения.
 */
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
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
type CatalogEntry = Omit<CatalogModel, 'builds'> & { repo: string; base: string; files: { path: string; mb: number }[] };
const CATALOG: CatalogEntry[] = [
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

/**
 * Другие сборки тех же моделей (квантования): легче и точнее основной. По три на модель, чтобы список не разрастался.
 * Скачиваются в ту же папку, «глаза» и дополнение у всех сборок общие. Номер сборки: <модель>@<квантование>.
 */
const MORE: Record<string, [string, number][][]> = {
  'qwen3.5-4b': [
    [['Qwen3.5-4B-UD-Q3_K_XL.gguf', 2324]],
    [['Qwen3.5-4B-Q6_K.gguf', 3363]],
    [['Qwen3.5-4B-Q8_0.gguf', 4275]],
  ],
  'qwen3.5-9b': [
    [['Qwen3.5-9B-UD-Q3_K_XL.gguf', 4820]],
    [['Qwen3.5-9B-Q6_K.gguf', 7113]],
    [['Qwen3.5-9B-Q8_0.gguf', 9086]],
  ],
  'qwen3.8-27b': [
    [['Qwen3.8-27B-UD-IQ3_XXS.gguf', 10428]],
    [['Qwen3.8-27B-UD-Q3_K_XL.gguf', 12537]],
    [['Qwen3.8-27B-UD-Q6_K.gguf', 20962]],
  ],
  'qwen4-35b-a3b': [
    [['UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf', 16417], ['UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf', 10987]],
    [['UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf', 19566], ['UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf', 10987]],
    [['UD-Q6_K/Qwen4-35B-A3B-UD-Q6_K-00001-of-00002.gguf', 27835], ['UD-Q6_K/Qwen4-35B-A3B-UD-Q6_K-00002-of-00002.gguf', 20752]],
  ],
  'qwen4-35b-a3b-heretic': [
    [['Qwen4-35B-A3B-Heretic-IQ2_M.gguf', 22941]],
    [['Qwen4-35B-A3B-Heretic-Q4_K_M.gguf', 34340]],
    [['Qwen4-35B-A3B-Heretic-Q6_K.gguf', 48647]],
  ],
  'gemma-4-e4b': [
    [['gemma-4-E4B-it-UD-Q3_K_XL.gguf', 4376]],
    [['gemma-4-E4B-it-Q6_K.gguf', 6747]],
    [['gemma-4-E4B-it-Q8_0.gguf', 7813]],
  ],
  'gemma-4-12b': [
    [['gemma-4-12b-it-UD-Q3_K_XL.gguf', 5744]],
    [['gemma-4-12b-it-Q6_K.gguf', 9333]],
    [['gemma-4-12b-it-Q8_0.gguf', 12083]],
  ],
  'gemma-4-26b-a4b': [
    [['gemma-4-26B-A4B-it-UD-Q3_K_XL.gguf', 12309]],
    [['gemma-4-26B-A4B-it-UD-Q5_K_M.gguf', 20171]],
    [['gemma-4-26B-A4B-it-UD-Q6_K.gguf', 22099]],
  ],
  'nemotron-3.5-bolt-e4b': [
    [['NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q3_K_XL.gguf', 4024]],
    [['NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q6_K_XL.gguf', 6923]],
    [['NVIDIA-Nemotron-3.5-Bolt-E4B-UD-Q8_K_XL.gguf', 7813]],
  ],
  'lfm2.5-24b-a2b': [
    [['LFM2.5-24B-A2B-UD-Q3_K_XL.gguf', 10440]],
    [['LFM2.5-24B-A2B-UD-Q6_K_XL.gguf', 20848]],
    [['LFM2.5-24B-A2B-Q8_0.gguf', 24313]],
  ],
  'glm-4.7-flash': [
    [['GLM-4.7-Flash-UD-Q3_K_XL.gguf', 13144]],
    [['GLM-4.7-Flash-UD-Q5_K_XL.gguf', 20689]],
    [['GLM-4.7-Flash-UD-Q6_K_XL.gguf', 24963]],
  ],
};
/**
 * Таблица Qwen4: модель берёт из неё по нескольку строк на слово, и она остаётся на диске. У Unsloth это весь
 * второй файл, у Heretic — часть единственного, МБ.
 */
const TABLE_FILE = /A3B-UD-\w+-00002-of-00002\.gguf$/;
const TABLE_PART: Record<string, number> = {
  'Qwen4-35B-A3B-Heretic-IQ2_M.gguf': 10987,
  'Qwen4-35B-A3B-Heretic-IQ3_M.gguf': 10987,
  'Qwen4-35B-A3B-Heretic-Q4_K_M.gguf': 13428,
  'Qwen4-35B-A3B-Heretic-Q6_K.gguf': 20752,
};
const tableOf = (f: { path: string; mb: number }) => (TABLE_FILE.test(f.path) ? f.mb : (TABLE_PART[f.path] ?? 0));

interface Build {
  id: string;
  quant: string;
  sizeMb: number;
  tableMb: number;
  /** Файлы самой сборки; первым — тот, что открывает llama-server. */
  own: { path: string; mb: number }[];
}
const isExtra = (p: string) => /mmproj|denseonly/i.test(p);
/** Все сборки модели от лёгкой к точной; у основной номер самой модели. */
function buildsOf(e: CatalogEntry): Build[] {
  const build = (own: { path: string; mb: number }[], main: boolean): Build => {
    const quant = quantOf(own[0].path) ?? '';
    return { id: main ? e.id : `${e.id}@${quant}`, quant, sizeMb: own.reduce((s, f) => s + f.mb, 0), tableMb: own.reduce((s, f) => s + tableOf(f), 0), own };
  };
  return [build(e.files.filter((f) => !isExtra(f.path)), true), ...(MORE[e.id] ?? []).map((l) => build(l.map(([path, mb]) => ({ path, mb })), false))].sort((a, b) => a.sizeMb - b.sizeMb);
}
/** Модель и сборка по номеру. */
function findBuild(id: string): { entry: CatalogEntry; build: Build } | null {
  const entry = CATALOG.find((x) => x.id === id.split('@')[0]);
  const build = entry && buildsOf(entry).find((b) => b.id === id);
  return entry && build ? { entry, build } : null;
}
const inFolder = (e: CatalogEntry, p: string) => path.join(modelsDir(), e.id, path.basename(p));
const buildReady = (e: CatalogEntry, b: Build) => b.own.every((f) => fs.existsSync(inFolder(e, f.path)));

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
  CATALOG.map((e) => {
    const { repo: _r, base: _b, files: _f, ...m } = e;
    const builds = buildsOf(e).map(({ id, quant, sizeMb, tableMb }) => {
      const path = downloadedModel(id);
      return { id, quant, sizeMb, ...(tableMb ? { tableMb } : {}), ...(path ? { path, diskMb: diskMb(id) } : {}) };
    });
    return { ...m, builds };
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

type Asset = { name: string; size: number; browser_download_url: string };
type Pick = (list: Asset[]) => Asset[] | null;
const LLAMA_REPO = 'https://github.com/ggml-org/llama.cpp/releases';

/**
 * Обычные страницы GitHub. API без входа пускает лишь 60 запросов в час с адреса, а в колледже или офисе адрес
 * один на всех. У самых свежих выпусков файлы ещё собираются, поэтому смотрим несколько подряд.
 */
async function fromPages(pick: Pick): Promise<Asset[] | null> {
  const get = async (url: string, method = 'GET') => {
    const r = await fetch(url, { method, headers: { 'user-agent': 'Synapane' }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`GitHub ответил ${r.status}`);
    return r;
  };
  const feed = await (await get(LLAMA_REPO + '.atom')).text();
  for (const tag of new Set([...feed.matchAll(/\/releases\/tag\/(b\d+)/g)].map((m) => m[1]))) {
    const page = await (await get(`${LLAMA_REPO}/expanded_assets/${tag}`)).text();
    const names = [...page.matchAll(/href="[^"]*\/releases\/download\/b\d+\/([\w.-]+)"/g)].map((m) => m[1]);
    const found = pick(names.map((name) => ({ name, size: 0, browser_download_url: `${LLAMA_REPO}/download/${tag}/${name}` })));
    if (!found) continue;
    return Promise.all(
      found.map(async (a) => {
        const size = Number((await get(a.browser_download_url, 'HEAD')).headers.get('content-length'));
        if (!size) throw new Error('GitHub не сказал размер файла');
        return { ...a, size };
      }),
    );
  }
  return null;
}

async function fromApi(pick: Pick): Promise<Asset[] | null> {
  const res = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10', {
    headers: { 'user-agent': 'Synapane', accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`GitHub ответил ${res.status}`);
  for (const r of (await res.json()) as { assets: Asset[] }[]) {
    const found = pick(r.assets);
    if (found) return found;
  }
  return null;
}

/** Почему llama-server не запускается: на чистой Windows обычно нет библиотек Visual C++, их ставят отдельно. */
export function whyNoStart(): string | null {
  const dir = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  return ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'].every((n) => fs.existsSync(path.join(dir, n)))
    ? null
    : 'в Windows нет компонента Microsoft Visual C++. Установите его с https://aka.ms/vc14/vc_redist.x64.exe и повторите';
}

/** Самая свежая сборка llama.cpp для этой видеокарты. */
export async function latestServer(): Promise<{ build: number; assets: Asset[]; totalMb: number }> {
  const kind = buildKind();
  const want =
    kind === 'vulkan'
      ? [/^llama-b\d+-bin-win-vulkan-x64\.zip$/]
      : kind === 'cuda-13'
        ? [/^llama-b\d+-bin-win-cuda-13[\d.]*-x64\.zip$/, /^cudart-llama-bin-win-cuda-13[\d.]*-x64\.zip$/]
        : [/^llama-b\d+-bin-win-cuda-12[\d.]*-x64\.zip$/, /^cudart-llama-bin-win-cuda-12[\d.]*-x64\.zip$/];
  const pick = (list: Asset[]) => {
    const found = want.map((re) => list.find((a) => re.test(a.name)));
    return found.every(Boolean) ? (found as Asset[]) : null;
  };
  const assets = await fromPages(pick).catch(() => null) ?? await fromApi(pick);
  if (!assets) throw new Error('не нашёл сборку llama.cpp для Windows');
  return { build: Number(/-b(\d+)-/.exec(assets[0].name)![1]), assets, totalMb: assets.reduce((s, a) => s + a.size, 0) / MB };
}

/** Номер сборки llama.cpp по самой программе; null — не запустилась или не сказала. */
const builds = new Map<string, number>();
export async function serverBuild(exe: string): Promise<number | null> {
  if (!exe || !fs.existsSync(exe)) return null;
  const st = fs.statSync(exe);
  const key = `${exe}|${st.mtimeMs}|${st.size}`;
  if (!builds.has(key)) {
    // Испорченный файл Windows отказывается запускать сразу, с исключением
    const text = await new Promise<string>((resolve) =>
      execFile(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 }, (_e, out, err) => resolve(`${out ?? ''}${err ?? ''}`)),
    ).catch(() => '');
    // «version: 1.2.0-dev (build 13706, commit …)», раньше — «version: 6123 (…)»
    const n = Number((/build (\d+)/.exec(text) ?? /version: (\d+)/.exec(text))?.[1]);
    if (!n) return null;
    builds.set(key, n);
  }
  return builds.get(key)!;
}

/**
 * stopModel — перед заменой старой сборки: файлы работающей программы Windows удалить не даст. Вернёт причину, если нельзя.
 * onReady — новая сборка на месте.
 */
export async function startServerDownload(stopModel: () => Promise<string | null>, onReady?: (exe: string) => Promise<unknown>) {
  const { assets, totalMb } = await latestServer();
  await checkSpace(dataDir, totalMb * 2.5);
  const tmp = path.join(dataDir, 'downloads');
  run('server', totalMb, assets.map((a) => path.join(tmp, a.name)), async (job, signal) => {
    const files = assets.map((a) => ({ a, file: path.join(tmp, a.name) }));
    job.doneMb = files.reduce((s, f) => s + already(f.file), 0) / MB;
    for (const { a, file } of files) await fetchTo(a.browser_download_url, file, signal, (n) => (job.doneMb += n / MB));
    // Распаковываем рядом и меняем папку, только когда новая сборка запускается: старая работает до последнего
    const dir = llamaDir();
    const fresh = dir + '.new';
    await fsp.rm(fresh, { recursive: true, force: true });
    await fsp.mkdir(fresh, { recursive: true });
    for (const { file } of files) await unzip(file, fresh);
    const found = findExe(fresh);
    builds.clear();
    if (!found) throw new Error('в архиве нет llama-server.exe');
    if (!(await serverBuild(found))) {
      await fsp.rm(fresh, { recursive: true, force: true });
      throw new Error(whyNoStart() ?? 'новая сборка llama.cpp на этом компьютере не запускается');
    }
    const busy = fs.existsSync(dir) ? await stopModel() : null;
    if (busy) throw new Error(busy);
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    await fsp.rename(fresh, dir);
    builds.clear();
    for (const { file } of files) await fsp.rm(file, { force: true });
    const exe = path.join(dir, path.relative(fresh, found));
    await onReady?.(exe);
    return exe;
  });
}

// ---------- Модели ----------

export async function startModelDownload(id: string) {
  const found = findBuild(id);
  if (!found) throw new Error('нет такой модели');
  const { entry: m, build } = found;
  const dir = path.join(modelsDir(), m.id);
  // «Глаза» уже скачаны с другой сборкой — второй раз не качаем и при отмене не трогаем
  const parts = [...build.own, ...m.files.filter((f) => isExtra(f.path) && !fs.existsSync(inFolder(m, f.path)))];
  const totalMb = parts.reduce((s, f) => s + f.mb, 0);
  const files = parts.map((f) => ({ url: `https://huggingface.co/${m.repo}/resolve/main/${f.path}`, file: inFolder(m, f.path) }));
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
    desc: 'Лучшая точность для русского, с пунктуацией',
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
    desc: 'Лёгкая, для слабых процессоров',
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
    desc: 'Минимальный размер',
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

// ---------- Перевод ----------

/**
 * Модели перевода, работают на процессоре (server/bergamot.ts). firefox — вид модели в списке Mozilla.
 */
const TRANSLATORS: (VoiceModel & { firefox: string })[] = [
  {
    id: 'firefox-ru-en',
    name: 'Firefox RU-EN',
    author: 'Mozilla',
    family: 'firefox',
    link: 'https://github.com/mozilla/translations',
    desc: 'Маленькая, переводит мгновенно',
    langs: 'Русский',
    sizeMb: 25,
    firefox: 'base-memory',
  },
];
export const translatorDir = () => path.join(dataDir, 'translate');
/** Движок: общий, качается с первой моделью. */
export const bergamotDir = () => path.join(translatorDir(), 'bergamot');
const bergamotReady = () => ['js', 'wasm'].every((x) => fs.existsSync(path.join(bergamotDir(), 'bergamot-translator-worker.' + x)));
export const isTranslator = (id: string) => TRANSLATORS.some((x) => x.id === id);
/** Папка скачанного переводчика. */
export function translatorFile(id: string | null): string | null {
  const m = TRANSLATORS.find((x) => x.id === id);
  if (!m) return null;
  const dir = path.join(translatorDir(), m.id);
  return bergamotReady() && ['model', 'lex', 'vocab'].every((x) => fs.existsSync(path.join(dir, x + '.bin'))) ? dir : null;
}
export const translators = (): VoiceModel[] =>
  TRANSLATORS.map(({ id, name, author, family, link, desc, langs, sizeMb }) => {
    const v = { id, name, author, family, link, desc, langs, sizeMb };
    const file = translatorFile(id);
    return file ? { ...v, path: file, diskMb: diskMb(id) } : v;
  });

/** Список моделей перевода Firefox: адреса файлов в нём меняются с каждым обновлением. */
const FIREFOX = 'https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models-v2/records';
const FIREFOX_FILES = 'https://firefox-settings-attachments.cdn.mozilla.net/';
type FirefoxFile = { version: string; fileType: string; architecture: string; sourceLanguage: string; targetLanguage: string; decompressedHash: string; attachment: { location: string } };
const BERGAMOT = 'https://registry.npmjs.org/@browsermt/bergamot-translator/-/bergamot-translator-0.4.9.tgz';
const BERGAMOT_SHA512 = 'bNuuCwM/JnsIYQCKXcYKFT4Qc5vLMoB8Nbvz8ReIgs7xzebK8Sa+R8iEK8mLvNBe/WaZ6zrPaUQilLsRT/ea8Q==';

/** Скачать небольшой файл в память. */
async function fetchSmall(url: string, signal: AbortSignal, onBytes: (n: number) => void): Promise<Buffer> {
  const r = await fetch(url, { headers: { 'user-agent': 'Synapane' }, signal });
  if (!r.ok || !r.body) throw new Error(`сервер ответил ${r.status}`);
  const parts: Uint8Array[] = [];
  for await (const x of r.body as unknown as AsyncIterable<Uint8Array>) {
    parts.push(x);
    onBytes(x.length);
  }
  return Buffer.concat(parts);
}

export async function startTranslatorDownload(id: string) {
  const m = TRANSLATORS.find((x) => x.id === id);
  if (!m) throw new Error('нет такой модели');
  await checkSpace(dataDir, m.sizeMb * 2);
  run(id, m.sizeMb, [], async (job, signal) => {
    const onBytes = (n: number) => (job.doneMb = Math.min(m.sizeMb, job.doneMb + n / MB));
    job.doneMb = 0;
    if (!bergamotReady()) {
      const tgz = await fetchSmall(BERGAMOT, signal, onBytes);
      if (createHash('sha512').update(tgz).digest('base64') !== BERGAMOT_SHA512) throw new Error('файл движка повреждён');
      const tmp = path.join(dataDir, 'downloads', 'bergamot');
      await fsp.rm(tmp, { recursive: true, force: true });
      await fsp.mkdir(tmp, { recursive: true });
      await fsp.writeFile(path.join(tmp, 'engine.tgz'), tgz);
      await unzip(path.join(tmp, 'engine.tgz'), tmp);
      await fsp.mkdir(bergamotDir(), { recursive: true });
      for (const x of ['js', 'wasm']) await fsp.copyFile(path.join(tmp, 'package', 'worker', 'bergamot-translator-worker.' + x), path.join(bergamotDir(), 'bergamot-translator-worker.' + x));
      await fsp.rm(tmp, { recursive: true, force: true });
    }
    const list = (JSON.parse((await fetchSmall(FIREFOX, signal, () => {})).toString('utf8')) as { data: FirefoxFile[] }).data
      .filter((x) => x.sourceLanguage === 'ru' && x.targetLanguage === 'en' && x.architecture === m.firefox)
      .sort((a, b) => parseFloat(b.version) - parseFloat(a.version));
    const dir = path.join(translatorDir(), m.id);
    await fsp.mkdir(dir, { recursive: true });
    for (const type of ['vocab', 'lex', 'model']) {
      // Все три файла — одной версии
      const f = list.find((x) => x.fileType === type && x.version === list[0].version);
      if (!f) throw new Error('у Mozilla больше нет этой модели');
      const data = zstdDecompressSync(await fetchSmall(FIREFOX_FILES + f.attachment.location, signal, onBytes));
      if (createHash('sha256').update(data).digest('hex') !== f.decompressedHash) throw new Error('файл модели повреждён');
      await fsp.writeFile(path.join(dir, type + '.bin'), data);
    }
    return dir;
  });
}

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
  const found = findBuild(id);
  if (!found || !buildReady(found.entry, found.build)) return null;
  // «Глаза» и дополнение ещё докачиваются
  if (jobs.get(id)?.state === 'running' || !found.entry.files.every((f) => !isExtra(f.path) || fs.existsSync(inFolder(found.entry, f.path)))) return null;
  return inFolder(found.entry, found.build.own[0].path);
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
/** Другие сборки той же модели: вместо первого файла — этот. */
const IMAGE_BUILDS: Record<string, { quant: string; more: { quant: string; repo: string; path: string; mb: number }[] }> = {
  'z-image-turbo': {
    quant: 'Q4_K',
    more: [
      { quant: 'Q6_K', repo: 'leejet/Z-Image-Turbo-GGUF', path: 'z_image_turbo-Q6_K.gguf', mb: 5019 },
      { quant: 'Q8_0', repo: 'leejet/Z-Image-Turbo-GGUF', path: 'z_image_turbo-Q8_0.gguf', mb: 6273 },
    ],
  },
  'flux2-klein-4b': {
    quant: 'Q4_K_M',
    more: [
      { quant: 'Q6_K', repo: 'unsloth/FLUX.2-klein-4B-GGUF', path: 'flux-2-klein-4b-Q6_K.gguf', mb: 3251 },
      { quant: 'Q8_0', repo: 'unsloth/FLUX.2-klein-4B-GGUF', path: 'flux-2-klein-4b-Q8_0.gguf', mb: 4101 },
    ],
  },
  'flux3-klein': {
    quant: 'Q4_K_XL',
    more: [
      { quant: 'Q6_K', repo: 'unsloth/flux-3-image-klein-GGUF', path: 'flux-3-image-klein-Q6_K.gguf', mb: 4578 },
      { quant: 'Q8_0', repo: 'unsloth/flux-3-image-klein-GGUF', path: 'flux-3-image-klein-Q8_0.gguf', mb: 5811 },
    ],
  },
};
const IMAGE: ImageEntry[] = (
  [
  {
    id: 'z-image-turbo',
    name: 'Z-Image Turbo',
    author: 'Tongyi-MAI',
    family: 'tongyi',
    link: 'https://huggingface.co/Tongyi-MAI/Z-Image-Turbo',
    desc: 'Быстрая, фотореалистичная',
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
      { repo: 'Comfy-Org/Flux-2-Klein-4B', path: 'split_files/vae/flux2-vae.safetensors', dir: 'vae', mb: 321 },
    ],
  },
  {
    id: 'flux3-klein',
    name: 'FLUX 3 Image Klein',
    author: 'Black Forest Labs',
    family: 'bfl',
    link: 'https://huggingface.co/black-forest-labs/flux-3-image-klein',
    desc: 'Рисует и правит изображения по образцам',
    sizeMb: 0,
    edit: true,
    lettering: true,
    recipe: 'flux3-klein',
    files: [
      { repo: 'unsloth/flux-3-image-klein-GGUF', path: 'flux-3-image-klein-UD-Q4_K_XL.gguf', dir: 'diffusion_models', mb: 3748 },
      { repo: 'Qwen/Qwen3-VL-4B-Instruct-GGUF', path: 'Qwen3VL-4B-Instruct-Q4_K_M.gguf', dir: 'text_encoders', mb: 2382 },
      { repo: 'Comfy-Org/Flux-2-Klein-4B', path: 'split_files/vae/flux2-vae.safetensors', dir: 'vae', mb: 321 },
    ],
  },
  {
    id: 'qwen-image-2.1-turbo',
    name: 'Qwen-Image 2.1 Turbo',
    author: 'Qwen',
    family: 'qwen',
    link: 'https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo',
    desc: 'Больше всего возможностей, самая тяжёлая',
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
)
  .flatMap((m): ImageEntry[] => {
    const b = IMAGE_BUILDS[m.id];
    if (!b) return [m];
    const all = [
      { ...m, base: m.id, quant: b.quant },
      ...b.more.map(({ quant, ...f }) => ({ ...m, id: `${m.id}@${quant}`, base: m.id, quant, files: [{ ...f, dir: m.files[0].dir }, ...m.files.slice(1)] })),
    ];
    return all.sort((x, y) => x.files[0].mb - y.files[0].mb);
  })
  .map((m) => ({ ...m, sizeMb: m.files.reduce((s, f) => s + f.mb, 0) }));

/** Путь файла модели внутри папки моделей (так его и называет sd-server). */
const imageRel = (f: ImageFile) => `${f.dir}/${path.basename(f.path)}`;
const imageFile = (f: ImageFile) => path.join(imageModelsDir(), f.dir, path.basename(f.path));
const imageReady = (m: { files: ImageFile[] }) => m.files.every((f) => f.forEdit || fs.existsSync(imageFile(f)));
/** Запас видеопамяти на сам рисунок (промежуточные данные) и на Windows, МБ. */
export const VRAM_SPARE = 2500;

export const imageModels = (): ImageModel[] =>
  IMAGE.map(({ recipe: _r, files, ...m }) => {
    const gpu = gpuSummary();
    const fits = gpu ? { fits: !gpu.integrated && gpu.totalMb >= files.reduce((s, f) => s + (f.forEdit ? 0 : f.mb), 0) + VRAM_SPARE } : {};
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
  const translator = TRANSLATORS.find((x) => x.id === id);
  if (translator) return [path.join(translatorDir(), translator.id)];
  const image = IMAGE.find((x) => x.id === id);
  if (image) {
    const others = IMAGE.filter((x) => x.id !== id && (imageReady(x) || jobs.has(x.id)));
    const needed = new Set(others.flatMap((x) => x.files.map(imageFile)));
    return image.files.map(imageFile).filter((f) => !needed.has(f));
  }
  const chat = findBuild(id);
  if (!chat) return [];
  const { entry, build } = chat;
  // «Глаза» и дополнение нужны и другим сборкам этой модели
  const others = buildsOf(entry).some((b) => b.id !== id && (buildReady(entry, b) || jobs.has(b.id)));
  return [...build.own, ...(others ? [] : entry.files.filter((f) => isExtra(f.path)))].map((f) => inFolder(entry, f.path));
}
/** Этот файл — часть модели с таким номером. */
export const ownsFile = (id: string, file: string) => modelFiles(id).some((f) => path.resolve(f).toLowerCase() === path.resolve(file).toLowerCase());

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
  const chat = findBuild(id);
  if (chat) await fsp.rmdir(path.join(modelsDir(), chat.entry.id)).catch(() => {});
}
