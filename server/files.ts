/*
 * Панель справа: дерево рабочей папки, просмотр файла и «Изменения» — что агент поменял за весь чат.
 *
 * «Изменения» считаем по записям отката (data/undo): там лежит, каким файл был до каждого ответа.
 * Берём самое раннее состояние каждого файла и сравниваем с тем, что на диске сейчас.
 * Что поменяли команды (npm install и т.п.), здесь не видно.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Folders, norm, readManifest, resolveInside, turnDir, walkFiles } from './agent.ts';
import { diffText } from '../src/diff.ts';
import type { FileChange, FolderEntry, OpenedFile } from '../src/api/types.ts';

const MAX_ENTRIES = 1000;
const MAX_NAMES = 5000;
const MAX_TEXT = 1024 * 1024;
const MAX_DOC = 50 * 1024 * 1024;
const DOC = /\.(pdf|docx|xlsx|pptx)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i;

function rootOf(folders: Folders, folder: unknown): string {
  if (typeof folder !== 'string' || !folders.has(folder)) throw new Error('Папка не выбрана в Synapane.');
  const root = path.resolve(folder);
  if (!fs.existsSync(root)) throw new Error('Этой папки больше нет.');
  return root;
}

/** Файлы и папки одного уровня: вложенное окно попросит, когда папку раскроют. */
export async function listFolder(folders: Folders, folder: unknown, rel: unknown): Promise<{ entries: FolderEntry[]; more: number }> {
  const { full } = await resolveInside(rootOf(folders, folder), rel);
  const items = (await fsp.readdir(full, { withFileTypes: true }))
    .filter((d) => (d.isDirectory() || d.isFile()) && d.name !== '.git')
    .map((d) => ({ name: d.name, dir: d.isDirectory() }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'ru', { numeric: true }));
  return { entries: items.slice(0, MAX_ENTRIES), more: Math.max(0, items.length - MAX_ENTRIES) };
}

/** Все файлы папки со вложенными — для выбора через «@» в поле ввода. */
export async function folderFiles(folders: Folders, folder: unknown): Promise<string[]> {
  const out: string[] = [];
  for await (const f of walkFiles(rootOf(folders, folder))) if (out.push(f) >= MAX_NAMES) break;
  return out;
}

const isBinary = (b: Buffer) => b.subarray(0, 8192).includes(0);
/** Старые русские файлы бывают не в UTF-8, а в кодировке Windows. */
function decode(b: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1251').decode(b);
  }
}

export async function openFileText(folders: Folders, folder: unknown, rel: unknown): Promise<OpenedFile> {
  const { full } = await resolveInside(rootOf(folders, folder), rel);
  const st = await fsp.stat(full).catch(() => null);
  if (!st?.isFile()) return { kind: 'gone' };
  if (IMAGE.test(full)) return { kind: 'image' };
  if (DOC.test(full) && st.size <= MAX_DOC) return { kind: 'doc' };
  if (st.size > MAX_TEXT) return { kind: 'big' };
  const b = await fsp.readFile(full);
  return isBinary(b) ? { kind: 'binary' } : { kind: 'text', text: decode(b) };
}

// ---------- Изменения ----------

/** Судьба одного файла за чат: каким был и где лежит теперь. */
interface Track {
  full: string;
  movedFrom?: string;
  /** Прежнее содержимое записано. false — файл только перенесли. */
  known: boolean;
  existed: boolean;
  blob?: string;
}

async function tracks(root: string, turns: unknown): Promise<Track[]> {
  const dirs: { dir: string; at: number }[] = [];
  for (const t of new Set(Array.isArray(turns) ? turns : [])) {
    const dir = typeof t === 'string' ? turnDir(t) : null;
    const st = dir ? await fsp.stat(dir).catch(() => null) : null;
    if (dir && st) dirs.push({ dir, at: st.birthtimeMs });
  }
  dirs.sort((a, b) => a.at - b.at);

  const map = new Map<string, Track>();
  for (const { dir } of dirs) {
    for (const e of (await readManifest(dir))?.entries ?? []) {
      if (e.kind === 'file' && e.full) {
        const old = map.get(norm(e.full));
        if (old?.known) continue; // раньше уже записано, каким он был
        map.set(norm(e.full), {
          full: e.full,
          movedFrom: old?.movedFrom,
          known: true,
          existed: !!e.existed,
          blob: e.blob && path.join(dir, e.blob),
        });
      } else if (e.kind === 'move' && e.from && e.to) {
        const from = norm(e.from);
        // Переименовали папку — вместе с ней переехали и файлы внутри
        const inside = [...map].filter(([k]) => k === from || k.startsWith(from + path.sep));
        if (!map.has(from) && !map.has(norm(e.to))) map.set(norm(e.to), { full: e.to, movedFrom: e.from, known: false, existed: true });
        for (const [k, t] of inside) {
          const to = e.to + t.full.slice(e.from.length);
          // На новом месте уже был другой файл: тот считаем изменённым, а этот — удалённым
          if (map.has(norm(to))) continue;
          map.delete(k);
          const origin = t.movedFrom ?? t.full;
          const back = norm(origin) === norm(to);
          if (back && !t.known) continue;
          map.set(norm(to), { ...t, full: to, movedFrom: t.existed && !back ? origin : undefined });
        }
      }
    }
  }
  const outside = (p: string) => {
    const r = path.relative(root, p);
    return !r || r.startsWith('..') || path.isAbsolute(r);
  };
  return [...map.values()]
    .filter((t) => !outside(t.full) && !(t.movedFrom && outside(t.movedFrom)))
    // Перенос уже вернули — файл снова на прежнем месте
    .map((t) => (t.movedFrom && !fs.existsSync(t.full) && fs.existsSync(t.movedFrom) ? { ...t, full: t.movedFrom, movedFrom: undefined } : t));
}

async function describe(root: string, t: Track): Promise<FileChange | null> {
  const shown = (p: string) => path.relative(root, p).replace(/\\/g, '/');
  const st = await fsp.stat(t.full).catch(() => null);
  const base = { path: shown(t.full), ...(t.movedFrom ? { from: shown(t.movedFrom) } : {}), added: 0, removed: 0, hunks: [] };
  const moved = t.movedFrom ? { ...base, status: 'moved' as const } : null;
  if (st?.isDirectory() || !t.known) return st ? moved : null;
  if (!t.existed && !st) return null; // появился и пропал за время чата
  const status = !t.existed ? ('new' as const) : !st ? ('deleted' as const) : moved ? ('moved' as const) : ('edited' as const);
  if (st && st.size > MAX_TEXT) return { ...base, status, noText: true };
  const before = t.blob ? await fsp.readFile(t.blob).catch(() => null) : null;
  if (t.existed && !before) return null;
  const now = st ? await fsp.readFile(t.full) : null;
  if (before && now && before.equals(now)) return moved;
  if ((before && (before.length > MAX_TEXT || isBinary(before))) || (now && isBinary(now))) return { ...base, status, noText: true };
  const d = diffText(before ? decode(before) : '', now ? decode(now) : '');
  // Поменялись только концы строк — показывать нечего
  if (before && now && !d.added && !d.removed) return moved;
  return { ...base, status, ...d };
}

export async function folderChanges(folders: Folders, folder: unknown, turns: unknown): Promise<FileChange[]> {
  const root = rootOf(folders, folder);
  const out: FileChange[] = [];
  for (const t of await tracks(root, turns)) {
    const c = await describe(root, t).catch(() => null);
    if (c) out.push(c);
  }
  return out.sort((a, b) => a.path.localeCompare(b.path, 'ru', { numeric: true }));
}

/** Вернуть файл, каким он был до работы агента; без path — все файлы. */
export async function revertChanges(folders: Folders, folder: unknown, turns: unknown, only: unknown): Promise<{ restored: string[]; failed: string[] }> {
  const root = rootOf(folders, folder);
  const restored: string[] = [];
  const failed: string[] = [];
  for (const t of await tracks(root, turns)) {
    const c = await describe(root, t).catch(() => null);
    if (!c || (typeof only === 'string' && c.path !== only)) continue;
    try {
      const target = t.movedFrom ?? t.full;
      // Те же запреты, что и у агента: ссылки наружу и .git не трогаем
      for (const p of new Set([t.full, target])) await resolveInside(root, path.relative(root, p), { write: true });
      if (t.movedFrom && fs.existsSync(t.full)) {
        if (fs.existsSync(target)) throw new Error('место занято');
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.rename(t.full, target);
      }
      if (t.known && t.existed) {
        const data = await fsp.readFile(t.blob!);
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.writeFile(target, data);
      } else if (t.known) await fsp.unlink(target);
      restored.push(c.path);
    } catch {
      failed.push(c.path);
    }
  }
  return { restored, failed };
}
