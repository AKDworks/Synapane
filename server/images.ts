/*
 * Рисование картинок: движок sd-server (stable-diffusion.cpp) рядом с моделью чата.
 * Бережём компьютер: картинки рисуются строго по одной; движок запускается на одну картинку и сразу
 * выключается, отдавая всю память; модель чата загружается обратно только после этого (imagesIdle).
 * Перед рисованием проверяем, хватит ли памяти, — иначе Windows начнёт подкачку и всё зависнет.
 * Готовые картинки — в data/images/gallery: <id>.png и общий список gallery.json.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_EDIT_IMAGES, type ImageEdit, type GalleryImage, type ImageJob, type ImageShape } from '../src/api/types.ts';
import { VRAM_SPARE, imageEngineExe, imageModel, imageModelsDir, imagesDir } from './download.ts';
import { gpuMemory, gpuSummary } from './gpu.ts';

const PORT = 39282;
const URL = `http://127.0.0.1:${PORT}`;
/** Размеры кратны 32 — так их понимают все три модели. */
const SIZES: Record<ImageShape, [number, number]> = { square: [1024, 1024], portrait: [832, 1216], landscape: [1216, 832] };
/** При правке движок держит в видеокарте ещё и исходные картинки, МБ на каждую. */
const EDIT_SPARE = 1500;
/** Сколько оперативной памяти оставить Windows и программам, МБ. */
const RAM_SPARE = 3000;

let child: ChildProcess | null = null;
/** Последние строки журнала движка: если он упадёт, покажем причину. */
let tail: string[] = [];
let logFile = '';

const galleryDir = () => path.join(imagesDir(), 'gallery');
const indexFile = () => path.join(galleryDir(), 'gallery.json');

export function initImages(logs: string) {
  logFile = path.join(logs, 'images.log');
}

async function alive(): Promise<boolean> {
  try {
    // Любой ответ значит, что движок слушает порт (без модели он отвечает 503)
    await fetch(URL + '/sdcpp/v1/capabilities', { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}

/**
 * Запустить движок на одну картинку. offload — модель не влезает в видеокарту целиком: подавать её
 * в видеокарту по частям. В оперативной памяти держим не больше maxRamGb, остальное движок читает
 * с диска по мере надобности (mmap): так рисование не вытесняет открытые программы и не уходит в файл подкачки.
 */
async function startEngine(offload: boolean, maxRamGb = 0) {
  await stopEngine();
  const exe = imageEngineExe();
  if (!exe) throw new Error('Движок для картинок ещё не скачан.');
  const work = path.join(imagesDir(), 'work');
  fs.mkdirSync(work, { recursive: true });
  const args = [
    '--model-dir', imageModelsDir(),
    '--listen-port', String(PORT),
    ...(offload ? ['--offload-to-cpu', '--mmap', ...(maxRamGb > 0 ? ['--max-ram', String(maxRamGb)] : [])] : []),
    '--output-dir', path.join(work, 'output'),
    '--dgl-dir', path.join(work, 'dgl'),
  ];
  tail = [];
  const log = logFile ? fs.createWriteStream(logFile, { flags: 'a' }) : null;
  log?.write(`\n--- ${new Date().toISOString()} ${exe} ${args.join(' ')}\n`);
  const proc = spawn(exe, args, { cwd: path.dirname(exe), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child = proc;
  // Пониженный приоритет: Windows, звук и мышь не подвисают, пока движок рисует
  try {
    if (proc.pid) os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // не вышло — рисуем с обычным
  }
  const onData = (b: Buffer) => {
    log?.write(b);
    tail.push(...b.toString('utf8').split(/\r?\n/).filter(Boolean));
    if (tail.length > 30) tail = tail.slice(-30);
  };
  proc.stdout?.on('data', onData);
  proc.stderr?.on('data', onData);
  proc.on('exit', () => {
    if (child === proc) child = null;
    log?.end();
  });
  for (let i = 0; i < 120; i++) {
    if (child !== proc) throw new Error('Движок для картинок не запустился: ' + (tail.slice(-3).join(' ') || 'нет подробностей'));
    if (await alive()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Движок для картинок не ответил за минуту.');
}

/** Выключить движок и дождаться, пока процесс правда завершится и отдаст память. */
async function stopEngine() {
  const proc = child;
  if (!proc) return;
  const gone = new Promise<void>((r) => (proc.exitCode !== null ? r() : proc.once('exit', () => r())));
  proc.kill();
  await Promise.race([gone, new Promise((r) => setTimeout(r, 10_000))]);
  child = null;
  // Видеокарта и память освобождаются не мгновенно — даём Windows пару секунд, прежде чем грузить модель чата
  await new Promise((r) => setTimeout(r, 2000));
}

export function stopImages() {
  child?.kill();
  child = null;
}

/** Картинки рисуются по одной: следующая ждёт, пока предыдущая закончит и движок выключится. */
let queue: Promise<unknown> = Promise.resolve();
let running = 0;
export const isDrawing = () => running > 0;
/** Дождаться, пока рисование закончится и движок отдаст память (перед загрузкой модели чата). */
export function imagesIdle(): Promise<void> {
  return running ? queue.then(() => {}, () => {}) : Promise.resolve();
}

/**
 * Хватит ли памяти. Модель целиком в видеокарте — нужна только видеопамять; не влезает — части идут
 * в видеокарту по очереди, и в оперативной памяти разом нужна лишь самая большая из них. Не хватает
 * и на неё — не начинаем: лучше честная ошибка, чем зависший компьютер.
 */
async function plan(sizeMb: number, largestMb: number, spare: number): Promise<{ offload: boolean; maxRamGb: number }> {
  const gpu = await gpuMemory();
  const freeRam = os.freemem() / 1048576;
  const gb = (mb: number) => (mb / 1024).toFixed(1).replace('.', ',');
  // Встроенная видеокарта живёт в оперативной памяти: модель целиком туда же — двойной расход
  const offload = !gpu || !!gpuSummary()?.integrated || gpu.total - gpu.used < sizeMb + spare;
  // При подаче по частям вся модель лежит в оперативной памяти; без неё — только на время чтения файлов
  const needRam = (offload ? largestMb : 1500) + RAM_SPARE;
  if (freeRam < needRam)
    throw new Error(
      `Не хватает оперативной памяти: свободно ${gb(freeRam)} ГБ, а для рисования нужно около ${gb(needRam)} ГБ. ` +
        'Закройте лишние программы (браузер, игры) или выберите модель полегче.',
    );
  // Сколько движку можно держать в оперативной памяти: всё свободное, кроме запаса для Windows и программ
  const maxRamGb = offload ? Math.max(1, Math.floor((freeRam - RAM_SPARE) / 1024)) : 0;
  return { offload, maxRamGb };
}

// ---------- Галерея ----------

function readGallery(): GalleryImage[] {
  try {
    return JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
  } catch {
    return [];
  }
}
let saving = Promise.resolve();
/** Записи в список идут по очереди, чтобы две картинки подряд не затёрли друг друга. */
function changeGallery(fn: (list: GalleryImage[]) => GalleryImage[]) {
  saving = saving.then(async () => {
    await fsp.mkdir(galleryDir(), { recursive: true });
    await fsp.writeFile(indexFile(), JSON.stringify(fn(readGallery()), null, 1));
  });
  return saving;
}

export const listImages = () => readGallery().sort((a, b) => b.createdAt - a.createdAt);
/** Файл картинки по id (только наши: буквы, цифры, дефис). */
export function imageFilePath(id: string): string | null {
  if (!/^[\w-]+$/.test(id)) return null;
  const f = path.join(galleryDir(), id + '.png');
  return fs.existsSync(f) ? f : null;
}
export async function deleteImage(id: string) {
  const f = imageFilePath(id);
  if (f) await fsp.rm(f, { force: true });
  await changeGallery((list) => list.filter((x) => x.id !== id));
}

// ---------- Рисование ----------

const jobs = new Map<string, ImageJob & { engineJob?: string; cancel?: boolean; started: number }>();
export const imageJob = (id: string): ImageJob | null => {
  const j = jobs.get(id);
  if (!j) return null;
  const { engineJob: _e, cancel: _c, started: _s, ...out } = j;
  return out;
};

/** Правка из окна: от одной до трёх картинок PNG, JPEG или WebP, стороны результата кратны 32 и не слишком большие. */
function checkEdit(e: ImageEdit): ImageEdit {
  const side = (n: unknown) => Number.isInteger(n) && (n as number) % 32 === 0 && (n as number) >= 256 && (n as number) <= 2048;
  if (!side(e.width) || !side(e.height) || e.width * e.height > 1.3e6) throw new Error('Неподходящий размер картинки.');
  if (!Array.isArray(e.images) || !e.images.length || e.images.length > MAX_EDIT_IMAGES) throw new Error(`Для правки можно приложить не больше ${MAX_EDIT_IMAGES} картинок.`);
  if (!e.images.every((x) => typeof x === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(x))) throw new Error('Не получилось прочитать картинку.');
  return { images: e.images, width: e.width, height: e.height };
}

/**
 * Начать рисовать; с edit — изменить готовую картинку по описанию. freeMemory(vramMb, ramMb) — освободить видеокарту и оперативную память (выгрузить модель чата, если вместе не влезают).
 * Возвращает id задания сразу; ход — imageJob(id).
 */
export function startImage(modelId: string, prompt: string, shape: ImageShape, label: string, freeMemory: (vramMb: number, ramMb: number) => Promise<void>, wanted?: ImageEdit): string {
  const edit = wanted && checkEdit(wanted);
  const model = imageModel(modelId, !!edit);
  if (!model) throw new Error(edit ? 'Эта модель не умеет менять готовые картинки.' : 'Модель для картинок не скачана. Скачайте её на странице «Модели».');
  if (!prompt.trim()) throw new Error('Пустой промпт.');
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const job: ImageJob & { engineJob?: string; cancel?: boolean; started: number } = { id, state: 'running', stage: 'unloading', started: Date.now() };
  jobs.set(id, job);
  // Старые задания не копим
  for (const [k, j] of jobs) if (j.state !== 'running' && Date.now() - j.started > 30 * 60_000) jobs.delete(k);
  const [width, height] = edit ? [edit.width, edit.height] : (SIZES[shape] ?? SIZES.square);
  running++;
  queue = queue
    .then(() => run(job, model, prompt.trim(), label.trim(), width, height, freeMemory, edit?.images))
    .catch((e) => {
      if (job.state !== 'running') return;
      Object.assign(job, job.cancel ? { state: 'cancelled' } : { state: 'error', error: (e as Error).message });
    })
    // Движок выключаем после каждой картинки: вся память возвращается модели чата и Windows
    .finally(async () => {
      await stopEngine();
      running--;
    });
  return id;
}

async function run(
  job: ImageJob & { engineJob?: string; cancel?: boolean; started: number },
  model: NonNullable<ReturnType<typeof imageModel>>,
  prompt: string,
  label: string,
  width: number,
  height: number,
  freeMemory: (vramMb: number, ramMb: number) => Promise<void>,
  sources: string[] = [],
) {
  const spare = VRAM_SPARE + EDIT_SPARE * sources.length;
  // Оперативной памяти нужно хотя бы на самую большую часть модели (если вся модель не влезет в видеокарту)
  await freeMemory(model.sizeMb + spare, model.largestMb + RAM_SPARE);
  if (job.cancel) throw new Error('отменено');
  // Видеопамять после выгрузки модели освобождается не мгновенно
  await new Promise((r) => setTimeout(r, 1000));
  const { offload, maxRamGb } = await plan(model.sizeMb, model.largestMb, spare);
  job.stage = 'starting';
  await startEngine(offload, maxRamGb);
  if (job.cancel) throw new Error('отменено');
  job.stage = 'loading';
  const res = await fetch(URL + '/sdcpp/v1/img_gen', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, width, height, seed: -1, output_format: 'png', ...(sources.length ? { ref_images: sources } : {}), model: { recipe: model.recipe, models: model.models } }),
  });
  const sub = (await res.json().catch(() => ({}))) as { id?: string; error?: string | { message?: string } };
  if (!res.ok || !sub.id) throw new Error('Движок не принял задание: ' + (typeof sub.error === 'string' ? sub.error : (sub.error?.message ?? res.status)));
  job.engineJob = sub.id;
  type EngineJob = {
    status: string;
    progress?: { stage?: string; completed?: number | null; total?: number | null; unit?: string | null };
    result?: { images?: { b64_json: string }[] };
    error?: { message?: string };
  };
  for (;;) {
    await new Promise((r) => setTimeout(r, 400));
    const r = await fetch(`${URL}/sdcpp/v1/jobs/${sub.id}`);
    const e = (await r.json()) as EngineJob;
    const p = e.progress;
    if (p?.stage === 'sampling' && p.unit === 'steps') Object.assign(job, { stage: 'drawing', step: p.completed ?? 0, steps: p.total ?? undefined });
    else if (p?.stage === 'vae_decode' || p?.stage === 'encoding') job.stage = 'saving';
    if (e.status === 'completed') {
      const b64 = e.result?.images?.[0]?.b64_json;
      if (!b64) throw new Error('движок вернул пустой результат');
      const img: GalleryImage = { id: job.id, prompt, ...(label ? { label } : {}), model: model.name, width, height, createdAt: Date.now(), durationMs: Date.now() - job.started };
      await fsp.mkdir(galleryDir(), { recursive: true });
      await fsp.writeFile(path.join(galleryDir(), job.id + '.png'), Buffer.from(b64, 'base64'));
      await changeGallery((list) => [...list, img]);
      Object.assign(job, { state: 'done', image: img });
      return;
    }
    if (e.status === 'cancelled') {
      job.state = 'cancelled';
      return;
    }
    if (e.status === 'failed') throw new Error(e.error?.message || 'не удалось нарисовать');
  }
}

export async function cancelImage(id: string) {
  const j = jobs.get(id);
  if (!j || j.state !== 'running') return;
  j.cancel = true;
  if (j.engineJob) await fetch(`${URL}/sdcpp/v1/jobs/${j.engineJob}/cancel`, { method: 'POST' }).catch(() => {});
}
