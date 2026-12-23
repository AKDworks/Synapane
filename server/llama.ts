/*
 * Запуск и остановка llama-server (движок, который крутит модель).
 * Если модель уже запущена кем-то другим (например, старым .bat) — просто пользуемся ею и не выключаем.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ModelStatus } from '../src/api/types.ts';
import { ggufCaps, ggufContextLength } from './gguf.ts';
import { engineSuits, gpuMemory, gpuSummary, windowsCounters } from './gpu.ts';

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

/** Модель заняла в видеокарте меньше — значит, она там не работает, МБ. */
const ON_GPU_MIN = 300;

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
  /** Этап загрузки по журналу llama-server: 0 запуск, 1 чтение с диска, 2 память, 3 зрение, 4 почти готово. */
  private phase = 0;
  /** Размер памяти пришлось уменьшить до предела модели — сохранить его в настройках. */
  onScaleLimited?: (scale: number) => void;
  /** Сообщение для пользователя после перезапуска; показывается один раз. */
  notice?: string;
  /** Видеопамять до запуска модели и сколько модель заняла (МБ): разница «до» и «после». */
  private gpuBefore?: number;
  modelMb?: number;
  /** Видеокарта есть, но модель целиком работает на процессоре (движок не подошёл, старый драйвер…). */
  onCpu = false;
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

  /** Порт этого запуска: обычно из настроек, но если его занял чужой сервер — ближайший свободный. */
  private port = 0;
  get url() {
    return `http://127.0.0.1:${this.port || this.cfg.port}`;
  }

  /**
   * Готова ли модель: 200 — да, 503 — грузится, 0 — на порту никого, -1 — отвечает не llama-server
   * (например, сайт, который агент запустил на том же порту). Каждый раз новое соединение: иначе
   * старое соединение с чужим сервером переиспользуется и модель «грузится» вечно.
   */
  private health(port = this.port || this.cfg.port): Promise<number> {
    return new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/health', agent: false, timeout: 1500 }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (body += c.slice(0, 2000)));
        res.on('end', () => {
          if (res.statusCode === 200 && /"status"\s*:\s*"ok"/.test(body)) resolve(200);
          else if (res.statusCode === 503 && /loading|error/i.test(body)) resolve(503);
          else resolve(-1);
        });
      });
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(0));
    });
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
    this.port = this.cfg.port;
    const first = await this.health();
    if (first === 200) {
      // Модель уже работает — запускать вторую нельзя, видеокарта не потянет
      await this.markReady(false);
      return;
    }
    if (first === -1) {
      // Порт занят чужим сервером (часто — сайтом, который запустил агент): берём ближайший свободный
      for (let p = this.cfg.port + 1; p <= this.cfg.port + 30; p++) {
        if ((await this.health(p)) === 0) {
          this.port = p;
          break;
        }
      }
    }
    if (!fs.existsSync(this.cfg.server)) return this.fail(`Не найден llama-server: ${this.cfg.server}`);
    if (!fs.existsSync(this.cfg.model)) return this.fail(`Не найден файл модели: ${this.cfg.model}`);

    // Больше предела модели (из её файла) память не ставим: дальше модель путается
    const max = ggufContextLength(this.cfg.model);
    if (max && this.scale > 1 && this.cfg.contextSize * this.scale > max) {
      while (this.scale > 1 && this.cfg.contextSize * this.scale > max) this.scale /= 2;
      this.onScaleLimited?.(this.scale);
    }
    const cwd = path.dirname(this.cfg.server);
    const ctx = this.cfg.contextSize * this.scale;
    const args = ['-m', this.cfg.model];
    if (this.cfg.mmproj) args.push('--mmproj', this.cfg.mmproj);
    if (this.cfg.lora) {
      // Путь к LoRA пишем относительно папки llama-server: двоеточие в «D:» ломает разбор «путь:сила»
      const rel = path.relative(cwd, this.cfg.lora.path);
      args.push('--lora-scaled', `${path.isAbsolute(rel) ? this.cfg.lora.path : rel}:${this.cfg.lora.scale}`);
    }
    args.push('-c', String(ctx), '--host', '127.0.0.1', '--port', String(this.port), ...this.cfg.args);
    // Память больше обычной — сжимаем её вдвое (8 бит вместо 16): почти без потери качества.
    // Для сжатой памяти нужен flash attention.
    if (this.scale > 1 && !this.cfg.args.some((a) => a.startsWith('--cache-type'))) {
      if (!this.cfg.args.some((a) => a === '-fa' || a === '--flash-attn')) args.push('-fa', 'on');
      args.push('--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0');
    }

    this.gpuBefore = (await gpuMemory())?.used;
    this.modelMb = undefined;
    this.onCpu = false;
    const log = fs.createWriteStream(this.logFile);
    log.write(`> ${this.cfg.server} ${args.join(' ')}\n\n`);
    this.spawned = true;
    this.child = spawn(this.cfg.server, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    // Пониженный приоритет: пока модель читается с диска, компьютер, музыка и игры не подтормаживают.
    // Видеокарте это не мешает, ответы не замедляются.
    try {
      if (this.child.pid) os.setPriority(this.child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // не получилось — работаем как есть
    }
    this.phase = 0;
    const onData = (b: Buffer) => {
      log.write(b);
      const text = b.toString('utf8');
      if (/load_model: loading model/.test(text)) this.phase = Math.max(this.phase, 1);
      if (/threadpool init/.test(text)) this.phase = Math.max(this.phase, 2);
      if (/load_hparams|clip_model_loader|mmproj/i.test(text) && this.phase >= 2) this.phase = Math.max(this.phase, 3);
      if (/n_slots|model loaded/.test(text)) this.phase = 4;
      this.tail.push(...text.split(/\r?\n/).filter(Boolean));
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
      // Полоска: по времени прошлой загрузки, но не меньше пройденного этапа и не дальше следующего
      const FLOOR = [0, 0.03, 0.85, 0.9, 0.96];
      const CEIL = [0.05, 0.84, 0.89, 0.95, 0.99];
      const MESSAGE = ['Запускаю llama-server…', 'Читаю модель с диска…', 'Готовлю память модели…', 'Подключаю зрение модели…', 'Почти готово…'];
      const p = this.phase;
      this.status = {
        state: 'loading',
        progress: Math.max(FLOOR[p], Math.min(CEIL[p], elapsed / expected)),
        message: MESSAGE[p],
      };
      await new Promise((r) => setTimeout(r, 700));
    }
  }

  private async markReady(spawned: boolean) {
    let contextSize = this.cfg.contextSize;
    const maxContextSize = ggufContextLength(this.cfg.model);
    let name = this.modelName;
    try {
      const props = await (await fetch(this.url + '/props')).json();
      contextSize = props?.default_generation_settings?.n_ctx ?? contextSize;
      if (!name && props?.model_path) name = prettyModelName(props.model_path);
    } catch {
      // Старые версии llama-server без /props — берём из настроек
    }
    if (spawned) await this.checkGpu();
    this.status = {
      state: 'ready',
      model: name || prettyModelName(this.cfg.model),
      contextSize,
      baseContextSize: this.cfg.contextSize,
      ...(maxContextSize ? { maxContextSize } : {}),
      ...(ggufCaps(this.cfg.model)?.tools === false ? { noTools: true } : {}),
      ...(this.notice ? { notice: this.notice } : {}),
    };
    if (spawned) {
      await fsp.writeFile(this.stateFile, JSON.stringify({ lastLoadMs: Date.now() - this.startedAt })).catch(() => {});
    }
  }

  /**
   * Сколько модель заняла в видеокарте. Не заняла ничего — llama-server молча считает всё на процессоре,
   * и ответы идут в разы медленнее: говорим об этом и почему.
   */
  private async checkGpu() {
    const g = gpuSummary();
    const pid = this.child?.pid;
    if (!g || !pid) return;
    const m = await gpuMemory(pid);
    if (!m) return;
    const grown = m.used - (this.gpuBefore ?? m.used);
    let own: number | undefined = m.pidMb ?? grown;
    // У NVIDIA считаем по разнице «до» и «после»; она мала — переспрашиваем Windows про сам процесс
    if (m.pidMb === undefined && grown < ON_GPU_MIN) own = (await windowsCounters(pid))?.pidMb;
    if (own === undefined) return;
    if (own >= ON_GPU_MIN) {
      this.modelMb = own;
      return;
    }
    // Человек сам велел работать на процессоре
    if (/(-ngl|--gpu-layers|--n-gpu-layers) 0\b|(-dev|--device) none/.test(this.cfg.args.join(' '))) return;
    this.onCpu = true;
    this.notice ??=
      'Модель работает на процессоре, поэтому отвечает медленно. ' +
      (!engineSuits(this.cfg.server)
        ? `Установленный llama.cpp не подходит для ${g.name}: скачайте другой в настройках, раздел «Модель и llama-server».`
        : m.total - m.used < 1500
          ? 'Видеопамять занята другими программами.'
          : `Обновите драйвер видеокарты ${g.name}.`);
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
    this.onCpu = false;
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

  /**
   * Запуск Synapane без модели: окно спросит, с какой работать. Модель, которую уже запустил
   * кто-то другой (старый .bat), просто подхватываем.
   */
  async idle() {
    if ((await this.health()) === 200) return this.start();
    this.status = {
      state: 'ready',
      model: this.modelName || prettyModelName(this.cfg.model),
      contextSize: this.cfg.contextSize * this.scale,
      baseContextSize: this.cfg.contextSize,
      asleep: true,
      idle: true,
      ...(ggufCaps(this.cfg.model)?.tools === false ? { noTools: true } : {}),
    };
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
