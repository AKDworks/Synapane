/*
 * Модели по API: OpenRouter, OpenAI и любой адрес, совместимый с OpenAI.
 * Здесь подключения и ключи, списки моделей и перевод запросов и ответов между Synapane и сервисом.
 * Ключ лежит в data/cloud.json зашифрованным средствами Windows (DPAPI): прочитать его может только
 * этот пользователь на этом компьютере. В окно и в журнал ключ не попадает.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { CloudUsage } from './usage.ts';
import { Sizes, sizeByName } from './sizes.ts';
import { CLOUD_FULL, MAX_CLOUD_MODELS, type ApiMessage, type ChatCompletionRequest, type CloudBalance, type CloudKeyInfo, type CloudModel, type CloudService, type CloudState } from '../src/api/types.ts';

const OPENROUTER = 'https://openrouter.ai/api/v1';
const OPENAI = 'https://api.openai.com/v1';
const LIST_FRESH_MS = 3600_000;
/** Сколько список ждёт размеры моделей; не успели — появятся при следующем открытии. */
const SIZES_WAIT_MS = 4000;
/** Сколько всего ждём, пока OpenRouter рассчитает прошлые запросы. */
const SETTLE_MAX_S = 180;

export class CloudError extends Error {
  status: number;
  /** Ответ сервиса как есть (без ключа), для журнала. */
  detail?: string;
  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

/** Добавленная модель: то, что видно в окне, и то, что нужно для запросов. */
interface CloudEntry extends CloudModel {
  /** Имя модели у сервиса. */
  raw: string;
  /** Размышления: можно ли выключить и какие уровни есть (null — любые, нет поля — уровней нет). */
  reasoning?: { mandatory: boolean; efforts?: string[] | null };
  /** Параметры, которые модель принимает; нет — неизвестно. */
  params?: string[];
  /** Подключена прямо к DeepSeek: у него свои правила размышлений и цены. */
  deep?: true;
}

/** Модель в списке самого сервиса: кроме имени, всё необязательно. */
interface OwnModel {
  id?: string;
  name?: string;
  context_window?: number;
  context_length?: number;
  input_modalities?: string[];
  effort?: { supported_levels?: string[] };
}

const DEEPSEEK = 'api.deepseek.com';
const isDeepseek = (url: string) => new URL(url).host === DEEPSEEK;
/** Цены DeepSeek за миллион токенов (список моделей их не сообщает): запрос из кэша, запрос, ответ. */
const DEEPSEEK_PRICES: [RegExp, [number, number, number]][] = [
  [/flash/, [0.003, 0.15, 0.6]],
  [/pro/, [0.022, 0.66, 1.98]],
];
/** Днём по Китаю в будни DeepSeek вдвое дороже. */
function deepseekPeak(at = new Date()): boolean {
  const h = at.getUTCHours();
  const day = at.getUTCDay();
  return day > 0 && day < 6 && ((h >= 1 && h < 4) || (h >= 6 && h < 10));
}

/** Модель DeepSeek по его собственным сведениям; у OpenRouter берём только размер и оценку. */
function describeDeepseek(own: OwnModel, sizes: Map<string, number>, known: RouterModel[]): CloudEntry {
  const raw = String(own.id);
  const start = `deepseek/${(own.name ?? raw).toLowerCase()}-`;
  const twin = known.filter((m) => m.id.startsWith(start) && /^\d{4}$/.test(m.id.slice(start.length))).sort((a, b) => b.id.localeCompare(a.id))[0];
  const price = DEEPSEEK_PRICES.find(([re]) => re.test(raw))?.[1];
  return {
    id: `custom:${raw}`,
    service: 'custom',
    raw,
    deep: true,
    name: (own.name ?? raw).replace(/^DeepSeek-/, 'DeepSeek ').replace(/-(Flash|Pro)\b/, ' $1'),
    contextSize: own.context_window || undefined,
    size: twin && sizes.get(twin.id),
    smart: twin?.benchmarks?.artificial_analysis?.intelligence_index ?? undefined,
    vision: !!own.input_modalities?.includes('image'),
    tools: true,
    thinking: true,
    ...(price ? { priceIn: price[1], priceOut: price[2] } : {}),
    // «medium» он тоже понимает, хотя в списке его нет
    reasoning: { mandatory: false, efforts: [...(own.effort?.supported_levels ?? ['low', 'high', 'max']), 'medium'] },
  };
}

interface Saved {
  connections: { service: CloudService; url: string; key: string }[];
  models: CloudEntry[];
  current: string | null;
}

// ---------- Шифрование ключа ----------

function dpapi(how: 'Protect' | 'Unprotect', b64: string): Promise<string> {
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Данные идут через ввод, а не в команде: команды видны другим программам
  const script =
    'Add-Type -AssemblyName System.Security;' +
    `[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${how}([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()),$null,'CurrentUser')))`;
  return new Promise((resolve, reject) => {
    const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => child.kill(), 20_000);
    let out = '';
    child.stdout.on('data', (b) => (out += b));
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && out) resolve(out.trim());
      else reject(new Error('Windows не смогла обработать ключ.'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(b64);
  });
}
/**
 * Ключ сразу в буфер обмена Windows: на страницу он так и не попадает.
 * Три пометки просят Windows не хранить его в журнале буфера (Win+V) и не отправлять в облако.
 */
function toClipboard(key: string): Promise<void> {
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script =
    "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;" +
    '$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()));' +
    '$d=New-Object Windows.Forms.DataObject;$d.SetText($t);' +
    "foreach($f in 'CanIncludeInClipboardHistory','CanUploadToCloudClipboard','ExcludeClipboardContentFromMonitorProcessing'){$d.SetData($f,(New-Object IO.MemoryStream(,[byte[]](0,0,0,0))))};" +
    '[Windows.Forms.Clipboard]::SetDataObject($d,$true,10,100)';
  return new Promise((resolve, reject) => {
    const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    const timer = setTimeout(() => child.kill(), 20_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('Буфер обмена занят другой программой. Попробуйте ещё раз.'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(key, 'utf8').toString('base64'));
  });
}
const encrypt = (key: string) => dpapi('Protect', Buffer.from(key, 'utf8').toString('base64'));
const decrypt = async (data: string) => Buffer.from(await dpapi('Unprotect', data), 'base64').toString('utf8');

// ---------- Списки моделей ----------

interface RouterModel {
  id: string;
  name: string;
  description?: string;
  hugging_face_id?: string | null;
  benchmarks?: { artificial_analysis?: { intelligence_index?: number | null } | null } | null;
  context_length?: number;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
  endpoints?: string[];
  reasoning?: { mandatory?: boolean; supported_efforts?: string[] | null };
}

let routerCache: { at: number; list: RouterModel[] } | null = null;
/** Открытый список OpenRouter: ключ не нужен. По нему же узнаём подробности о моделях других сервисов. */
async function routerModels(): Promise<RouterModel[]> {
  if (routerCache && Date.now() - routerCache.at < LIST_FRESH_MS) return routerCache.list;
  const r = await fetch(`${OPENROUTER}/models`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new CloudError(502, 'OpenRouter не отдал список моделей, попробуйте позже.');
  const list = ((await r.json()) as { data?: RouterModel[] }).data ?? [];
  routerCache = { at: Date.now(), list };
  return list;
}

/** Подходит для чата: отвечает только текстом и не служебная копия. */
function forChat(m: RouterModel): boolean {
  const out = m.architecture?.output_modalities ?? ['text'];
  return (
    out.length === 1 &&
    out[0] === 'text' &&
    !m.id.startsWith('~') &&
    !/:(batch|tee)$/.test(m.id) &&
    Number(m.pricing?.prompt ?? 0) >= 0 &&
    (!m.endpoints || m.endpoints.some((e) => e.endsWith('/chat/completions')))
  );
}

const perMillion = (v?: string) => (v === undefined ? undefined : Math.round(Number(v) * 1e6 * 1e4) / 1e4);

function describe(service: CloudService, raw: string, sizes: Map<string, number>, m?: RouterModel): CloudEntry {
  const base = { id: `${service}:${raw}`, service, raw };
  if (!m) return { ...base, name: raw, size: sizeByName(raw) };
  return {
    ...base,
    name: m.name.replace(/^[^:]{1,40}:\s+/, '').replace(/\s*\(free\)$/i, ''),
    contextSize: m.context_length || undefined,
    size: sizes.get(m.id),
    smart: m.benchmarks?.artificial_analysis?.intelligence_index ?? undefined,
    vision: !!m.architecture?.input_modalities?.includes('image'),
    tools: !!m.supported_parameters?.includes('tools'),
    thinking: !!m.supported_parameters?.includes('reasoning'),
    // Цены OpenRouter верны только для него самого и для OpenAI: у них они одинаковые
    ...(service === 'custom' ? {} : { priceIn: perMillion(m.pricing?.prompt), priceOut: perMillion(m.pricing?.completion) }),
    params: m.supported_parameters,
    ...(m.supported_parameters?.includes('reasoning')
      ? { reasoning: { mandatory: !!m.reasoning?.mandatory, efforts: m.reasoning?.supported_efforts } }
      : {}),
  };
}

// ---------- Подключения ----------

const SERVICE_NAME = { openrouter: 'OpenRouter', openai: 'OpenAI' };
const nameOf = (c: { service: CloudService; url: string }) => {
  if (c.service !== 'custom') return SERVICE_NAME[c.service];
  return isDeepseek(c.url) ? 'DeepSeek' : new URL(c.url).host;
};

/** Адрес сервиса, как его вставил человек → основа для запросов. Без шифрования — только внутри своей сети. */
export function cleanUrl(text: string): string {
  let s = text.trim();
  if (!/^https?:\/\//i.test(s)) s = (/^(localhost|127\.|10\.|192\.168\.|\[)/i.test(s) ? 'http://' : 'https://') + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new CloudError(400, 'Это не похоже на адрес сервиса.');
  }
  const h = u.hostname;
  const home = h === 'localhost' || h === '[::1]' || !h.includes('.') || /^(127|10)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local');
  if (u.protocol === 'http:' && !home) throw new CloudError(400, 'Адрес должен начинаться с https, иначе ключ увидят посторонние.');
  const p = u.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  return u.origin + (p || '/v1');
}

/**
 * OpenRouter отвечает 402 и тогда, когда деньги есть, но прошлые запросы ещё не рассчитаны:
 * нужно подождать и повторить. Сколько секунд ждать; undefined — ждать бесполезно.
 */
function settleSeconds(r: Response, body: string): number | undefined {
  if (r.status !== 402) return;
  const after = r.headers.get('retry-after');
  if (!after && !body.includes('in_flight_budget')) return;
  const s = Number(after) || (Date.parse(after ?? '') - Date.now()) / 1000 || 5;
  return Math.min(60, Math.max(1, Math.ceil(s)));
}

/** Понятное объяснение ошибки сервиса. */
function explain(status: number, body: string, name: string): string {
  const message = errorText(body);
  if (status === 401) return `${name} не принял ключ. Проверьте его на странице «Модели».`;
  if (body.includes('openrouter_key_limit')) return `Закончился лимит ключа ${name}. Поднимите его на сайте или подключите другой ключ.`;
  if (status === 402 && body.includes('in_flight_budget')) return `${name} ещё не рассчитал прошлые запросы. Подождите пару минут и напишите «продолжай».`;
  if (status === 402 && body.includes('weight_exceeds_budget')) return `Запрос слишком большой для остатка на счёте ${name}. Сожмите контекст или пополните счёт.`;
  if (status === 402) return `На счёте ${name} не хватает денег. Пополните его или выберите другую модель.`;
  if (status === 429) {
    // Отказал не OpenRouter, а тот, у кого крутится модель: у бесплатных общая очередь на всех
    if (/"provider_name"|rate-limited upstream/i.test(body)) return 'Модель перегружена у провайдера, ваш лимит ни при чём. Выберите другую или повторите позже.';
    if (/per-day|daily/i.test(message)) return `Бесплатные запросы ${name} на сегодня закончились.`;
    if (/quota|billing/i.test(message)) return `Закончились деньги или лимит на счёте ${name}.`;
    return 'Слишком много запросов к этой модели. Подождите минуту или выберите другую.';
  }
  if (/context.{0,20}(length|window)|maximum context|too many tokens/i.test(message)) return 'Разговор не помещается в контекст модели. Сожмите контекст или начните новый чат.';
  if (status === 408 || status === 502 || status === 503 || status === 504) return `Модель сейчас недоступна у ${name}. Попробуйте позже или выберите другую.`;
  return message ? `${name}: ${message.slice(0, 400)}` : `${name} ответил ошибкой ${status}.`;
}

/** Текст ошибки из ответа: у сервисов он лежит по-разному. */
function errorText(body: string): string {
  try {
    const j = JSON.parse(body);
    const e = Array.isArray(j) ? j[0]?.error : j?.error;
    // OpenRouter прячет причину от самой модели глубже, а сверху пишет «Provider returned error»
    const inner = e?.metadata?.raw;
    return String((typeof e === 'string' ? e : (typeof inner === 'string' && inner) || e?.message) ?? j?.message ?? '');
  } catch {
    return /<html/i.test(body) ? '' : body;
  }
}

/** Кусочек ответа сервиса: лишние поля нам не нужны. */
interface Piece {
  error?: { code?: number | string; message?: string };
  choices?: {
    error?: { code?: number | string; message?: string };
    finish_reason?: string | null;
    delta?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      reasoning_details?: Record<string, unknown>[];
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_cache_hit_tokens?: number };
}

/** Размышления перед вызовом инструмента: некоторые модели требуют вернуть их вместе с результатом. */
interface Thought {
  model: string;
  details?: Record<string, unknown>[];
  text?: string;
}

export class Cloud {
  private file: string;
  private saved: Saved = { connections: [], models: [], current: null };
  private keys = new Map<CloudService, string>();
  private lists = new Map<CloudService, { at: number; list: CloudEntry[] }>();
  private thoughts = new Map<string, Thought>();
  usage: CloudUsage;
  private sizes: Sizes;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'cloud.json');
    this.usage = new CloudUsage(dataDir);
    this.sizes = new Sizes(dataDir);
  }

  async load() {
    try {
      this.saved = { ...this.saved, ...JSON.parse(await fsp.readFile(this.file, 'utf8')) };
    } catch {
      // подключений ещё не было
    }
    await this.usage.load();
    // Ключ расшифровывается полсекунды — делаем это заранее, а не при первом сообщении
    for (const c of this.saved.connections) this.keyOf(c).catch(() => {});
  }

  private async save() {
    const tmp = this.file + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(this.saved, null, 2));
    await fsp.rename(tmp, this.file);
  }

  private connection(service: CloudService) {
    return this.saved.connections.find((c) => c.service === service);
  }

  private async keyOf(c: Saved['connections'][number]): Promise<string> {
    if (!c.key) return '';
    let key = this.keys.get(c.service);
    if (key === undefined) {
      key = await decrypt(c.key).catch(() => {
        throw new CloudError(401, `Ключ ${nameOf(c)} не открылся: он сохранён на другом компьютере. Подключите сервис заново.`);
      });
      this.keys.set(c.service, key);
    }
    return key;
  }

  /** Модель для новых чатов: последняя включённая, а если её убрали — первая из добавленных. */
  private get current(): CloudEntry | null {
    return this.saved.models.find((m) => m.id === this.saved.current) ?? this.saved.models[0] ?? null;
  }

  private view = ({ id, service, name, contextSize, vision, tools, thinking, priceIn, priceOut, size, smart }: CloudEntry): CloudModel => ({
    id,
    service,
    name,
    contextSize,
    vision,
    tools,
    thinking,
    priceIn,
    priceOut,
    size,
    smart,
  });

  state(): CloudState {
    return {
      connections: this.saved.connections.map((c) => ({ service: c.service, name: nameOf(c), hasKey: !!c.key })),
      models: this.saved.models.map(this.view),
      current: this.current?.id ?? null,
    };
  }

  async connect(service: CloudService, key: string, address?: string) {
    key = key.trim();
    if (key ? !/^[\x21-\x7e]{8,500}$/.test(key) : service !== 'custom') throw new CloudError(400, 'Это не похоже на ключ. Скопируйте его целиком.');
    const url = service === 'openrouter' ? OPENROUTER : service === 'openai' ? OPENAI : cleanUrl(address ?? '');
    // Ключ сначала проверяем: у OpenRouter список моделей открыт всем, поэтому спрашиваем о самом ключе
    const r = await this.get(url + (service === 'openrouter' ? '/key' : '/models'), key);
    if (r.status === 401 || r.status === 403) throw new CloudError(400, 'Сервис не принял этот ключ. Проверьте, что он скопирован целиком.');
    const body = await r.text();
    if (!r.ok) throw new CloudError(400, r.status === 404 ? 'По этому адресу нет списка моделей. Проверьте адрес.' : explain(r.status, body, nameOf({ service, url })));
    try {
      JSON.parse(body);
    } catch {
      throw new CloudError(400, 'По этому адресу отвечает не сервис с моделями. Проверьте адрес.');
    }
    const moved = service === 'custom' && this.connection(service)?.url !== url;
    const connection = { service, url, key: key ? await encrypt(key) : '' };
    this.saved.connections = [...this.saved.connections.filter((c) => c.service !== service), connection];
    if (moved) this.forgetModels(service);
    this.keys.set(service, key);
    this.lists.delete(service);
    await this.save();
  }

  private forgetModels(service: CloudService) {
    this.saved.models = this.saved.models.filter((m) => m.service !== service);
    if (this.saved.current?.startsWith(service + ':')) this.saved.current = null;
  }

  /** «Скопировать ключ»: в буфер обмена, в ответе его нет. */
  async copyKey(service: CloudService) {
    const c = this.connection(service);
    const key = c && (await this.keyOf(c));
    if (!key) throw new Error('У этого сервиса нет ключа.');
    await toClipboard(key);
  }

  async disconnect(service: CloudService) {
    this.saved.connections = this.saved.connections.filter((c) => c.service !== service);
    this.forgetModels(service);
    this.keys.delete(service);
    this.lists.delete(service);
    await this.save();
  }

  private async get(url: string, key: string) {
    try {
      return await fetch(url, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new CloudError(502, 'Сервис не отвечает. Проверьте интернет и адрес.');
    }
  }

  /** Остаток на счёте DeepSeek. */
  async balance(): Promise<CloudBalance | null> {
    const c = this.connection('custom');
    if (!c || !isDeepseek(c.url)) return null;
    const r = await this.get(new URL(c.url).origin + '/user/balance', await this.keyOf(c));
    if (!r.ok) return null;
    const list = ((await r.json()) as { balance_infos?: { currency?: string; total_balance?: string }[] }).balance_infos;
    if (!list?.length) return null;
    const of = (currency: string) => Number(list.find((x) => x.currency === currency)?.total_balance) || 0;
    return { usd: of('USD'), cny: of('CNY') };
  }

  /** Траты и лимиты ключа по данным OpenRouter. */
  async keyInfo(): Promise<CloudKeyInfo | null> {
    const c = this.connection('openrouter');
    if (!c) return null;
    const r = await this.get(c.url + '/key', await this.keyOf(c));
    if (!r.ok) return null;
    const d = ((await r.json()) as { data?: Record<string, unknown> }).data ?? {};
    const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
    const free = d.free_model_daily_requests as { used?: number; limit?: number } | undefined;
    const reset = ['daily', 'weekly', 'monthly'].find((x) => x === d.limit_reset) as CloudKeyInfo['reset'];
    return { total: num(d.usage) ?? 0, limit: num(d.limit), left: num(d.limit_remaining), reset, freeUsed: num(free?.used), freeLimit: num(free?.limit) };
  }

  /** Размеры моделей списка и успели ли узнать все. */
  private async sizesOf(all: RouterModel[]): Promise<[Map<string, number>, boolean]> {
    let timer: NodeJS.Timeout | undefined;
    const done = await Promise.race([this.sizes.learn(all).then(() => true), new Promise<boolean>((r) => (timer = setTimeout(r, SIZES_WAIT_MS, false)))]);
    clearTimeout(timer);
    return [this.sizes.resolve(all), done];
  }

  private async entries(service: CloudService): Promise<CloudEntry[]> {
    const cached = this.lists.get(service);
    if (cached && Date.now() - cached.at < LIST_FRESH_MS) return cached.list;
    const c = this.connection(service);
    if (!c) throw new CloudError(400, 'Сервис не подключён.');
    let list: CloudEntry[];
    let whole = true;
    let sizes = new Map<string, number>();
    if (service === 'openrouter') {
      const all = await routerModels().catch((e) => {
        throw e instanceof CloudError ? e : new CloudError(502, 'OpenRouter не отвечает. Проверьте интернет.');
      });
      [sizes, whole] = await this.sizesOf(all);
      list = all.filter(forChat).map((m) => describe(service, m.id, sizes, m));
    } else {
      const r = await this.get(c.url + '/models', await this.keyOf(c));
      const body = await r.text();
      if (!r.ok) throw new CloudError(r.status, explain(r.status, body, nameOf(c)));
      const own = ((JSON.parse(body) as { data?: OwnModel[] }).data ?? []).filter((m) => m.id);
      const ids = own.map((m) => String(m.id));
      const known = await routerModels().catch(() => []);
      [sizes, whole] = await this.sizesOf(known);
      const find = (id: string) => {
        const n = id.toLowerCase();
        return service === 'openai' ? known.find((m) => m.id === `openai/${n}`) : known.find((m) => m.id === n || m.id.endsWith('/' + n));
      };
      list = isDeepseek(c.url) ? own.map((m) => describeDeepseek(m, sizes, known)) : ids
        .map((id) => ({ id, m: find(id) }))
        .filter(({ id, m }) =>
          m ? forChat(m) : service === 'openai' ? !known.length && /^(gpt|o\d|chatgpt)/.test(id) && !/audio|image|realtime|transcribe|tts|search/.test(id) : !/embed|whisper|tts|rerank/i.test(id),
        )
        .map(({ id, m }) => describe(service, id, sizes, m));
      // Память модели сервис иногда сообщает сам
      for (const m of list) {
        const x = own.find((o) => o.id === m.raw);
        m.contextSize ??= x?.context_window || x?.context_length || undefined;
      }
    }
    this.lists.set(service, { at: whole ? Date.now() : Date.now() - LIST_FRESH_MS + 60_000, list });
    // Добавленные раньше узнают о себе то же, что и список
    let fresh = false;
    for (const m of this.saved.models) {
      const x = list.find((l) => l.id === m.id);
      if (!x || (x.size === m.size && x.smart === m.smart && x.deep === m.deep)) continue;
      Object.assign(m, x.deep ? x : { size: x.size, smart: x.smart });
      fresh = true;
    }
    if (fresh) await this.save();
    return list;
  }

  async list(service: CloudService): Promise<CloudModel[]> {
    return (await this.entries(service)).map(this.view);
  }

  /** Включить модель для новых чатов; новая заодно добавляется в меню. */
  async use(id: string) {
    if (!this.saved.models.some((m) => m.id === id)) {
      if (this.saved.models.length >= MAX_CLOUD_MODELS) throw new CloudError(400, CLOUD_FULL);
      const m = (await this.entries(id.split(':')[0] as CloudService)).find((x) => x.id === id);
      if (!m) throw new CloudError(400, 'Этой модели у сервиса больше нет.');
      this.saved.models = [...this.saved.models, m];
    }
    if (this.saved.current === id) return;
    this.saved.current = id;
    await this.save();
  }

  /** Убрать модель из меню. */
  async remove(id: string) {
    this.saved.models = this.saved.models.filter((m) => m.id !== id);
    if (this.saved.current === id) this.saved.current = null;
    await this.save();
  }

  // ---------- Разговор ----------

  /** Отправить сообщения модели чата. Ошибка до начала ответа — CloudError, дальше ответ идёт кусочками. */
  async ask(id: string, req: ChatCompletionRequest, signal: AbortSignal): Promise<AsyncGenerator<string>> {
    const m = this.saved.models.find((x) => x.id === id);
    const c = m && this.connection(m.service);
    if (!m || !c) throw new CloudError(400, 'Этой модели больше нет в меню. Выберите другую.');
    // Модель добавили до того, как Synapane научился работать с DeepSeek напрямую: узнаём о ней недостающее
    if (isDeepseek(c.url) && !m.deep) await this.entries(m.service).catch(() => {});
    const key = await this.keyOf(c);
    const name = nameOf(c);
    let started = Date.now();
    const body = this.translate(m, req);
    const post = async () => {
      started = Date.now();
      try {
        return await fetch(c.url + '/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
          body: JSON.stringify(body),
          signal,
        });
      } catch (e) {
        if (signal.aborted) throw e;
        throw new CloudError(502, `${name} не отвечает. Проверьте интернет.`);
      }
    };
    const send = async () => {
      for (let waited = 0; ; ) {
        const r = await post();
        const s = r.status === 402 ? settleSeconds(r, await r.clone().text().catch(() => '')) : undefined;
        if (!s || waited + s > SETTLE_MAX_S) return r;
        waited += s;
        await pause(s * 1000, undefined, { signal });
      }
    };
    let r = await send();
    let text = r.ok ? '' : await r.text().catch(() => '');
    // Прежние размышления не подошли (их писала другая модель) — отвечает без размышлений, зато работа не встаёт
    if (r.status === 400 && m.deep && text.includes('reasoning_content')) {
      body.thinking = { type: 'disabled' };
      delete body.reasoning_effort;
      r = await send();
      text = r.ok ? '' : await r.text().catch(() => '');
    }
    // Модель может не знать наших необязательных параметров — пробуем ещё раз без них
    if (r.status === 400 || r.status === 422) {
      let dropped = false;
      for (const k of ['temperature', 'reasoning', 'reasoning_effort', 'parallel_tool_calls', 'stream_options'])
        if (k in body) {
          delete body[k];
          dropped = true;
        }
      if (dropped) {
        r = await send();
        text = r.ok ? '' : await r.text().catch(() => '');
      }
    }
    const clean = (s: string) => (key ? s.replaceAll(key, '…') : s);
    if (!r.ok || !r.body) throw new CloudError(r.status >= 400 ? r.status : 502, clean(explain(r.status, text, name)), clean(text.slice(0, 800)));
    // Картинки в тексте запроса огромные, а токенов занимают мало — для прикидки не считаем
    const size = JSON.stringify(body).replace(/data:image[^"]*/g, '').length;
    return this.read(r.body, m, started, size, signal, (code, body) => clean(explain(code, body, name)));
  }

  /** Запрос Synapane (он написан для llama-server) → запрос к сервису. */
  private translate(m: CloudEntry, req: ChatCompletionRequest): Record<string, unknown> {
    const out: Record<string, unknown> = { model: m.raw, messages: this.messages(m, req.messages), stream: true };
    const takes = (p: string) => !m.params || m.params.includes(p);
    if (m.service !== 'openrouter') out.stream_options = { include_usage: true };
    if (req.temperature !== undefined && takes('temperature')) out.temperature = req.temperature;

    if (m.tools !== false) {
      if (req.tools?.length) {
        out.tools = req.tools;
        if (req.parallel_tool_calls && m.params?.includes('parallel_tool_calls')) out.parallel_tool_calls = true;
      } else {
        // Инструментов сейчас нет, а в истории они есть: без описаний многие сервисы такой разговор не принимают
        const names = new Set(req.messages.flatMap((x) => x.tool_calls?.map((c) => c.function.name) ?? []));
        if (names.size) {
          out.tools = [...names].map((name) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } }));
          out.tool_choice = 'none';
        }
      }
    }

    const off = req.chat_template_kwargs?.enable_thinking === false;
    const budget = req.reasoning_budget_tokens;
    if (m.reasoning) {
      const { mandatory, efforts } = m.reasoning;
      const ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
      const want = off ? 'none' : !budget ? 'high' : budget <= 1024 ? 'low' : 'medium';
      // Ближайший уровень из тех, что есть у модели
      const can = (efforts ?? ORDER).filter((e) => ORDER.includes(e) && (e !== 'none' || (off && !mandatory)));
      const dist = (e: string) => Math.abs(ORDER.indexOf(e) - ORDER.indexOf(want));
      const effort = [...can].sort((a, b) => dist(a) - dist(b))[0];
      if (m.deep) {
        out.thinking = { type: off ? 'disabled' : 'enabled' };
        if (!off && effort) out.reasoning_effort = effort;
      } else if (m.service !== 'openrouter') {
        if (efforts !== undefined && effort) out.reasoning_effort = effort;
      } else if (off && !mandatory) out.reasoning = { enabled: false };
      else out.reasoning = efforts !== undefined && effort ? { effort } : { enabled: true };
    }
    if (req.max_tokens) {
      // Размышления не выключаются, а предел маленький (название чата): оставляем им место, иначе ответа не будет
      const room = off && m.reasoning?.mandatory ? 4000 : 0;
      out[m.service === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = req.max_tokens + room;
    }
    return out;
  }

  private messages(m: CloudEntry, list: ApiMessage[]): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const x of list) {
      // Пустой ответ (например, одна картинка) сервисы не принимают
      if (x.role === 'assistant' && !x.content && !x.tool_calls?.length) continue;
      const msg: Record<string, unknown> = { ...x };
      if (Array.isArray(x.content) && m.vision === false) {
        msg.content = x.content.map((p) => (p.type === 'text' ? p.text : '[Здесь картинка. Эта модель не видит картинки, скажи об этом пользователю.]')).join('\n\n');
      }
      const keys = x.tool_calls?.map((c) => c.id) ?? (m.deep && typeof x.content === 'string' ? [answerKey(x.content)] : []);
      const thought = keys.map((k) => this.thoughts.get(k)).find((t) => t?.model === m.id);
      if (thought?.details) msg.reasoning_details = thought.details;
      else if (thought?.text && m.service !== 'openai') msg[m.service === 'openrouter' ? 'reasoning' : 'reasoning_content'] = thought.text;
      // DeepSeek ждёт размышления в каждом ответе из истории, даже если писала его другая модель
      else if (m.deep && x.role === 'assistant') msg.reasoning_content = ' ';
      out.push(msg);
    }
    return out;
  }

  private remember(ids: string[], t: Thought) {
    if (!t.details && !t.text) return;
    for (const id of ids) this.thoughts.set(id, t);
    while (this.thoughts.size > 500) this.thoughts.delete(this.thoughts.keys().next().value!);
  }

  /** Ответ сервиса → кусочки в том виде, в каком их присылает llama-server. */
  private async *read(
    body: ReadableStream<Uint8Array>,
    m: CloudEntry,
    started: number,
    size: number,
    signal: AbortSignal,
    fail: (code: number, message: string) => string,
  ): AsyncGenerator<string> {
    const line = (x: unknown) => `data: ${JSON.stringify(x)}\n\n`;
    const decoder = new TextDecoder();
    let buffer = '';
    let first = 0;
    let finished = false;
    let usage: Piece['usage'];
    let text = '';
    let said = '';
    let written = 0;
    /** Во что обошёлся ответ: сказал сервис или посчитали по ценам; undefined — неизвестно. */
    let spent: number | undefined;
    /** Записать расход. Сервис не сообщил токены (ответ остановили или он оборвался) — прикидываем по длине текста. */
    const count = () => {
      if (!usage && !first) return;
      const tokensIn = usage?.prompt_tokens ?? Math.round(size / 3.5);
      const tokensOut = usage?.completion_tokens ?? Math.round(written / 3.5);
      const known = typeof usage?.cost === 'number';
      const cached = m.deep ? (usage?.prompt_cache_hit_tokens ?? 0) : 0;
      const cachePrice = DEEPSEEK_PRICES.find(([re]) => re.test(m.raw))?.[1][0] ?? 0;
      const guess =
        m.priceIn === undefined || m.priceOut === undefined
          ? undefined
          : (((tokensIn - cached) * m.priceIn + cached * cachePrice + tokensOut * m.priceOut) / 1e6) * (m.deep && deepseekPeak() ? 2 : 1);
      spent = known ? usage!.cost : guess;
      this.usage.add(m.id, m.name, tokensIn, tokensOut, spent, !known && !!guess);
    };
    const details: Record<string, unknown>[] = [];
    const ids: string[] = [];
    try {
      stream: for await (const chunk of body) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop()!;
        for (const l of lines) {
          // Строки с двоеточием в начале — «я ещё тут»
          if (!l.startsWith('data:')) continue;
          const data = l.slice(5).trim();
          if (data === '[DONE]') {
            finished = true;
            break stream;
          }
          let j: Piece;
          try {
            j = JSON.parse(data);
          } catch {
            continue;
          }
          const choice = j.choices?.[0];
          const error = j.error ?? choice?.error;
          if (error) {
            count();
            yield line({ error: { message: fail(Number(error.code) || 500, JSON.stringify({ error })) } });
            return;
          }
          if (j.usage) usage = j.usage;
          if (choice?.finish_reason) finished = true;
          const d = choice?.delta;
          if (!d) continue;
          const part = d.reasoning_content || d.reasoning || '';
          text += part;
          if (d.reasoning_details) details.push(...d.reasoning_details);
          const calls = d.tool_calls?.map((c, i) => ({ ...c, index: c.index ?? Math.max(0, ids.length - (c.id ? 0 : 1)) + i }));
          for (const c of calls ?? []) if (c.id) ids[c.index] = c.id;
          if (!part && !d.content && !calls?.length) continue;
          first ||= Date.now();
          said += d.content ?? '';
          written += part.length + (d.content?.length ?? 0) + (calls ?? []).reduce((n, c) => n + (c.function?.arguments?.length ?? 0), 0);
          yield line({
            choices: [{ index: 0, delta: { ...(part ? { reasoning_content: part } : {}), ...(d.content ? { content: d.content } : {}), ...(calls?.length ? { tool_calls: calls } : {}) } }],
          });
        }
      }
    } catch {
      if (signal.aborted) return count();
      finished = false;
    }
    count();
    if (!finished) {
      yield line({ error: { message: 'Связь с сервисом оборвалась посреди ответа.' } });
      return;
    }
    this.remember(m.deep && !ids.length ? [answerKey(said)] : ids.filter(Boolean), { model: m.id, ...(details.length ? { details: joinDetails(details) } : {}), ...(text ? { text } : {}) });
    if (usage?.completion_tokens) {
      const now = Date.now();
      // Ответ пришёл одним куском — считаем скорость от самого запроса
      const ms = first && now - first > 200 ? now - first : Math.max(1, now - started);
      yield line({
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        timings: {
          prompt_n: usage.prompt_tokens ?? 0,
          prompt_ms: 0,
          prompt_per_second: 0,
          predicted_n: usage.completion_tokens,
          predicted_ms: ms,
          predicted_per_second: usage.completion_tokens / (ms / 1000),
        },
        ...(spent ? { cost: spent } : {}),
      });
    }
    yield 'data: [DONE]\n\n';
  }
}

/** Под каким именем помним размышления к ответу без вызовов: по его тексту. */
const answerKey = (text: string) => 'текст ' + text.trim();

/** Размышления приходят по слову — склеиваем кусочки одного блока, как их ждёт сервис. */
export function joinDetails(list: Record<string, unknown>[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const d of list) {
    const last = out.at(-1);
    if (last && last.type === d.type && last.index === d.index && d.type !== 'reasoning.encrypted') {
      for (const [k, v] of Object.entries(d)) {
        if (v === null || v === undefined) continue;
        if ((k === 'text' || k === 'summary') && typeof last[k] === 'string') last[k] = (last[k] as string) + String(v);
        else last[k] = v;
      }
    } else out.push({ ...d });
  }
  return out;
}
