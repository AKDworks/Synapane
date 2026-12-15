/*
 * Запуск и остановка llama-server (движок, который крутит модель).
 * Если модель уже запущена кем-то другим (например, старым .bat) — просто пользуемся ею и не выключаем.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ModelStatus } from '../src/api/types.ts';

export interface LlamaConfig {
  /** Путь к llama-server.exe */
  server: string;
  /** Файл модели .gguf */
  model: string;
  /** Файл для картинок (mmproj), необязательно */
  mmproj?: string;
  /** Дообучение LoRA, необязательно */
  lora?: { path: string; scale: number };
  /** Сколько токенов модель держит в памяти (-c) */
  contextSize: number;
  /** Порт llama-server */
  port: number;
  /** Остальные параметры запуска как есть */
  args: string[];
}

/**
 * Видеокарта почти заполнена? (Только NVIDIA: спрашиваем nvidia-smi; нет его — считаем, что всё в порядке.)
 * Windows, когда видеопамяти не хватает, не выдаёт ошибку, а подкачивает её из обычной памяти —
 * и весь компьютер начинает тормозить. Поэтому после запуска с увеличенной памятью проверяем запас.
 */
export function gpuNearlyFull(): boolean {
  const m = gpuMemory();
  return !!m && m.used > m.total * 0.95;
}

/** Сколько видеопамяти занято и сколько всего, МБ (первая видеокарта NVIDIA). Нет nvidia-smi — null. */
export function gpuMemory(): { used: number; total: number } | null {
  try {
    const out = execFileSync('nvidia-smi', ['--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    const [used, total] = out.trim().split(/\r?\n/)[0].split(',').map((x) => Number(x.trim()));
    return used >= 0 && total > 0 ? { used, total } : null;
  } catch {
    return null;
  }
}

/** «Qwen4-35B-A3B-Heretic-IQ3_M.gguf» → «Qwen4 35B A3B Heretic» */
export function prettyModelName(file: string): string {
  return path
    .basename(file)
    .replace(/\.gguf$/i, '')
    // Модель из нескольких частей: «…-00001-of-00002»
    .replace(/-\d{5}-of-\d{5}$/i, '')
    // Хвост сжатия, в том числе у Unsloth: «-UD-Q4_K_XL»
    .replace(/[-_.](UD[-_])?(I?Q\d[\w]*|F16|BF16|F32)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
}

export class Llama {
  status: ModelStatus = { state: 'loading', message: 'Запускаю модель…' };
  private child: ChildProcess | null = null;
  private tail: string[] = [];
  private startedAt = 0;
  private stopping = false;
  /** Модель запустили мы (а не старый .bat) — значит, можем и перезапустить. */
  private spawned = false;
  /** Во сколько раз память модели больше, чем в config.json (настройка «Память модели»). */
  scale = 1;
  /** Сообщение для пользователя после перезапуска; показывается один раз. */
  notice?: string;
  /** Видеопамять до запуска модели и сколько модель заняла (МБ): разница «до» и «после». */
  private gpuBefore?: number;
  modelMb?: number;
  private waking: Promise<void> | null = null;

  private cfg: LlamaConfig;
  private modelName: string;
  private logFile: string;
  private stateFile: string;

  constructor(cfg: LlamaConfig, modelName: string, logFile: string, stateFile: string) {
    this.cfg = cfg;
    this.modelName = modelName;
    this.logFile = logFile;
    this.stateFile = stateFile;
  }

  get url() {
    return `http://127.0.0.1:${this.cfg.port}`;
  }

  private async health(): Promise<number> {
    try {
      const r = await fetch(this.url + '/health', { signal: AbortSignal.timeout(1500) });
      return r.status;
    } catch {
      return 0;
    }
  }

  /** Сколько грузилась модель в прошлый раз — для полоски загрузки. */
  private lastLoadMs(): number {
    try {
      return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')).lastLoadMs || 60_000;
    } catch {
      return 60_000;
    }
  }

  async start() {
    this.startedAt = Date.now();
    if ((await this.health()) === 200) {
      // Модель уже работает — запускать вторую нельзя, видеокарта не потянет
      await this.markReady(false);
      return;
    }
    if (!fs.existsSync(this.cfg.server)) return this.fail(`Не найден llama-server: ${this.cfg.server}`);
    if (!fs.existsSync(this.cfg.model)) return this.fail(`Не найден файл модели: ${this.cfg.model}`);

    const cwd = path.dirname(this.cfg.server);
    const ctx = this.cfg.contextSize * this.scale;
    const args = ['-m', this.cfg.model];
    if (this.cfg.mmproj) args.push('--mmproj', this.cfg.mmproj);
    if (this.cfg.lora) {
      // Путь к LoRA пишем относительно папки llama-server: двоеточие в «D:» ломает разбор «путь:сила»
      const rel = path.relative(cwd, this.cfg.lora.path);
      args.push('--lora-scaled', `${path.isAbsolute(rel) ? this.cfg.lora.path : rel}:${this.cfg.lora.scale}`);
    }
    args.push('-c', String(ctx), '--host', '127.0.0.1', '--port', String(this.cfg.port), ...this.cfg.args);
    // Память больше обычной — сжимаем её вдвое (8 бит вместо 16): почти без потери качества.
    // Для сжатой памяти нужен flash attention.
    if (this.scale > 1 && !this.cfg.args.some((a) => a.startsWith('--cache-type'))) {
      if (!this.cfg.args.some((a) => a === '-fa' || a === '--flash-attn')) args.push('-fa', 'on');
      args.push('--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0');
    }

    this.gpuBefore = gpuMemory()?.used;
    this.modelMb = undefined;
    const log = fs.createWriteStream(this.logFile);
    log.write(`> ${this.cfg.server} ${args.join(' ')}\n\n`);
    this.spawned = true;
    this.child = spawn(this.cfg.server, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const onData = (b: Buffer) => {
      log.write(b);
      this.tail.push(...b.toString('utf8').split(/\r?\n/).filter(Boolean));
      this.tail = this.tail.slice(-20);
    };
    this.child.stdout!.on('data', onData);
    this.child.stderr!.on('data', onData);
    this.child.on('exit', (code) => {
      log.end();
      this.child = null;
      if (this.stopping) return;
      this.fail(`Модель неожиданно остановилась (код ${code}).`, this.tail.slice(-12).join('\n'));
    });
    this.child.on('error', (e) => this.fail(`Не удалось запустить llama-server: ${e.message}`));

    const expected = this.lastLoadMs();
    while (this.child && this.status.state === 'loading') {
      const h = await this.health();
      if (h === 200) {
        await this.markReady(true);
        return;
      }
      const elapsed = Date.now() - this.startedAt;
      this.status = {
        state: 'loading',
        progress: Math.min(0.95, elapsed / expected),
        message: h === 0 ? 'Запускаю llama-server…' : 'Загружаю модель в видеокарту…',
      };
      await new Promise((r) => setTimeout(r, 700));
    }
  }

  private async markReady(spawned: boolean) {
    let contextSize = this.cfg.contextSize;
    let name = this.modelName;
    try {
      const props = await (await fetch(this.url + '/props')).json();
      contextSize = props?.default_generation_settings?.n_ctx ?? contextSize;
      if (!name && props?.model_path) name = prettyModelName(props.model_path);
    } catch {
      // Старые версии llama-server без /props — берём из настроек
    }
    this.status = {
      state: 'ready',
      model: name || prettyModelName(this.cfg.model),
      contextSize,
      baseContextSize: this.cfg.contextSize,
      ...(this.notice ? { notice: this.notice } : {}),
    };
    if (spawned && this.gpuBefore !== undefined) {
      const after = gpuMemory()?.used;
      if (after !== undefined && after > this.gpuBefore) this.modelMb = after - this.gpuBefore;
    }
    if (spawned) {
      await fsp.writeFile(this.stateFile, JSON.stringify({ lastLoadMs: Date.now() - this.startedAt })).catch(() => {});
    }
  }

  private fail(message: string, details?: string) {
    this.status = { state: 'error', message, ...(details ? { details } : {}) };
  }

  /** Сообщение показали — больше не повторяем. */
  clearNotice() {
    this.notice = undefined;
    if (this.status.state === 'ready') delete this.status.notice;
  }

  /**
   * Перезапустить модель с другим размером памяти. Модель, запущенную не нами, не трогаем.
   * Ждёт, пока модель снова загрузится (или не сможет).
   */
  async restart(scale: number, notice?: string) {
    if (!this.spawned) {
      this.notice = 'Модель запущена не через Synapane — новый размер памяти включится при следующем запуске ярлыком.';
      this.scale = scale;
      if (this.status.state === 'ready') this.status = { ...this.status, notice: this.notice };
      return;
    }
    const asleep = this.status.state === 'ready' && this.status.asleep;
    this.status = { state: 'loading', progress: 0, message: 'Перезапускаю модель…' };
    // Ждём, пока старый процесс уйдёт и освободит порт и видеопамять
    if (!asleep) await this.kill();
    this.scale = scale;
    this.notice = notice;
    this.status = { state: 'loading', progress: 0, message: 'Перезапускаю модель…' };
    await this.start();
  }

  /**
   * Новые пути и параметры после первоначальной настройки: останавливаем модель (если запускали мы) и
   * запускаем заново с новыми. Не ждёт конца загрузки — окно следит через /api/status.
   */
  async reconfigure(cfg: LlamaConfig, modelName: string, scale: number) {
    if (this.child) await this.kill();
    this.cfg = cfg;
    this.modelName = modelName;
    this.scale = scale;
    this.status = { state: 'loading', progress: 0, message: 'Запускаю модель…' };
    this.start().catch((e) => this.fail(String(e)));
  }

  /** Остановить процесс модели и дождаться, пока он освободит порт и видеопамять. */
  private async kill() {
    this.stopping = true;
    this.child?.kill();
    for (let i = 0; i < 40 && (this.child || (await this.health()) !== 0); i++) await new Promise((r) => setTimeout(r, 500));
    this.stopping = false;
    this.child = null;
    this.tail = [];
    this.modelMb = undefined;
  }

  /**
   * «Освободить видеокарту»: выгрузить модель, окно продолжает работать.
   * Модель, запущенную не нами (старый .bat), не трогаем — возвращаем причину.
   */
  async unload(): Promise<string | null> {
    if (this.status.state !== 'ready') return 'Модель сейчас не загружена до конца — попробуйте позже.';
    if (this.status.asleep) return null;
    if (!this.spawned) return 'Модель запущена не через Synapane — выгрузить её отсюда нельзя.';
    const ready = this.status;
    await this.kill();
    this.status = { ...ready, asleep: true };
    return null;
  }

  /** Загрузить выгруженную модель снова. Повторные вызовы ждут ту же загрузку. */
  wake(): Promise<void> {
    if (this.status.state !== 'ready' || !this.status.asleep) return this.waking ?? Promise.resolve();
    this.status = { state: 'loading', progress: 0, message: 'Загружаю модель в видеокарту…' };
    this.waking = this.start().finally(() => (this.waking = null));
    return this.waking;
  }

  /** Выключить модель, если её запускали мы. */
  stop() {
    this.stopping = true;
    this.child?.kill();
    this.child = null;
  }
}
