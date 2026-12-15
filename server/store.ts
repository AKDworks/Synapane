/*
 * Хранилище на диске: обычные JSON-файлы в папке data/.
 *   data/chats/<id>.json     — чаты
 *   data/projects/<id>.json  — проекты
 *   data/settings.json       — настройки
 * Всё держим ещё и в памяти, чтобы список и поиск работали мгновенно.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { withDefaults, type Project, type Settings, type StoredChat } from '../src/api/types.ts';

/** id попадает в имя файла — пускаем только безопасные символы. */
export const safeId = (id: string) => /^[\w-]{1,80}$/.test(id);

async function readJsonDir<T>(dir: string): Promise<T[]> {
  await fs.mkdir(dir, { recursive: true });
  const out: T[] = [];
  for (const f of await fs.readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      out.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')));
    } catch {
      // Повреждённый файл не должен ломать запуск — просто пропускаем
    }
  }
  return out;
}

/** Запись через временный файл: если компьютер выключится посреди записи, старый файл останется целым. */
async function writeJson(file: string, data: unknown) {
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(data, null, 1), 'utf8');
  await fs.rename(tmp, file);
}

export class Store {
  chats = new Map<string, StoredChat>();
  projects = new Map<string, Project>();
  settings!: Settings;
  private chatsDir: string;
  private projectsDir: string;
  private settingsFile: string;

  constructor(dataDir: string) {
    this.chatsDir = path.join(dataDir, 'chats');
    this.projectsDir = path.join(dataDir, 'projects');
    this.settingsFile = path.join(dataDir, 'settings.json');
  }

  async load() {
    for (const c of await readJsonDir<StoredChat>(this.chatsDir)) if (safeId(c.id)) this.chats.set(c.id, c);
    for (const p of await readJsonDir<Project>(this.projectsDir)) if (safeId(p.id)) this.projects.set(p.id, p);
    try {
      this.settings = withDefaults(JSON.parse(await fs.readFile(this.settingsFile, 'utf8')));
    } catch {
      this.settings = withDefaults(null);
    }
  }

  async saveChat(c: StoredChat) {
    this.chats.set(c.id, c);
    await writeJson(path.join(this.chatsDir, c.id + '.json'), c);
  }

  async deleteChat(id: string) {
    this.chats.delete(id);
    await fs.rm(path.join(this.chatsDir, id + '.json'), { force: true });
  }

  async deleteAllChats() {
    for (const id of [...this.chats.keys()]) await this.deleteChat(id);
  }

  async saveProject(p: Project) {
    this.projects.set(p.id, p);
    await writeJson(path.join(this.projectsDir, p.id + '.json'), p);
  }

  /** Чаты проекта остаются, но выходят из него. */
  async deleteProject(id: string) {
    this.projects.delete(id);
    await fs.rm(path.join(this.projectsDir, id + '.json'), { force: true });
    for (const c of this.chats.values()) {
      if (c.projectId !== id) continue;
      const { projectId: _, ...rest } = c;
      await this.saveChat(rest);
    }
  }

  async saveSettings(s: Settings) {
    this.settings = withDefaults(s);
    await writeJson(this.settingsFile, this.settings);
  }
}
