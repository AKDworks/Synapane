/*
 * Сколько сделали модели за каждый день: запросы, токены, деньги, скорость.
 * Хранятся суммы по дням и моделям, самих сообщений здесь нет.
 *   data/cloud-usage.json — модели по API, data/local-usage.json — модели на компьютере
 */
import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spaceOf, type CloudUsageDay, type CloudUsageRow, type LocalUsageDay, type LocalUsageRow, type StoredChat } from '../src/api/types.ts';

/** Дата по часам компьютера: «сегодня» должно совпадать с тем, что видит человек. */
const dayOf = (t: number) => new Date(t).toLocaleDateString('sv-SE');

class UsageFile<T> {
  protected days: Record<string, Record<string, T>> = {};
  private file: string;
  private saving: Promise<void> = Promise.resolve();

  constructor(dataDir: string, name: string) {
    this.file = path.join(dataDir, name);
  }

  /** false — файла ещё не было. */
  protected async read(): Promise<boolean> {
    try {
      this.days = JSON.parse(await fsp.readFile(this.file, 'utf8'));
      return true;
    } catch (e) {
      // Файл испорчен — откладываем его в сторону, а не затираем
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') await fsp.rename(this.file, this.file + '.bad').catch(() => {});
      return false;
    }
  }

  protected row(t: number, id: string, empty: T): T {
    return ((this.days[dayOf(t)] ??= {})[id] ??= empty);
  }

  protected save() {
    this.saving = this.saving
      .then(async () => {
        const tmp = this.file + '.tmp';
        await fsp.writeFile(tmp, JSON.stringify(this.days));
        await fsp.rename(tmp, this.file);
      })
      .catch(() => {});
  }

  protected entries(): [date: string, rows: [id: string, row: T][]][] {
    return Object.entries(this.days)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rows]) => [date, Object.entries(rows)]);
  }
}

type UsageDays = Record<string, Record<string, Omit<CloudUsageRow, 'id'>>>;
export interface UsageShare {
  device: string;
  days: UsageDays;
}

/** Файл мог прийти откуда угодно: берём только даты и числа. */
function cleanDays(raw: unknown): UsageDays {
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
  const out: UsageDays = {};
  for (const [date, rows] of Object.entries((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !rows || typeof rows !== 'object') continue;
    const day: UsageDays[string] = Object.create(null);
    for (const [id, r] of Object.entries(rows as Record<string, Record<string, unknown> | null>)) {
      if (!r || !num(r.requests)) continue;
      day[id] = {
        name: String(r.name ?? id).slice(0, 200),
        requests: num(r.requests),
        tokensIn: num(r.tokensIn),
        tokensOut: num(r.tokensOut),
        ...(typeof r.cost === 'number' ? { cost: num(r.cost) } : {}),
        ...(r.approx === true ? { approx: true } : {}),
      };
    }
    out[date] = day;
  }
  return out;
}

export class CloudUsage extends UsageFile<Omit<CloudUsageRow, 'id'>> {
  private device: string = randomUUID();
  private others: Record<string, UsageDays> = {};
  private otherFile: string;

  constructor(dataDir: string) {
    super(dataDir, 'cloud-usage.json');
    this.otherFile = path.join(dataDir, 'cloud-usage-other.json');
  }

  async load() {
    await this.read();
    try {
      const v = JSON.parse(await fsp.readFile(this.otherFile, 'utf8'));
      if (typeof v.device === 'string') this.device = v.device;
      if (v.others && typeof v.others === 'object') this.others = v.others;
    } catch {
      // ещё ничего не переносили
    }
  }

  /** Расходы этого компьютера — в файл с чатами. */
  async share(): Promise<UsageShare> {
    await this.saveOthers();
    return { device: this.device, days: this.days };
  }

  /**
   * Расходы с другого компьютера. Храним отдельно от своих, целиком: принесли файл второй раз —
   * новый заменяет прежний, и ничего не считается дважды.
   */
  async take(raw: unknown): Promise<boolean> {
    const v = raw as Partial<UsageShare> | null;
    if (!v || typeof v.device !== 'string' || !/^[\w-]{8,64}$/.test(v.device) || v.device === this.device) return false;
    const days = cleanDays(v.days);
    const count = (d: UsageDays | undefined) => Object.values(d ?? {}).reduce((n, rows) => n + Object.values(rows).reduce((k, r) => k + r.requests, 0), 0);
    // Старый файл после нового: оставляем то, где больше
    if (count(days) <= count(this.others[v.device])) return false;
    this.others[v.device] = days;
    await this.saveOthers();
    return true;
  }

  private async saveOthers() {
    await fsp.writeFile(this.otherFile + '.tmp', JSON.stringify({ device: this.device, others: this.others }));
    await fsp.rename(this.otherFile + '.tmp', this.otherFile);
  }

  /** cost: undefined — цена неизвестна; approx — посчитана нами, а не сервисом. */
  add(id: string, name: string, tokensIn: number, tokensOut: number, cost: number | undefined, approx: boolean) {
    const r = this.row(Date.now(), id, { name, requests: 0, tokensIn: 0, tokensOut: 0 });
    r.requests++;
    r.tokensIn += tokensIn;
    r.tokensOut += tokensOut;
    if (cost !== undefined) r.cost = (r.cost ?? 0) + cost;
    if (approx) r.approx = true;
    this.save();
  }

  list(): CloudUsageDay[] {
    const days = new Map<string, Map<string, CloudUsageRow>>();
    for (const part of [this.days, ...Object.values(this.others)])
      for (const [date, rows] of Object.entries(part)) {
        const day = days.get(date) ?? new Map<string, CloudUsageRow>();
        days.set(date, day);
        for (const [id, r] of Object.entries(rows)) {
          const was = day.get(id);
          if (!was) day.set(id, { id, ...r });
          else {
            was.requests += r.requests;
            was.tokensIn += r.tokensIn;
            was.tokensOut += r.tokensOut;
            if (r.cost !== undefined) was.cost = (was.cost ?? 0) + r.cost;
            if (r.approx) was.approx = true;
          }
        }
      }
    return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => ({ date, models: [...rows.values()] }));
  }
}

export class LocalUsage extends UsageFile<Omit<LocalUsageRow, 'name'>> {
  constructor(dataDir: string) {
    super(dataDir, 'local-usage.json');
  }

  /** Первый запуск со статистикой: прошлые дни берём из сохранённых чатов. */
  async load(chats: Iterable<StoredChat>) {
    if (await this.read()) return;
    for (const c of chats) {
      if (spaceOf(c) !== 'local') continue;
      for (const m of c.messages ?? []) {
        for (const v of [m, ...(m.versions ?? [])]) {
          const s = v.stats;
          if (v.role !== 'assistant' || !s?.tokens) continue;
          const speed = s.tokensPerSecond > 0 ? s.tokensPerSecond : 0;
          this.put(v.createdAt || c.updatedAt, s.model ?? '', true, s.promptTokens ?? 0, s.tokens, speed ? (s.tokens / speed) * 1000 : 0);
        }
      }
    }
    this.save();
  }

  private put(t: number, model: string, answer: boolean, tokensIn: number, tokensOut: number, ms: number) {
    const r = this.row(t, model, { answers: 0, tokensIn: 0, tokensOut: 0, ms: 0 });
    if (answer) r.answers++;
    r.tokensIn += tokensIn;
    r.tokensOut += tokensOut;
    r.ms += Math.round(ms);
  }

  /** answer — это начало нового ответа, а не следующий шаг агента, название чата или пересказ. */
  add(model: string, answer: boolean, tokensIn: number, tokensOut: number, ms: number) {
    this.put(Date.now(), model, answer, tokensIn, tokensOut, ms);
    this.save();
  }

  list(): LocalUsageDay[] {
    return this.entries().map(([date, rows]) => ({ date, models: rows.map(([name, r]) => ({ name, ...r })) }));
  }
}

/** Смотрит, как идёт ответ llama-server, и по концу говорит, сколько он занял. */
export class StreamMeter {
  private tail = '';
  private pieces = 0;
  private first = 0;
  private last = 0;
  private decoder = new TextDecoder();

  push(chunk: Uint8Array) {
    const text = this.decoder.decode(chunk, { stream: true });
    this.pieces += text.split('"delta":{"').length - 1;
    this.last = Date.now();
    this.first ||= this.last;
    // Счётчики приходят в самом последнем кусочке — остальной текст не нужен
    this.tail = (this.tail + text).slice(-4000);
  }

  result(): { tokensIn: number; tokensOut: number; ms: number } | null {
    const m = /"timings":(\{[^{}]*\})/.exec(this.tail);
    if (m) {
      try {
        const t = JSON.parse(m[1]) as { prompt_n?: number; cache_n?: number; predicted_n?: number; predicted_ms?: number };
        return { tokensIn: (t.prompt_n ?? 0) + (t.cache_n ?? 0), tokensOut: t.predicted_n ?? 0, ms: t.predicted_ms ?? 0 };
      } catch {
        // неожиданный вид счётчиков — считаем по кусочкам
      }
    }
    // Ответ остановили: каждый кусочек — примерно один токен
    return this.pieces ? { tokensIn: 0, tokensOut: this.pieces, ms: this.last - this.first } : null;
  }
}
