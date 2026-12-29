/*
 * Запуск и остановка llama-server (движок, который крутит модель).
 * Если модель уже запущена кем-то другим (например, старым .bat) — просто пользуемся ею и не выключаем.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ModelStatus } from '../src/api/types.ts';
import { ggufCaps, ggufContextLength, ggufSizes } from './gguf.ts';
import { whyNoStart } from './download.ts';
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

/** Запас для ускорения, МБ: видеопамять на контекст и зрение; оперативная — на сам llama-server (около 2 ГБ) и компьютер. */
const BOOST_VRAM_RESERVE = 2500;
const BOOST_RAM_RESERVE = 4096;
const BOOST_NVIDIA = 'Работает только с видеокартами NVIDIA.';
const BOOST_UPDATE = 'обновите llama.cpp в настройках, раздел «Локальная модель».';
const BOOST_DENSE = 'Эта модель его не поддерживает: нужна модель с A в названии, например A3B.';
const BOOST_FITS = 'Не нужно: модель целиком помещается в видеопамять.';

/**
 * Папка рядом с llama-server, куда на время перезапуска ложится прочитанный разговор. Путь передаём относительный:
 * с русскими буквами («D:\\Проекты») llama-server сохраняет разговор не полностью.
 */
const KEEP_DIR = 'synapane-slots';
const KEEP_FILE = 'chat.bin';
/** Короче не сохраняем, токенов: перечитать быстрее. */
const KEEP_MIN = 2000;
/** Сколько места на диске должно быть свободно: длинный разговор занимает несколько гигабайт. */
const KEEP_DISK = 10 * 2 ** 30;

/** Знает ли эта сборка llama.cpp параметр запуска: старая с незнакомым параметром не запустится. */
const helpCache = new Map<string, string>();
async function engineKnows(server: string, flag: string): Promise<boolean> {
  const st = fs.statSync(server);
  const key = `${server}|${st.mtimeMs}|${st.size}`;
  if (!helpCache.has(key)) {
    const help = await new Promise<string>((resolve) =>
      execFile(server, ['--help'], { encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 4 << 20 }, (_e, out) => resolve(out ?? '')),
    );
    // Пусто — не ответил вовремя: в другой раз спросим снова
    if (!help) return false;
    helpCache.set(key, help);
  }
  return helpCache.get(key)!.includes(flag);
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
  /** Настройка «Ускорение»: кэш экспертов MoE в видеопамяти. */
  boost = false;
  /** Что с ускорением у загруженной модели: работает или почему нет. */
  private boosted?: { on: boolean; why?: string };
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
  /** С этой сборкой llama.cpp видеокарта не справилась: до закрытия Synapane модель сразу запускается на процессоре. */
  private cpuOnlyWith = '';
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

  /**
   * Параметры ускорения или причина, почему оно не нужно. Свежий llama.cpp сам подбирает кэш экспертов и размер
   * порций под свободную память. В старом размер кэша считаем сами: он занимает место в видеопамяти, и часть модели
   * переезжает в оперативную; не хватит её — модель читается с диска, и ответы замедляются в разы.
   */
  private async cacheFor(): Promise<string[] | string> {
    const g = gpuSummary();
    if (!g?.nvidia) return BOOST_NVIDIA;
    // Человек сам разложил модель по памяти
    if (this.cfg.args.some((a) => /^(-ngl|--gpu-layers|--n-gpu-layers|-n?cmoe|--(n-)?cpu-moe|-ot|--override-tensor|--moe-cache.*|-fit|--fit)$/.test(a)))
      return 'В config.json заданы свои параметры запуска.';
    const size = ggufSizes(this.cfg.model);
    if (!size?.experts) return BOOST_DENSE;
    const m = await gpuMemory();
    if (!m) return 'Не удалось узнать объём видеопамяти.';
    const free = m.total - m.used - size.rest - BOOST_VRAM_RESERVE;
    if (size.experts <= free) return BOOST_FITS;
    if (await engineKnows(this.cfg.server, '--moe-cache-fit')) return ['--moe-cache-fit'];
    const cache = Math.round(m.total / 4);
    const ram = size.experts - Math.max(0, free - cache) + BOOST_RAM_RESERVE;
    const freeRam = os.freemem() / 1048576;
    if (ram > freeRam) return `Не хватает оперативной памяти: нужно ${Math.ceil(ram / 1024)} ГБ, свободно ${Math.floor(freeRam / 1024)} ГБ. Новая сборка подбирает размер сама: ${BOOST_UPDATE}`;
    if (!(await engineKnows(this.cfg.server, '--moe-cache-mib'))) return `Установленный llama.cpp его не поддерживает, ${BOOST_UPDATE}`;
    return ['--moe-cache-mib', String(cache)];
  }

  /** Сборка llama.cpp: после обновления файл другой, и видеокарте снова даём шанс. */
  private engineKey(): string {
    try {
      return `${this.cfg.server}|${fs.statSync(this.cfg.server).mtimeMs}`;
    } catch {
      return '';
    }
  }

  /** noBoost: с ускорением модель только что не запустилась, пробуем без него. noGpu — без видеокарты. */
  async start(noBoost = false, noGpu = !!this.cpuOnlyWith && this.cpuOnlyWith === this.engineKey()): Promise<void> {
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

    if (!this.cfg.args.includes('--slot-save-path')) {
      try {
        fs.mkdirSync(path.join(cwd, KEEP_DIR), { recursive: true });
        args.push('--slot-save-path', KEEP_DIR);
      } catch {
        // в папку движка нельзя писать — разговор после перезапуска прочитается заново
      }
    }

    this.boosted = undefined;
    if (noBoost) this.boosted = { on: false, why: 'С ним эта модель не запустилась.' };
    else if (this.boost) {
      const cache = await this.cacheFor().catch(() => 'Не удалось проверить модель.');
      this.boosted = typeof cache === 'string' ? { on: false, why: cache } : { on: true };
      // Модели оно просто не нужно — об этом сказано в настройках, уведомлять при каждой загрузке незачем
      if (typeof cache === 'string' && ![BOOST_DENSE, BOOST_FITS, BOOST_NVIDIA].includes(cache)) this.notice ??= `Ускорение не включилось. ${cache}`;
      if (typeof cache !== 'string') args.push(...cache);
    }

    if (noGpu) args.push('--device', 'none');

    this.gpuBefore = (await gpuMemory())?.used;
    this.modelMb = undefined;
    this.onCpu = false;
    const log = fs.createWriteStream(this.logFile);
    log.write(`> ${this.cfg.server} ${args.join(' ')}\n\n`);
    this.spawned = true;
    try {
      this.child = spawn(this.cfg.server, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      // Испорченный файл Windows отказывается запускать сразу, без события error
      log.end();
      return this.fail(`Не удалось запустить llama-server: ${(e as Error).message}`);
    }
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
      const why = whyNoStart();
      this.fail(why ? `Модель не запускается: ${why}.` : `Модель неожиданно остановилась (код ${code}).`, this.tail.slice(-12).join('\n'));
    });
    this.child.on('error', (e) => this.fail(`Не удалось запустить llama-server: ${e.message}`));

    const expected = this.lastLoadMs();
    while (this.child && this.status.state === 'loading') {
      const h = await this.health();
      if (h === 200) {
        await this.restoreChat();
        await this.markReady(true);
        return;
      }
      const elapsed = Date.now() - this.startedAt;
      // Полоска: по времени прошлой загрузки, но не меньше пройденного этапа и не дальше следующего
      const FLOOR = [0, 0.03, 0.85, 0.9, 0.96];
      const CEIL = [0.05, 0.84, 0.89, 0.95, 0.99];
      const MESSAGE = ['Запускаю llama-server…', 'Читаю модель с диска…', 'Готовлю контекст…', 'Подключаю зрение модели…', 'Почти готово…'];
      const p = this.phase;
      this.status = {
        state: 'loading',
        progress: Math.max(FLOOR[p], Math.min(CEIL[p], elapsed / expected)),
        message: MESSAGE[p],
      };
      await new Promise((r) => setTimeout(r, 700));
    }
    if (this.boosted?.on && (this.status as ModelStatus).state === 'error') {
      this.notice = 'С ускорением модель не запустилась, запускаю без него.';
      this.tail = [];
      this.status = { state: 'loading', progress: 0, message: 'Запускаю модель без ускорения…' };
      this.startedAt = Date.now();
      return this.start(true);
    }
    // Драйверы AMD и Intel бывают старыми, и с ними движок падает при загрузке. Лучше медленно, чем никак
    const failed = this.status as ModelStatus;
    const g = gpuSummary();
    if (failed.state !== 'error' || noGpu || g?.nvidia || whyNoStart() || this.cfg.args.some((a) => /^(-dev|--device)$/.test(a))) return;
    this.notice = `${g ? `Видеокарта ${g.name}` : 'Видеокарта'} не справилась с моделью, поэтому она работает на процессоре и отвечает медленно. Обновите драйвер видеокарты.`;
    this.tail = [];
    this.status = { state: 'loading', progress: 0, message: 'Запускаю модель на процессоре…' };
    this.startedAt = Date.now();
    await this.start(noBoost, true);
    if ((this.status as ModelStatus).state === 'ready') {
      this.cpuOnlyWith = this.engineKey();
      this.onCpu = true;
    } else if ((this.status as ModelStatus).state === 'error') {
      // Дело не в видеокарте: показываем первую причину
      this.notice = undefined;
      this.status = failed;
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
      ...(spawned && this.boosted ? { boost: this.boosted } : {}),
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
    if (this.status.state === 'ready' && this.status.idle) return this.keepScale(scale);
    if (!this.spawned) {
      this.notice = 'Модель запущена не через Synapane, новые настройки включатся при следующем запуске ярлыком.';
      this.scale = scale;
      if (this.status.state === 'ready') this.status = { ...this.status, notice: this.notice };
      return;
    }
    const ready = this.status.state === 'ready';
    const asleep = this.status.state === 'ready' && this.status.asleep;
    this.status = { state: 'loading', progress: 0, message: 'Перезапускаю модель…' };
    // Ждём, пока старый процесс уйдёт и освободит порт и видеопамять
    if (ready && !asleep) await this.saveChat(scale);
    if (!asleep) await this.kill();
    await this.falling;
    // Разговор уснувшей модели сохранён под прежний размер памяти
    if (asleep && scale !== this.scale) this.dropChat();
    this.scale = scale;
    this.notice = notice;
    this.status = { state: 'loading', progress: 0, message: 'Перезапускаю модель…' };
    await this.start();
    this.dropChat();
  }

  /** Разговор сохранён и ждёт новую модель. */
  private kept = false;
  private get keepFile() {
    return path.join(path.dirname(this.cfg.server), KEEP_DIR, KEEP_FILE);
  }

  /** Просьба к llama-server сохранить или вернуть разговор. */
  private async slot(id: number, action: 'save' | 'restore'): Promise<boolean> {
    const res = await fetch(`${this.url}/slots/${id}?action=${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename: KEEP_FILE }),
      signal: AbortSignal.timeout(30_000),
    });
    return res.ok;
  }

  /**
   * Перед перезапуском: последний разговор, который модель уже прочитала, — в файл, чтобы не читать его заново
   * (длинный читается минутами). Не вышло — не страшно, модель перечитает.
   */
  private async saveChat(scale: number) {
    this.kept = false;
    // С обычным размером память 16-битная, с увеличенным — 8-битная: друг другу они не подходят
    if (scale > 1 !== this.scale > 1 && !this.cfg.args.some((a) => a.startsWith('--cache-type'))) return;
    try {
      const disk = await fsp.statfs(path.dirname(this.keepFile));
      if (disk.bavail * disk.bsize < KEEP_DISK) return;
      const slots: { id: number; is_processing: boolean; n_prompt_tokens?: number }[] = await (
        await fetch(this.url + '/slots', { signal: AbortSignal.timeout(5000) })
      ).json();
      if (slots.some((x) => x.is_processing)) return;
      const size = (x: { n_prompt_tokens?: number }) => x.n_prompt_tokens ?? 0;
      const last = slots.reduce((a, b) => (size(b) > size(a) ? b : a));
      if (size(last) < KEEP_MIN || size(last) > this.cfg.contextSize * scale) return;
      this.kept = await this.slot(last.id, 'save');
    } catch {
      // старая сборка llama.cpp или не успели — модель перечитает разговор
    }
  }

  /** Новая модель загрузилась: возвращаем ей разговор до первого сообщения. */
  private async restoreChat() {
    if (!this.kept) return;
    this.kept = false;
    await this.slot(0, 'restore').catch(() => false);
  }

  private dropChat() {
    this.kept = false;
    try {
      fs.rmSync(this.keepFile, { force: true });
    } catch {
      // файл ещё занят — его перезапишет следующее сохранение
    }
  }

  /**
   * Новые пути и параметры после первоначальной настройки: останавливаем модель (если запускали мы) и
   * запускаем заново с новыми. Не ждёт конца загрузки — окно следит через /api/status.
   */
  async reconfigure(cfg: LlamaConfig, modelName: string, scale: number, load = true) {
    await this.falling;
    if (this.child) await this.kill();
    this.dropChat();
    this.cfg = cfg;
    this.modelName = modelName;
    this.scale = scale;
    if (!load) {
      await this.idle();
      // Модель только что выбрали: экран «С какой моделью работать?» не нужен
      if (this.status.state === 'ready') delete this.status.idle;
      return;
    }
    this.status = { state: 'loading', progress: 0, message: 'Запускаю модель…' };
    this.start().catch((e) => this.fail(String(e)));
  }

  /** Перед заменой файлов движка: выгрузить модель, если она запущена. Причина, почему нельзя, или null. */
  async freeEngine(): Promise<string | null> {
    return this.child ? this.unload() : null;
  }

  /** Другая сборка llama.cpp: работающую модель перезапускаем на ней, спящая возьмёт её, когда проснётся. */
  async changeServer(cfg: LlamaConfig) {
    helpCache.clear();
    if (this.status.state === 'ready' && this.status.asleep) {
      this.dropChat();
      this.cfg = cfg;
      return;
    }
    await this.reconfigure(cfg, this.modelName, this.scale);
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

  /** Новый размер памяти для выгруженной модели: применится, когда её загрузят. */
  keepScale(scale: number) {
    if (scale !== this.scale) this.dropChat();
    this.scale = scale;
    if (this.status.state === 'ready') this.status = { ...this.status, contextSize: this.cfg.contextSize * scale };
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

  /** Модель засыпает: сохраняет разговор и освобождает видеокарту. Пробуждение ждёт, пока закончит. */
  private falling: Promise<void> | null = null;

  /**
   * Сон: моделью давно не пользовались — выгружаем её сами. Прочитанный разговор остаётся в файле,
   * чтобы после пробуждения не читать его заново. false — усыплять нечего.
   */
  async sleep(): Promise<boolean> {
    if (this.status.state !== 'ready' || this.status.asleep || !this.spawned) return false;
    // Сразу «спит»: сообщение, которое придёт сейчас, не попадёт в уходящую модель, а разбудит её
    this.status = { ...this.status, asleep: true };
    this.falling = (async () => {
      await this.saveChat(this.scale);
      await this.kill();
    })().finally(() => (this.falling = null));
    await this.falling;
    return true;
  }

  /** Загрузить выгруженную модель снова. Повторные вызовы ждут ту же загрузку. */
  wake(): Promise<void> {
    if (this.status.state !== 'ready' || !this.status.asleep) return this.waking ?? Promise.resolve();
    this.status = { state: 'loading', progress: 0, message: 'Загружаю модель в видеокарту…' };
    this.waking = (async () => {
      await this.falling;
      await this.start();
      this.dropChat();
    })().finally(() => (this.waking = null));
    return this.waking;
  }

  /** Выключить модель, если её запускали мы. */
  stop() {
    this.stopping = true;
    this.child?.kill();
    this.child = null;
    if (this.kept) this.dropChat();
  }
}
