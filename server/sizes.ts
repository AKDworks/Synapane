/*
 * Сколько у модели параметров, в миллиардах. OpenRouter отдельным полем этого не говорит, поэтому по порядку:
 * название («Gemma 4 31B»), описание, страница открытой модели на Hugging Face и число из её файлов.
 * Одно число из файлов ненадёжно: у сжатых моделей оно бывает вдвое меньше настоящего. Найденное лежит в data/model-sizes.json.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';

const HF = 'https://huggingface.co';
const RETRY_MS = 7 * 24 * 3600_000;
/** Hugging Face недоступен — список моделей не должен ждать его при каждом открытии. */
const PAUSE_MS = 10 * 60_000;

export interface SizeSource {
  id: string;
  name: string;
  description?: string;
  hugging_face_id?: string | null;
}

/** Что узнали о модели на Hugging Face. */
interface Facts {
  at: number;
  /** Число из файлов; packed — веса сжаты, и оно может врать. */
  count?: number;
  packed?: boolean;
  /** Число со страницы модели. */
  said?: number;
  /** На какой модели основана. */
  base?: string;
}

const UNIT: Record<string, number> = { b: 1, t: 1000 };
const NUM = '(\\d+(?:[.,]\\d+)?)[ -]?(B|T|billion|trillion)\\b\\**';
const value = (m: RegExpExecArray | null) => (m ? Number(m[1].replace(',', '.')) * UNIT[m[2][0].toLowerCase()] : undefined);

/** «Qwen4 35B A3B» → 35. «17B-16E» и «8x7B» — размер одной части, а не всей модели. */
export function sizeByName(s: string): number | undefined {
  return value(/(?:^|[-_ /])(\d+(?:\.\d+)?)(b|t)(?=$|[-_ :.(])(?![-_ ]\d+e\b)/i.exec(s));
}

/** Только «всего», а не активные: их у больших моделей в десятки раз меньше. */
const TOTAL = [`${NUM} (?:total|backbone)\\b`, `\\btotal (?:of )?(?:about |~)?${NUM}`, `out of (?:about |~)?${NUM}`, `total param\\w*\\**(?:</?\\w+>|[\\s|:~*])*${NUM}`, `param\\w*:?\\** *approximately ${NUM} total`];
const LOOSE = [`${NUM}[- ]param`, `(?:about |~|approximately )${NUM} param`];
const find = (text: string, list: string[]) => {
  for (const r of list) {
    const v = value(new RegExp(r, 'i').exec(text));
    if (v) return v;
  }
  return undefined;
};
export const sizeByText = (text: string, loose = false) => find(text, loose ? [...TOTAL, ...LOOSE] : TOTAL);

/** Слова и файлы не должны расходиться в разы: иначе нашли число про что-то другое. */
const agrees = (n: number | undefined, count?: number) => (n && (!count || (n / count > 0.45 && n / count < 2.5)) ? n : undefined);
const byName = (m: SizeSource) => sizeByName(m.hugging_face_id ?? '') ?? sizeByName(m.id) ?? sizeByName(m.name);

export class Sizes {
  private file: string;
  private facts: Record<string, Facts> = {};
  private loading?: Promise<void>;
  private busy?: Promise<void>;
  private tried = 0;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'model-sizes.json');
  }

  private load() {
    return (this.loading ??= fsp.readFile(this.file, 'utf8').then(
      (t) => {
        this.facts = JSON.parse(t);
      },
    ).catch(() => {}));
  }

  /** Узнать недостающее. Обращается только к открытым страницам моделей, ключ и чаты тут ни при чём. */
  async learn(models: SizeSource[]): Promise<void> {
    await this.load();
    if (Date.now() - this.tried < PAUSE_MS) return;
    const now = Date.now();
    const need = new Map<string, SizeSource>();
    for (const m of models) {
      const f = m.hugging_face_id ? this.facts[m.hugging_face_id] : undefined;
      if (m.hugging_face_id && !byName(m) && (!f || (!f.count && !f.said && now - f.at > RETRY_MS))) need.set(m.hugging_face_id, m);
    }
    if (!need.size) return;
    this.tried = now;
    const queue = [...need];
    const worker = async () => {
      for (let x = queue.shift(); x; x = queue.shift()) {
        const f = await this.ask(x[0], x[1]).catch(() => null);
        if (f) this.facts[x[0]] = f;
      }
    };
    this.busy = Promise.all(Array.from({ length: 8 }, worker)).then(async () => {
      const tmp = this.file + '.tmp';
      await fsp.writeFile(tmp, JSON.stringify(this.facts));
      await fsp.rename(tmp, this.file);
    }).catch(() => {});
    await this.busy;
  }

  private async ask(id: string, m: SizeSource): Promise<Facts | null> {
    const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(8000) });
    const r = await get(`${HF}/api/models/${id}?expand[]=safetensors&expand[]=cardData`);
    // Модель закрыта или убрана — не спрашиваем каждый раз; сбой связи — спросим снова
    if (!r.ok) return r.status < 500 && r.status !== 429 ? { at: Date.now() } : null;
    const j = (await r.json()) as { safetensors?: { total?: number; parameters?: Record<string, number> }; cardData?: { base_model?: string | string[] } };
    const f: Facts = { at: Date.now() };
    if (j.safetensors?.total) {
      f.count = Math.round(j.safetensors.total / 1e7) / 100;
      f.packed = Object.keys(j.safetensors.parameters ?? {}).some((k) => /^[IU][48]$/.test(k));
    }
    const base = j.cardData?.base_model;
    if (typeof base === 'string') f.base = base;
    if (!agrees(sizeByText(m.description ?? '', true), f.count)) {
      const page = await get(`${HF}/${id}/raw/main/README.md`);
      if (page.ok) f.said = agrees(sizeByText((await page.text()).slice(0, 200_000)), f.count);
    }
    return f;
  }

  /** Размеры по имени модели у OpenRouter. 0 — компания число не раскрывает; нет в списке — не знаем. */
  resolve(models: SizeSource[]): Map<string, number> {
    const told = new Map<string, number>();
    for (const m of models) {
      const hf = m.hugging_face_id;
      if (!hf || told.has(hf)) continue;
      const f = this.facts[hf];
      const n = byName(m) ?? agrees(sizeByText(m.description ?? '', true), f?.count) ?? f?.said;
      if (n) told.set(hf, n);
    }
    const open = (hf: string): number | undefined => {
      const f = this.facts[hf];
      const own = told.get(hf) ?? (f?.base ? told.get(f.base) : undefined);
      if (own || !f?.count) return own;
      // Новый выпуск той же модели: название продолжает прежнее, а файлы почти такого же размера
      let like = '';
      for (const k of told.keys()) if (hf.startsWith(k) && k.length > like.length && Math.abs((this.facts[k]?.count ?? 0) / f.count - 1) < 0.1) like = k;
      if (like) return told.get(like);
      // Последняя надежда — модель, на которой основана эта, сама новый выпуск
      if (f.base && f.base !== hf && this.facts[f.base]) return open(f.base);
      return f.packed ? undefined : f.count;
    };
    const out = new Map<string, number>();
    for (const m of models) {
      const n = m.hugging_face_id ? open(m.hugging_face_id) : (byName(m) ?? sizeByText(m.description ?? '', true) ?? (m.id.startsWith('openrouter/') || m.id.startsWith('~') ? undefined : 0));
      if (n !== undefined) out.set(m.id, n);
    }
    return out;
  }
}
