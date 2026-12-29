/*
 * Хранилище на диске: обычные JSON-файлы в папке data/.
 *   data/chats/<id>.json     — чаты
 *   data/chats/images/       — картинки из чатов; в самом чате только ссылка на файл
 *   data/projects/<id>.json  — проекты
 *   data/settings.json       — настройки
 * Всё держим ещё и в памяти, чтобы список и поиск работали мгновенно.
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { inSpace, spaceOf, withDefaults, type CloudChatCost, type Project, type Settings, type Space, type StoredChat } from '../src/api/types.ts';

/** id попадает в имя файла — пускаем только безопасные символы. */
export const safeId = (id: string) => /^[\w-]{1,80}$/.test(id);

async function readJsonDir<T>(dir: string): Promise<{ items: T[]; damaged: number }> {
  await fs.mkdir(dir, { recursive: true });
  const items: T[] = [];
  let damaged = 0;
  for (const f of await fs.readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      items.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
    } catch {
      // Повреждённый файл не должен ломать запуск — просто пропускаем
      damaged++;
    }
  }
  return { items, damaged };
}

/** Запись через временный файл: если компьютер выключится посреди записи, старый файл останется целым. */
async function writeJson(file: string, data: unknown) {
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(data, null, 1), 'utf8');
  await fs.rename(tmp, file);
}

// ---------- Картинки из чатов ----------

/** Так картинка записана в чате: /api/chat-images/<хеш>.png */
export const CHAT_IMAGES = '/api/chat-images/';
const IMAGE_NAME = /^[a-f0-9]{32}\.(png|jpg|webp|gif)$/;
export const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** Имя файла из ссылки; undefined — это не наша картинка. */
function imageName(url: string): string | undefined {
  const name = url.startsWith(CHAT_IMAGES) ? url.slice(CHAT_IMAGES.length) : '';
  return IMAGE_NAME.test(name) ? name : undefined;
}

/** Прикреплённые документы лежат рядом: data/chats/docs/<хеш>.pdf */
const DOC_TYPES = ['pdf', 'docx', 'xlsx', 'pptx'];
const DOC_NAME = new RegExp(`^[a-f0-9]{32}\\.(${DOC_TYPES.join('|')})$`);
const docNames = (c: StoredChat) => (c.messages ?? []).flatMap((m) => m.files ?? []).flatMap((f) => (f.doc && DOC_NAME.test(f.doc) ? [f.doc] : []));

const imageNames = (c: StoredChat) => (c.messages ?? []).flatMap((m) => m.images ?? []).flatMap((u) => imageName(u) ?? []);

export class Store {
  chats = new Map<string, StoredChat>();
  projects = new Map<string, Project>();
  settings!: Settings;
  private chatsDir: string;
  private imagesDir: string;
  private docsDir: string;
  private projectsDir: string;
  private settingsFile: string;
  /** Сколько стоили удалённые чаты: без названий и текста, только суммы по дням. */
  private goneFile: string;
  private gone: Record<string, Omit<CloudChatCost, 'id' | 'title'>[]> = {};

  constructor(dataDir: string) {
    this.chatsDir = path.join(dataDir, 'chats');
    this.imagesDir = path.join(this.chatsDir, 'images');
    this.docsDir = path.join(this.chatsDir, 'docs');
    this.projectsDir = path.join(dataDir, 'projects');
    this.settingsFile = path.join(dataDir, 'settings.json');
    this.goneFile = path.join(dataDir, 'deleted-costs.json');
  }

  async load() {
    const chats = await readJsonDir<StoredChat>(this.chatsDir);
    for (const c of chats.items) {
      if (!safeId(c.id)) continue;
      this.chats.set(c.id, c);
      try {
        // Чаты до 0.3.2 хранили картинки внутри себя — выносим их один раз
        const light = await this.withoutImages(c);
        if (light !== c) await this.saveChat(light);
      } catch {
        // не получилось записать (нет места) — чат остаётся как был
        this.chats.set(c.id, c);
      }
    }
    // Есть нечитаемый чат — ничего не убираем: картинки могут быть его
    if (!chats.damaged) await this.removeLostFiles();
    for (const p of (await readJsonDir<Project>(this.projectsDir)).items) if (safeId(p.id)) this.projects.set(p.id, p);
    try {
      this.settings = withDefaults(JSON.parse(await fs.readFile(this.settingsFile, 'utf8')));
    } catch {
      this.settings = withDefaults(null);
    }
    try {
      const gone = JSON.parse(await fs.readFile(this.goneFile, 'utf8'));
      if (gone && typeof gone === 'object') this.gone = gone;
    } catch {
      // платных чатов ещё не удаляли
    }
  }

  /** Сохраняет картинку файлом и возвращает ссылку на неё. Одинаковые картинки хранятся один раз. */
  async keepImage(src: string): Promise<string> {
    const head = /^data:image\/(png|jpeg|webp|gif);base64,/.exec(src.slice(0, 40));
    if (!head) return src;
    const b64 = src.slice(head[0].length);
    const data = Buffer.from(b64, 'base64');
    // Запись нестандартная, и точь-в-точь её не восстановить — оставляем картинку в чате
    if (!data.length || data.toString('base64') !== b64) return src;
    return CHAT_IMAGES + (await this.keepFile(this.imagesDir, data, head[1] === 'jpeg' ? 'jpg' : head[1]));
  }

  private async keepFile(dir: string, data: Buffer, ext: string): Promise<string> {
    const name = createHash('sha256').update(data).digest('hex').slice(0, 32) + '.' + ext;
    const file = path.join(dir, name);
    const size = await fs.stat(file).then((s) => s.size, () => -1);
    if (size !== data.length) {
      await fs.mkdir(dir, { recursive: true });
      const tmp = `${file}.${randomUUID()}.tmp`;
      // flush: из чата картинка сейчас исчезнет, поэтому файл должен точно лечь на диск
      await fs.writeFile(tmp, data, { flush: true });
      await fs.rename(tmp, file);
    }
    return name;
  }

  /** Прикреплённый документ целиком. */
  keepDoc(data: Buffer, ext: string) {
    if (!DOC_TYPES.includes(ext)) throw new Error('Такой документ не сохраняется.');
    return this.keepFile(this.docsDir, data, ext);
  }
  docFile(name: string): string | undefined {
    return DOC_NAME.test(name) ? path.join(this.docsDir, name) : undefined;
  }

  /** Файл картинки по имени из ссылки. */
  imageFile(name: string): string | undefined {
    return IMAGE_NAME.test(name) ? path.join(this.imagesDir, name) : undefined;
  }

  /** Ссылка → сама картинка (data URL): для модели и для экспорта. null — файла нет. */
  async inlineImage(url: string): Promise<string | null> {
    const name = imageName(url);
    if (!name) return url;
    try {
      const data = await fs.readFile(path.join(this.imagesDir, name));
      return `data:${IMAGE_MIME[name.split('.')[1]]};base64,${data.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private async mapImages(c: StoredChat, fn: (src: string) => Promise<string | null>): Promise<StoredChat> {
    let changed = false;
    const messages = [];
    for (const m of c.messages ?? []) {
      if (!m.images?.length) {
        messages.push(m);
        continue;
      }
      const images = [];
      for (const src of m.images) images.push((await fn(src)) ?? src);
      if (images.every((x, i) => x === m.images![i])) messages.push(m);
      else {
        changed = true;
        messages.push({ ...m, images });
      }
    }
    return changed ? { ...c, messages } : c;
  }

  private withoutImages = (c: StoredChat) => this.mapImages(c, (src) => this.keepImage(src));
  /** Чат целиком, с картинками внутри — для экспорта. */
  withImages = (c: StoredChat) => this.mapImages(c, (url) => this.inlineImage(url));

  /** Картинки и документы, которых больше нет ни в одном чате (сообщение изменили, чат не сохранился). */
  private async removeLostFiles() {
    for (const [dir, own, names] of [[this.imagesDir, IMAGE_NAME, imageNames], [this.docsDir, DOC_NAME, docNames]] as const) {
      const used = new Set([...this.chats.values()].flatMap(names));
      for (const f of await fs.readdir(dir).catch(() => []))
        if (f.endsWith('.tmp') || (own.test(f) && !used.has(f))) await fs.rm(path.join(dir, f), { force: true }).catch(() => {});
    }
  }

  /** Запись и удаление чатов — строго по очереди: иначе старая версия чата может лечь поверх новой. */
  private queue: Promise<unknown> = Promise.resolve();
  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const done = this.queue.then(job);
    this.queue = done.catch(() => {});
    return done;
  }

  saveChat(chat: StoredChat) {
    return this.inTurn(async () => {
      const c = await this.withoutImages(chat);
      this.chats.set(c.id, c);
      await writeJson(path.join(this.chatsDir, c.id + '.json'), c);
    });
  }

  deleteChat(id: string) {
    return this.inTurn(() => this.removeChat(id));
  }

  private async removeChat(id: string) {
    const gone = this.chats.get(id);
    this.chats.delete(id);
    const costs = gone ? this.costsOf(gone).filter((d) => d.cost) : [];
    if (costs.length) {
      this.gone[id] = costs.map(({ date, answers, cost }) => ({ date, answers, cost }));
      await writeJson(this.goneFile, this.gone).catch(() => {});
    }
    await fs.rm(path.join(this.chatsDir, id + '.json'), { force: true });
    if (!gone) return;
    // Картинки и документы чата удаляем вместе с ним, если их нет в других чатах
    for (const [dir, names] of [[this.imagesDir, imageNames], [this.docsDir, docNames]] as const) {
      const own = names(gone);
      if (!own.length) continue;
      const used = new Set([...this.chats.values()].flatMap(names));
      for (const n of own) if (!used.has(n)) await fs.rm(path.join(dir, n), { force: true });
    }
  }

  async deleteAllChats() {
    for (const id of [...this.chats.keys()]) await this.deleteChat(id);
  }

  async saveProject(p: Project) {
    this.projects.set(p.id, p);
    await writeJson(path.join(this.projectsDir, p.id + '.json'), p);
  }

  /** Чаты проекта остаются, но выходят из него. Проект виден и в другом режиме — там он остаётся. */
  async deleteProject(id: string, space: Space): Promise<{ gone: boolean }> {
    const p = this.projects.get(id);
    const other: Space = space === 'api' ? 'local' : 'api';
    const stays = !!p && inSpace(p, space) && inSpace(p, other);
    if (stays) await this.saveProject({ ...p, spaces: [other] });
    else {
      this.projects.delete(id);
      await fs.rm(path.join(this.projectsDir, id + '.json'), { force: true });
    }
    for (const c of this.chats.values()) {
      if (c.projectId !== id || (stays && spaceOf(c) !== space)) continue;
      const { projectId: _, ...rest } = c;
      await this.saveChat(rest);
    }
    return { gone: !stays };
  }

  /** Сколько потрачено на каждый чат по API, по дням ответов. */
  chatCosts(): CloudChatCost[] {
    return [
      ...[...this.chats.values()].flatMap((c) => this.costsOf(c)),
      // Чат могли вернуть из файла — тогда он снова в общем списке
      ...Object.entries(this.gone).flatMap(([id, days]) => (this.chats.has(id) ? [] : days.map((d) => ({ ...d, id, title: '', deleted: true })))),
    ];
  }

  private costsOf(c: StoredChat): CloudChatCost[] {
    const days = new Map<string, CloudChatCost>();
    if (spaceOf(c) === 'api')
      for (const m of c.messages ?? [])
        // «Повторить ответ» тоже стоил денег: считаем все варианты
        for (const v of [m, ...(m.versions ?? [])]) {
          if (v.role !== 'assistant' || !v.stats) continue;
          const date = new Date(v.createdAt || c.updatedAt).toLocaleDateString('sv-SE');
          const d = days.get(date) ?? { id: c.id, title: c.title, date, answers: 0, cost: 0 };
          d.answers++;
          d.cost += v.stats.cost ?? 0;
          days.set(date, d);
        }
    return [...days.values()];
  }

  async saveSettings(s: Settings) {
    this.settings = withDefaults(s);
    await writeJson(this.settingsFile, this.settings);
  }
}
