/*
 * Рабочая папка (режим агента): модель сама читает и пишет файлы — но только внутри папки,
 * которую пользователь выбрал в окне Windows «Выбор папки».
 *
 * Защита:
 *  - работаем только с папками из списка выбранных (data/agent-folders.json);
 *  - пути — только относительные, без «..», без «C:\», без «:» (скрытые потоки NTFS) и имён вроде CON/NUL;
 *  - ссылки и junction-папки, ведущие наружу, не пускаем (сверяем настоящий путь на диске);
 *  - размеры ограничены, в .git не пишем.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import os from 'node:os';
import type { ToolResult } from '../src/api/types.ts';
import { readOutput, runCommand, stopCommand } from './terminal.ts';
import { DocError, makeDocx, makePdf, makePresentation, makeXlsx } from './documents.ts';

const MAX_READ_BYTES = 1024 * 1024;
/** Сколько текста файла отдать модели за раз: контекст маленький (~16 тыс. токенов). */
const MAX_READ_CHARS = 16_000;
const MAX_WRITE_BYTES = 512 * 1024;
const MAX_LIST = 300;
const MAX_DEPTH = 4;
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.next', '.cache', 'dist', 'build']);
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const WIN = process.platform === 'win32';
export const norm = (p: string) => (WIN ? p.toLowerCase() : p);

class ToolError extends Error {}

// ---------- Список выбранных папок ----------

export class Folders {
  private file: string;
  private dataDir: string;
  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'agent-folders.json');
  }

  private read(): string[] {
    try {
      const v = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  /** Недавние папки, которые ещё существуют. */
  list(): string[] {
    return this.read().filter((p) => fs.existsSync(p) && fs.statSync(p).isDirectory());
  }

  has(p: string): boolean {
    return this.read().some((x) => norm(x) === norm(path.resolve(p)));
  }

  /** Проверяет, что папку можно отдать модели, и запоминает её. Ошибка — понятным текстом. */
  add(p: string) {
    const full = path.resolve(p);
    if (path.parse(full).root === full) throw new Error('Выберите папку, а не целый диск.');
    const forbidden = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], this.dataDir]
      .filter((x): x is string => !!x)
      .map((x) => norm(path.resolve(x)));
    const f = norm(full);
    if (forbidden.some((x) => f === x || f.startsWith(x + path.sep))) throw new Error('Эту папку отдавать модели нельзя — выберите другую.');
    const next = [full, ...this.read().filter((x) => norm(x) !== f)].slice(0, 12);
    fs.writeFileSync(this.file, JSON.stringify(next, null, 1));
  }
}

// ---------- «Начать с нуля»: новая пустая папка ----------

let docsDir: string | null = null;
/** Папка «Документы» (может быть перенесена, например, в OneDrive — спрашиваем у Windows). */
function documentsDir(): string {
  if (docsDir) return docsDir;
  try {
    if (WIN)
      docsDir = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Environment]::GetFolderPath('MyDocuments'))))"],
        { windowsHide: true, encoding: 'utf8', timeout: 15_000 }).trim();
    if (docsDir) docsDir = Buffer.from(docsDir, 'base64').toString('utf8');
  } catch {
    docsDir = null;
  }
  if (!docsDir || !fs.existsSync(docsDir)) docsDir = fs.existsSync(path.join(os.homedir(), 'Documents')) ? path.join(os.homedir(), 'Documents') : os.homedir();
  return docsDir;
}

/** Создаёт Документы\Synapane\<имя> (с номером, если такая уже есть) и запоминает её. */
export function newFolder(folders: Folders, rawName: unknown): string {
  let name = (typeof rawName === 'string' ? rawName : '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (!name || RESERVED.test(name)) name = 'Новый проект';
  name = name.slice(0, 80);
  const base = path.join(documentsDir(), 'Synapane');
  let dir = path.join(base, name);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(base, `${name} ${i}`);
  fs.mkdirSync(dir, { recursive: true });
  folders.add(dir);
  return dir;
}

/** Куда кладутся документы из обычного чата (без проекта): Документы\Synapane\Файлы. */
export function docsFolder(folders: Folders): string {
  const dir = path.join(documentsDir(), 'Synapane', 'Файлы');
  fs.mkdirSync(dir, { recursive: true });
  if (!folders.has(dir)) folders.add(dir);
  return dir;
}

// ---------- Окно «Выбор папки» ----------

/**
 * Современное окно выбора папки Windows (как в Проводнике), через PowerShell.
 * Окно-владелец поверх всех, чтобы выбор не спрятался за окном Synapane.
 * Путь возвращаем в base64 (UTF-8) — так русские буквы доходят без искажений.
 */
const PICK_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SynapanePicker {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct FilterSpec { [MarshalAs(UnmanagedType.LPWStr)] public string Name; [MarshalAs(UnmanagedType.LPWStr)] public string Spec; }
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialogCls {}
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(uint n, [MarshalAs(UnmanagedType.LPArray)] FilterSpec[] spec);
    void SetFileTypeIndex(uint i);
    void GetFileTypeIndex(out uint i);
    void Advise(IntPtr sink, out uint cookie);
    void Unadvise(uint cookie);
    void SetOptions(uint fos);
    void GetOptions(out uint fos);
    void SetDefaultFolder(IShellItem si);
    void SetFolder(IShellItem si);
    void GetFolder(out IShellItem si);
    void GetCurrentSelection(out IShellItem si);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName(out IntPtr name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void GetResult(out IShellItem si);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem si);
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem si);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  public static string Pick(IntPtr owner, string start, string mode, string title, string ok, string filterName, string filterSpec) {
    var d = (IFileDialog)new FileOpenDialogCls();
    if (mode == "file") {
      d.SetOptions(0x40 | 0x800 | 0x1000); // только файловая система, путь и файл должны существовать
      if (!string.IsNullOrEmpty(filterSpec)) {
        d.SetFileTypes(1, new[] { new FilterSpec { Name = filterName, Spec = filterSpec } });
      }
    } else {
      d.SetOptions(0x20 | 0x40 | 0x800); // папки, только файловая система, путь должен существовать
    }
    d.SetTitle(title);
    d.SetOkButtonLabel(ok);
    if (!string.IsNullOrEmpty(start)) {
      try { IShellItem si; SHCreateItemFromParsingName(start, IntPtr.Zero, typeof(IShellItem).GUID, out si); d.SetFolder(si); } catch {}
    }
    int hr = d.Show(owner);
    if (hr != 0) return null;
    IShellItem res; d.GetResult(out res);
    string p; res.GetDisplayName(0x80058000, out p);
    return p;
  }
}
'@
$form = New-Object System.Windows.Forms.Form
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.FormBorderStyle = 'None'
$form.Opacity = 0
$form.StartPosition = 'CenterScreen'
$form.Size = New-Object System.Drawing.Size(1, 1)
$form.Show()
# Нажатие Alt снимает запрет Windows выводить окно на передний план из фонового процесса
[SynapanePicker]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
[SynapanePicker]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[void][SynapanePicker]::SetForegroundWindow($form.Handle)
$p = [SynapanePicker]::Pick($form.Handle, $env:SYNAPANE_START, $env:SYNAPANE_PICK_MODE, $env:SYNAPANE_PICK_TITLE, $env:SYNAPANE_PICK_OK, $env:SYNAPANE_PICK_FILTER_NAME, $env:SYNAPANE_PICK_FILTER)
$form.Close()
if ($p) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($p))) }
`;

let picking: Promise<string | null> | null = null;

interface PickOptions {
  mode: 'folder' | 'file';
  title: string;
  ok: string;
  /** Для файлов: подпись и маска, например «Модели GGUF» и «*.gguf». */
  filter?: { name: string; spec: string };
}

/** Окно Windows «Выбор папки / файла». Пока оно открыто, повторный вызов ждёт тот же результат. */
function pick(start: string | undefined, o: PickOptions): Promise<string | null> {
  if (picking) return picking;
  // Начинать можно только с папки: для файла открываем папку, где он лежит
  if (start && fs.existsSync(start) && !fs.statSync(start).isDirectory()) start = path.dirname(start);
  picking = new Promise<string | null>((resolve, reject) => {
    if (!WIN) return reject(new Error('Окно выбора пока есть только в Windows.'));
    const p = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PICK_SCRIPT, 'utf16le').toString('base64')],
      {
        windowsHide: true,
        env: {
          ...process.env,
          SYNAPANE_START: start ?? '',
          SYNAPANE_PICK_MODE: o.mode,
          SYNAPANE_PICK_TITLE: o.title,
          SYNAPANE_PICK_OK: o.ok,
          SYNAPANE_PICK_FILTER_NAME: o.filter?.name ?? '',
          SYNAPANE_PICK_FILTER: o.filter?.spec ?? '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let err = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (err += b));
    p.on('error', reject);
    p.on('exit', (code) => {
      if (code !== 0) return reject(new Error('Окно выбора не открылось: ' + err.trim().slice(0, 300)));
      const b64 = out.trim();
      resolve(b64 ? Buffer.from(b64, 'base64').toString('utf8') : null);
    });
  }).finally(() => (picking = null));
  return picking;
}

/** Окно выбора рабочей папки. */
export function pickFolder(start?: string): Promise<string | null> {
  return pick(start, { mode: 'folder', title: 'Рабочая папка для Synapane', ok: 'Выбрать папку' });
}

/** Окно выбора файла (llama-server.exe или модель .gguf) — для первоначальной настройки. */
export function pickFile(start: string | undefined, kind: 'server' | 'model'): Promise<string | null> {
  return kind === 'server'
    ? pick(start, { mode: 'file', title: 'Где лежит llama-server.exe', ok: 'Выбрать', filter: { name: 'llama-server', spec: 'llama-server*.exe' } })
    : pick(start, { mode: 'file', title: 'Файл модели', ok: 'Выбрать', filter: { name: 'Модели GGUF', spec: '*.gguf' } });
}

// ---------- Пути внутри папки ----------

/** Превращает путь от модели в полный путь внутри root — или объясняет, почему нельзя. */
export async function resolveInside(root: string, rel: unknown, opts: { write?: boolean } = {}): Promise<{ full: string; shown: string }> {
  if (rel === undefined || rel === null || rel === '') rel = '.';
  if (typeof rel !== 'string') throw new ToolError('path должен быть строкой — путь внутри рабочей папки, например "index.html".');
  const r = rel.trim().replace(/\\/g, '/');
  if (path.isAbsolute(r) || /^[a-z]:/i.test(r) || r.startsWith('/'))
    throw new ToolError(`Путь «${rel}» — полный. Пиши путь относительно рабочей папки, например "index.html" или "css/style.css".`);
  const segs = r.split('/').filter((s) => s && s !== '.');
  for (const s of segs) {
    if (s === '..') throw new ToolError('Выходить за пределы рабочей папки («..») нельзя.');
    if (/[<>:"|?*\x00-\x1f]/.test(s) || RESERVED.test(s) || /[. ]$/.test(s))
      throw new ToolError(`Недопустимое имя «${s}».`);
    if (opts.write && s.toLowerCase() === '.git') throw new ToolError('Внутри .git ничего менять нельзя.');
  }
  const full = path.resolve(root, ...segs);
  const relCheck = path.relative(root, full);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) throw new ToolError('Выходить за пределы рабочей папки нельзя.');
  // Ссылки (symlink/junction): настоящий путь ближайшей существующей части должен остаться внутри папки
  const realRoot = norm(await fsp.realpath(root));
  let probe = full;
  while (!fs.existsSync(probe) && probe !== root) probe = path.dirname(probe);
  const real = norm(await fsp.realpath(probe));
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new ToolError('Этот путь — ссылка за пределы рабочей папки. Так нельзя.');
  return { full, shown: segs.join('/') || '.' };
}

const countLines = (t: string) => (t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0);
const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10;
  const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many;
};
const linesWord = (n: number) => `${n} ${plural(n, 'строка', 'строки', 'строк')}`;

async function readText(full: string, shown: string): Promise<string> {
  let st: fs.Stats;
  try {
    st = await fsp.stat(full);
  } catch {
    throw new ToolError(`Файла «${shown}» нет. Посмотри, что есть в папке (list_files).`);
  }
  if (st.isDirectory()) throw new ToolError(`«${shown}» — это папка, а не файл.`);
  if (st.size > MAX_READ_BYTES) throw new ToolError(`Файл «${shown}» слишком большой (${Math.round(st.size / 1024)} КБ).`);
  const buf = await fsp.readFile(full);
  if (buf.subarray(0, 8192).includes(0)) throw new ToolError(`«${shown}» — не текстовый файл.`);
  return buf.toString('utf8');
}

// ---------- Инструменты ----------

type Args = Record<string, unknown>;

async function listFiles(root: string, a: Args): Promise<ToolResult> {
  const { full, shown } = await resolveInside(root, a.path);
  if (!fs.existsSync(full)) throw new ToolError(`Папки «${shown}» нет.`);
  if (!(await fsp.stat(full)).isDirectory()) throw new ToolError(`«${shown}» — файл, а не папка.`);
  const out: string[] = [];
  let cut = false;
  const walk = async (dir: string, prefix: string, depth: number) => {
    const items = (await fsp.readdir(dir, { withFileTypes: true })).sort(
      (x, y) => Number(y.isDirectory()) - Number(x.isDirectory()) || x.name.localeCompare(y.name),
    );
    for (const it of items) {
      if (out.length >= MAX_LIST) {
        cut = true;
        return;
      }
      const rel = prefix + it.name;
      if (it.isSymbolicLink()) continue;
      if (it.isDirectory()) {
        if (SKIP_DIRS.has(it.name)) {
          out.push(rel + '/ (пропущено)');
          continue;
        }
        out.push(rel + '/');
        if (depth < MAX_DEPTH) await walk(path.join(dir, it.name), rel + '/', depth + 1);
      } else if (it.isFile()) {
        const size = (await fsp.stat(path.join(dir, it.name))).size;
        out.push(`${rel} (${size < 1024 ? size + ' Б' : Math.round(size / 1024) + ' КБ'})`);
      }
    }
  };
  await walk(full, '', 1);
  const head = shown === '.' ? 'Рабочая папка' : `Папка ${shown}`;
  const body = out.length ? out.join('\n') : '(пусто)';
  return { ok: true, output: `${head}:\n${body}${cut ? `\n…показаны первые ${MAX_LIST}` : ''}`, info: { entries: out.length } };
}

/** Файлы папки со всеми вложенными, пути через «/». Чужое (node_modules, .git…) и ссылки пропускаем. */
export async function* walkFiles(dir: string, signal?: AbortSignal, prefix = ''): AsyncGenerator<string> {
  const items = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  // Сначала файлы самой папки, потом вложенные: ближнее важнее
  items.sort((x, y) => Number(x.isDirectory()) - Number(y.isDirectory()) || x.name.localeCompare(y.name));
  for (const it of items) {
    if (signal?.aborted) return;
    if (it.isFile()) yield prefix + it.name;
    else if (it.isDirectory() && !SKIP_DIRS.has(it.name)) yield* walkFiles(path.join(dir, it.name), signal, prefix + it.name + '/');
  }
}

const MAX_FOUND = 80;
const MAX_FOUND_IN_FILE = 10;
const MAX_FOUND_LINE = 200;
const SEARCH_MS = 15_000;

/** Поиск текста внутри файлов: без учёта регистра, несколько вариантов через «|». */
async function searchFiles(root: string, a: Args, ctx: ToolContext): Promise<ToolResult> {
  const query = String(a.query ?? '').trim();
  if (!query) throw new ToolError('Нужен query — текст, который ищем.');
  const { full, shown } = await resolveInside(root, a.path);
  const st = await fsp.stat(full).catch(() => null);
  if (!st) throw new ToolError(`«${shown}» нет. Посмотри, что есть в папке (list_files).`);
  const ext = String(a.ext ?? '').toLowerCase().split(/[,\s]+/).map((x) => x.replace(/^\*?\.?/, '')).filter(Boolean);
  const words = query.toLowerCase().split('|').map((x) => x.trim()).filter(Boolean);
  if (!words.length) words.push(query.toLowerCase());
  const has = (t: string) => {
    const low = t.toLowerCase();
    return words.some((w) => low.includes(w));
  };
  const until = Date.now() + SEARCH_MS;
  const names: string[] = [];
  const out: string[] = [];
  let found = 0;
  let files = 0;
  let cut = false;
  const prefix = shown === '.' ? '' : shown + '/';
  const list = st.isFile() ? [''] : walkFiles(full, ctx.signal);
  for await (const rel of list) {
    if (ctx.signal?.aborted) break;
    if (found >= MAX_FOUND || Date.now() > until) {
      cut = true;
      break;
    }
    const file = rel ? path.join(full, rel) : full;
    const name = rel ? prefix + rel : shown;
    if (rel && ext.length && !ext.some((x) => name.toLowerCase().endsWith('.' + x))) continue;
    if (rel && names.length < 20 && has(path.basename(rel))) names.push(name);
    const size = (await fsp.stat(file).catch(() => null))?.size ?? 0;
    if (!size || size > MAX_READ_BYTES) continue;
    const buf = await fsp.readFile(file).catch(() => null);
    if (!buf || buf.subarray(0, 8192).includes(0)) continue;
    const text = buf.toString('utf8');
    if (!has(text)) continue;
    files++;
    let here = 0;
    for (const [i, line] of text.split('\n').entries()) {
      if (!has(line)) continue;
      found++;
      if (++here > MAX_FOUND_IN_FILE) continue;
      const one = line.trim();
      // Длинная строка (сжатый код) — кусок вокруг найденного
      const at = one.length > MAX_FOUND_LINE ? Math.max(0, Math.min(...words.map((w) => one.toLowerCase().indexOf(w)).filter((x) => x >= 0)) - 60) : 0;
      out.push(`${name}:${i + 1}: ${at ? '…' : ''}${one.slice(at, at + MAX_FOUND_LINE)}${one.length > at + MAX_FOUND_LINE ? '…' : ''}`);
    }
    if (here > MAX_FOUND_IN_FILE) out.push(`${name}: …ещё ${here - MAX_FOUND_IN_FILE}`);
  }
  const head = found
    ? `Найдено: ${found} ${plural(found, 'строка', 'строки', 'строк')} в ${files} ${plural(files, 'файле', 'файлах', 'файлах')}${cut ? ' (показана часть, уточни запрос или папку)' : ''}.`
    : `Внутри файлов «${query}» не нашлось${cut ? ' (успел посмотреть не все, укажи подпапку)' : ''}.`;
  return {
    ok: true,
    output: [head, ...out, ...(names.length ? ['Подходят по имени: ' + names.join(', ')] : [])].join('\n'),
    info: { entries: found },
  };
}

async function readFile(root: string, a: Args): Promise<ToolResult> {
  const { full, shown } = await resolveInside(root, a.path);
  const text = (await readText(full, shown)).replace(/\r\n/g, '\n');
  const total = countLines(text);
  // Перевод строки в конце файла — не ещё одна строка
  const lines = text.split('\n').slice(0, Math.max(1, total));
  const from = Math.min(Math.max(1, Math.floor(Number(a.offset) || 1)), Math.max(1, total));
  const limit = Math.max(1, Math.floor(Number(a.limit) || total || 1));
  let chunk = lines.slice(from - 1, from - 1 + limit);
  let body = chunk.join('\n');
  if (body.length > MAX_READ_CHARS) {
    // Обрезаем по целым строкам
    let size = 0;
    let n = 0;
    while (n < chunk.length && size + chunk[n].length + 1 <= MAX_READ_CHARS) size += chunk[n++].length + 1;
    chunk = chunk.slice(0, Math.max(1, n));
    body = chunk.join('\n');
  }
  const to = from + chunk.length - 1;
  const partial = from > 1 || to < total;
  const head = partial ? `${shown} — строки ${from}–${to} из ${total}:` : `${shown} (${linesWord(total)}):`;
  const tail = to < total ? `\n…дальше: read_file с offset=${to + 1}` : '';
  return { ok: true, output: `${head}\n${body}${tail}`, info: { lines: total, ...(partial ? { from, to } : {}) } };
}

async function writeFile(root: string, a: Args, ctx: ToolContext): Promise<ToolResult> {
  const { full, shown } = await resolveInside(root, a.path, { write: true });
  if (shown === '.') throw new ToolError('Нужно имя файла в path.');
  if (typeof a.content !== 'string') throw new ToolError('content должен быть строкой — полный текст файла.');
  notHidden(a.content);
  if (Buffer.byteLength(a.content) > MAX_WRITE_BYTES) throw new ToolError('Файл слишком большой (больше 512 КБ).');
  const existed = fs.existsSync(full);
  if (existed && (await fsp.stat(full)).isDirectory()) throw new ToolError(`«${shown}» — это папка.`);
  await remember(ctx, full, shown);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, a.content, 'utf8');
  const lines = countLines(a.content);
  return {
    ok: true,
    output: `${existed ? 'Перезаписан' : 'Создан'} ${shown} (${linesWord(lines)}).`,
    info: { lines, created: !existed },
  };
}

/** Старые тексты в истории скрыты пометкой; модель, бывает, присылает саму пометку вместо текста — в файл её не пускаем. */
function notHidden(text: string) {
  if (/^\s*\([^()\n]*(?:текст скрыт|скрыто)[^()\n]*\)\s*$/.test(text))
    throw new ToolError('Это пометка из истории, а не текст файла. Файл не изменён. Прочитай его (read_file) и пришли настоящий текст.');
}

async function editFile(root: string, a: Args, ctx: ToolContext): Promise<ToolResult> {
  const { full, shown } = await resolveInside(root, a.path, { write: true });
  if (typeof a.old_text !== 'string' || !a.old_text) throw new ToolError('old_text — обязательный кусок текста, который надо заменить.');
  if (typeof a.new_text !== 'string') throw new ToolError('new_text должен быть строкой (может быть пустой).');
  notHidden(a.new_text);
  const text = await readText(full, shown);
  let oldT = a.old_text;
  let newT = a.new_text;
  // Файл с переводами строк Windows (\r\n), а модель пишет \n — подстраиваемся
  if (!text.includes(oldT) && text.includes('\r\n')) {
    oldT = oldT.replace(/\r?\n/g, '\r\n');
    newT = newT.replace(/\r?\n/g, '\r\n');
  }
  const count = text.split(oldT).length - 1;
  if (count === 0)
    throw new ToolError(`old_text не найден в ${shown}. Перечитай файл (read_file) и скопируй кусок дословно, с теми же отступами.`);
  if (count > 1 && a.replace_all !== true)
    throw new ToolError(`old_text встречается в ${shown} ${count} раз. Добавь соседние строки, чтобы кусок был один, или передай replace_all: true.`);
  const next = a.replace_all === true ? text.split(oldT).join(newT) : text.replace(oldT, () => newT);
  if (Buffer.byteLength(next) > MAX_WRITE_BYTES) throw new ToolError('После правки файл стал слишком большим (больше 512 КБ).');
  await remember(ctx, full, shown);
  await fsp.writeFile(full, next, 'utf8');
  const n = a.replace_all === true ? count : 1;
  return {
    ok: true,
    output: `Изменён ${shown}: ${n} ${plural(n, 'замена', 'замены', 'замен')}, теперь ${linesWord(countLines(next))}.`,
    info: { replaced: n, lines: countLines(next) },
  };
}

async function deleteFile(root: string, a: Args, ctx: ToolContext): Promise<ToolResult> {
  const { full, shown } = await resolveInside(root, a.path, { write: true });
  if (shown === '.') throw new ToolError('Нужно имя файла в path.');
  if (!fs.existsSync(full)) throw new ToolError(`Файла «${shown}» нет.`);
  if ((await fsp.stat(full)).isDirectory())
    throw new ToolError(`«${shown}» — папка. Удалить папку можно командой run_command: Remove-Item -Recurse "${shown}".`);
  await remember(ctx, full, shown);
  await fsp.unlink(full);
  return { ok: true, output: `Удалён ${shown}.` };
}

async function moveFile(root: string, a: Args, ctx: ToolContext): Promise<ToolResult> {
  const from = await resolveInside(root, a.from, { write: true });
  const to = await resolveInside(root, a.to, { write: true });
  if (from.shown === '.' || to.shown === '.') throw new ToolError('Нужны from и to — пути к файлу или папке.');
  if (!fs.existsSync(from.full)) throw new ToolError(`«${from.shown}» нет.`);
  if (fs.existsSync(to.full)) throw new ToolError(`«${to.shown}» уже есть — выбери другое имя или сначала удали его.`);
  await fsp.mkdir(path.dirname(to.full), { recursive: true });
  await rememberMove(ctx, from, to);
  await fsp.rename(from.full, to.full);
  return { ok: true, output: `${from.shown} → ${to.shown}` };
}

/** Терминал: команда PowerShell в рабочей папке (или в её подпапке cwd). */
async function runCommandTool(root: string, a: Args, ctx: ToolContext): Promise<ToolResult> {
  if (typeof a.command !== 'string' || !a.command.trim()) throw new ToolError('command — текст команды, например "npm install".');
  const { full: cwd } = await resolveInside(root, a.cwd);
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new ToolError(`Папки «${String(a.cwd)}» нет.`);
  const r = await runCommand(root, cwd, a.command, {
    background: a.background === true,
    timeoutS: typeof a.timeout === 'number' ? a.timeout : undefined,
    signal: ctx.signal,
  });
  return {
    ok: r.ok,
    output: r.output || (r.ok ? '(готово, без вывода)' : '(ошибка, без вывода)'),
    info: { exitCode: r.exitCode, url: r.url, processId: r.processId },
  };
}

async function readOutputTool(root: string, a: Args): Promise<ToolResult> {
  const r = readOutput(root, String(a.id ?? ''));
  return { ok: r.ok, output: r.output, info: { url: r.url, processId: r.processId } };
}

async function stopCommandTool(root: string, a: Args): Promise<ToolResult> {
  const r = stopCommand(root, String(a.id ?? ''));
  return { ok: r.ok, output: r.output, info: { processId: r.processId } };
}

// ---------- Документы: презентация, Word/PDF, Excel ----------

/** Путь будущего документа: имя из path или из заголовка, расширение — нужное. */
async function docTarget(root: string, a: Args, ext: string, fallback: string) {
  let name = typeof a.path === 'string' && a.path.trim() ? a.path.trim() : `${String(a.title ?? fallback).trim() || fallback}`;
  name = name.replace(/[<>:"|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name.toLowerCase().endsWith('.' + ext)) name = name.replace(/\.(pptx|docx|xlsx|pdf)$/i, '') + '.' + ext;
  return resolveInside(root, name, { write: true });
}

async function writeDoc(root: string, a: Args, ctx: ToolContext, ext: string, fallback: string, make: (file: string) => Promise<string>): Promise<ToolResult> {
  const { full, shown } = await docTarget(root, a, ext, fallback);
  const existed = fs.existsSync(full);
  await remember(ctx, full, shown);
  try {
    const what = await make(full);
    return { ok: true, output: `${existed ? 'Перезаписан' : 'Создан'} ${shown} (${what}).`, info: { file: shown, folder: root, created: !existed } };
  } catch (e) {
    if (e instanceof DocError) throw new ToolError(e.message);
    if ((e as NodeJS.ErrnoException).code === 'EBUSY' || (e as NodeJS.ErrnoException).code === 'EPERM')
      throw new ToolError(`Файл «${shown}» открыт в другой программе — закрой его или выбери другое имя.`);
    throw e;
  }
}

const makePresentationTool = (root: string, a: Args, ctx: ToolContext) =>
  writeDoc(root, a, ctx, 'pptx', 'Презентация', async (f) => {
    const r = await makePresentation(f, a);
    return `${r.slides} ${plural(r.slides, 'слайд', 'слайда', 'слайдов')}`;
  });
const makeDocumentTool = (root: string, a: Args, ctx: ToolContext) => {
  const pdf = String(a.format ?? '').toLowerCase() === 'pdf' || /\.pdf$/i.test(String(a.path ?? ''));
  return writeDoc(root, a, ctx, pdf ? 'pdf' : 'docx', 'Документ', async (f) => {
    const r = pdf ? await makePdf(f, a) : await makeDocx(f, a);
    return `${r.blocks} ${plural(r.blocks, 'блок', 'блока', 'блоков')}`;
  });
};
const makeSpreadsheetTool = (root: string, a: Args, ctx: ToolContext) =>
  writeDoc(root, a, ctx, 'xlsx', 'Таблица', async (f) => {
    const r = await makeXlsx(f, a);
    return `${r.sheets} ${plural(r.sheets, 'лист', 'листа', 'листов')}, ${r.rows} ${plural(r.rows, 'строка', 'строки', 'строк')}`;
  });

const TOOLS: Record<string, (root: string, a: Args, ctx: ToolContext) => Promise<ToolResult>> = {
  make_presentation: makePresentationTool,
  make_document: makeDocumentTool,
  make_spreadsheet: makeSpreadsheetTool,
  list_files: listFiles,
  read_file: readFile,
  search_files: searchFiles,
  write_file: writeFile,
  edit_file: editFile,
  delete_file: deleteFile,
  move_file: moveFile,
  run_command: runCommandTool,
  read_output: readOutputTool,
  stop_command: stopCommandTool,
};

// ---------- Откат: как было до изменений одного ответа модели ----------
/*
 * Перед каждой записью, правкой, удалением и переносом запоминаем прежнее состояние файла
 * (первый раз за ответ): data/undo/<id ответа>/. «Откатить» возвращает всё как было.
 * Что меняли команды (npm install и т.п.), так не откатить — только файлы, тронутые инструментами.
 */
const MAX_UNDO_FILE = 5 * 1024 * 1024;
let undoRoot = '';
export function setUndoDir(dir: string) {
  undoRoot = dir;
}

interface UndoEntry {
  kind: 'file' | 'move';
  /** file: полный путь и было ли что там; move: откуда и куда. */
  full?: string;
  shown: string;
  existed?: boolean;
  blob?: string;
  from?: string;
  to?: string;
}
interface UndoManifest {
  folder: string;
  entries: UndoEntry[];
}

export interface ToolContext {
  /** id ответа модели — к нему привязан откат. */
  turn?: string;
  signal?: AbortSignal;
}

export const turnDir = (turn: string) => (undoRoot && /^[\w-]{1,100}$/.test(turn) ? path.join(undoRoot, turn) : null);

export async function readManifest(dir: string): Promise<UndoManifest | null> {
  try {
    return JSON.parse(await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function addEntry(ctx: ToolContext, folder: string, entry: UndoEntry, data?: Buffer) {
  const dir = ctx.turn ? turnDir(ctx.turn) : null;
  if (!dir) return;
  await fsp.mkdir(dir, { recursive: true });
  const m = (await readManifest(dir)) ?? { folder, entries: [] };
  if (entry.kind === 'file' && m.entries.some((e) => e.kind === 'file' && e.full && norm(e.full) === norm(entry.full!))) return;
  if (data) {
    entry.blob = `${m.entries.length}.bin`;
    await fsp.writeFile(path.join(dir, entry.blob), data);
  }
  m.entries.push(entry);
  await fsp.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(m));
}

async function remember(ctx: ToolContext, full: string, shown: string) {
  if (!ctx.turn) return;
  const existed = fs.existsSync(full);
  let data: Buffer | undefined;
  if (existed) {
    const st = await fsp.stat(full);
    if (st.size > MAX_UNDO_FILE) return; // слишком большой — откатить не сможем, но и не тормозим
    data = await fsp.readFile(full);
  }
  await addEntry(ctx, path.dirname(full), { kind: 'file', full, shown, existed }, data);
}

async function rememberMove(ctx: ToolContext, from: { full: string; shown: string }, to: { full: string; shown: string }) {
  await addEntry(ctx, path.dirname(from.full), { kind: 'move', shown: `${from.shown} → ${to.shown}`, from: from.full, to: to.full });
}

/** Откатить изменения одного ответа. Возвращает, что вернули и что не получилось. */
export async function undoTurn(turn: string): Promise<{ restored: string[]; failed: string[] }> {
  const dir = turnDir(turn);
  const m = dir ? await readManifest(dir) : null;
  if (!dir || !m) return { restored: [], failed: [] };
  const restored: string[] = [];
  const failed: string[] = [];
  for (const e of [...m.entries].reverse()) {
    try {
      if (e.kind === 'move') {
        if (fs.existsSync(e.to!) && !fs.existsSync(e.from!)) {
          await fsp.mkdir(path.dirname(e.from!), { recursive: true });
          await fsp.rename(e.to!, e.from!);
        }
      } else if (e.existed && e.blob) {
        await fsp.mkdir(path.dirname(e.full!), { recursive: true });
        await fsp.writeFile(e.full!, await fsp.readFile(path.join(dir, e.blob)));
      } else if (!e.existed && fs.existsSync(e.full!)) {
        await fsp.unlink(e.full!);
      }
      restored.push(e.shown);
    } catch {
      failed.push(e.shown);
    }
  }
  await fsp.rm(dir, { recursive: true, force: true });
  return { restored, failed };
}

// ---------- Просмотр сайта из рабочей папки ----------

/** Короткий постоянный ключ папки для адреса просмотра /preview/<ключ>/index.html. */
export function folderKey(folder: string): string {
  let h = 0;
  // Та же формула — в окне (src/agent.ts, previewKey): там путь тот же, только без path.resolve
  for (const ch of path.resolve(folder).toLowerCase()) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}

/** Файл для просмотра: только из выбранных папок и только внутри них. null — нет такого. */
export async function previewFile(folders: Folders, key: string, rel: string): Promise<string | null> {
  const folder = folders.list().find((f) => folderKey(f) === key);
  if (!folder) return null;
  try {
    let { full } = await resolveInside(path.resolve(folder), rel || 'index.html');
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) full = path.join(full, 'index.html');
    return fs.existsSync(full) ? full : null;
  } catch {
    return null;
  }
}

/** Выполняет инструмент. Ошибки в работе инструмента — это ответ модели ({ ok: false }), а не сбой помощника. */
export async function runTool(
  folders: Folders,
  folder: string,
  name: string,
  args: unknown,
  ctx: ToolContext = {},
): Promise<ToolResult> {
  if (typeof folder !== 'string' || !folders.has(folder))
    return { ok: false, output: 'Рабочая папка не выбрана в Synapane — работать с файлами нельзя.' };
  const root = path.resolve(folder);
  if (!fs.existsSync(root)) return { ok: false, output: `Рабочей папки ${root} больше нет.` };
  const fn = TOOLS[name];
  if (!fn) return { ok: false, output: `Инструмента ${name} нет. Есть: ${Object.keys(TOOLS).join(', ')}.` };
  const a = args && typeof args === 'object' && !Array.isArray(args) ? (args as Args) : {};
  try {
    return await fn(root, a, ctx);
  } catch (e) {
    if (e instanceof ToolError) return { ok: false, output: e.message };
    return { ok: false, output: 'Не получилось: ' + (e as Error).message };
  }
}

/**
 * «Открыть» документ программой по умолчанию (Word, PowerPoint…) или «Показать в папке».
 * Только файлы внутри выбранных папок и только документы — никаких .exe и скриптов.
 */
export async function openDocument(folders: Folders, folder: string, rel: string, reveal: boolean): Promise<void> {
  if (typeof folder !== 'string' || !folders.has(folder)) throw new Error('Папка не выбрана в Synapane.');
  const { full } = await resolveInside(path.resolve(folder), rel);
  if (!fs.existsSync(full)) throw new Error('Файла уже нет.');
  // Сама папка проекта (или подпапка) — открываем в Проводнике
  if (fs.statSync(full).isDirectory()) return openOnTop(full);
  if (!reveal && !/\.(pptx|docx|xlsx|pdf|txt|md|csv|html?)$/i.test(full)) throw new Error('Такой файл отсюда не открыть.');
  openOnTop(full, reveal);
}

/*
 * Проводник или программа документа, поверх окна Synapane. Помощник работает в фоне, и Windows не даёт
 * запущенным им окнам выйти вперёд: они открываются позади, а значок мигает в панели задач.
 * PowerShell на миг подключается к вводу окна, которое сейчас впереди, разрешает новому окну встать
 * поверх, открывает файл и сам поднимает окно Проводника с этой папкой.
 * Путь передаём через переменную окружения: так не ломаются кавычки и русские буквы.
 */
const ON_TOP = `
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class SynWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  public static void Front(IntPtr h, bool allowAll) {
    uint fg = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero), me = GetCurrentThreadId();
    bool on = fg != me && AttachThreadInput(me, fg, true);
    if (allowAll) AllowSetForegroundWindow(-1);
    if (h != IntPtr.Zero) { if (IsIconic(h)) ShowWindow(h, 9); SetForegroundWindow(h); BringWindowToTop(h); }
    if (on) AttachThreadInput(me, fg, false);
  }
}
'@
$path = $env:SYN_OPEN; $reveal = $env:SYN_REVEAL -eq '1'
$dir = if ($reveal) { Split-Path $path } else { $path }
$shell = New-Object -ComObject Shell.Application
$before = @($shell.Windows() | ForEach-Object { $_.HWND })
[SynWin]::Front([IntPtr]::Zero, $true)
if ($reveal) { Start-Process explorer.exe -ArgumentList ('/select,"' + $path + '"') } else { Start-Process -FilePath $path }
if (-not ($reveal -or (Test-Path -LiteralPath $path -PathType Container))) { exit }
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 100
  $all = @($shell.Windows())
  $w = $all | Where-Object { $before -notcontains $_.HWND } | Select-Object -First 1
  if (-not $w -and $i -ge 8) { $w = $all | Where-Object { try { $_.Document.Folder.Self.Path -eq $dir } catch { $false } } | Select-Object -First 1 }
  if ($w) { [SynWin]::Front([IntPtr]$w.HWND, $false); exit }
}
`;

export function openOnTop(target: string, reveal = false): void {
  const script = Buffer.from(ON_TOP, 'utf16le').toString('base64');
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', script], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, SYN_OPEN: target, SYN_REVEAL: reveal ? '1' : '0' },
  }).unref();
}
