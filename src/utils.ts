import type { ApiMessage, AttachedFile, MessageVersion, StoredChat, StoredMessage } from './api';
import { agentApiMessages, agentChars, saidBy } from './agent';
import { MAX_DOC_BYTES, isDocFile, readDocFile } from './documents';

/**
 * «Следить за концом» при прокрутке, пока что-то дописывается (ответ модели, код артефакта).
 * Любая прокрутка вверх — колесом, пальцем, ползунком, клавишами — сразу отключает слежение;
 * включается обратно, только когда человек сам долистал до самого низа.
 * Возвращает, нужно ли сейчас держаться внизу.
 */
export function updateStick(el: HTMLElement, prevTop: { current: number }, stick: { current: boolean }): number {
  const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
  // Уменьшение scrollTop без того, чтобы оказаться внизу, — это человек листает вверх
  // (если текст стал короче и браузер сам подвинул прокрутку, мы всё равно внизу — это не считается)
  if (el.scrollTop < prevTop.current - 1 && dist > 4) stick.current = false;
  else if (dist <= 4) stick.current = true;
  prevTop.current = el.scrollTop;
  return dist;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function makeTitle(text: string, fallback = 'Новый чат'): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return fallback;
  return t.length > 48 ? t.slice(0, 48).trimEnd() + '…' : t;
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Доброй ночи';
  if (h < 12) return 'Доброе утро';
  if (h < 18) return 'Добрый день';
  return 'Добрый вечер';
}

export function formatSeconds(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} с` : `${Math.floor(s / 60)} мин ${s % 60} с`;
}

/**
 * Превращает историю чата в формат OpenAI для модели.
 * currentId — ответ, который сейчас пишется: у него шаги агента уходят полностью, у прошлых — сжато.
 */
/** keepRecent — у текущего ответа прятать тексты всех шагов, кроме последних N (когда кончается память). */
/** hard — памяти совсем мало: у текущего ответа старые шаги одной строкой. */
export function toApiMessages(messages: StoredMessage[], currentId?: string, keepRecent?: number, hard = false): ApiMessage[] {
  return messages.flatMap((m): ApiMessage | ApiMessage[] => {
    if (m.role === 'assistant' && m.steps?.length)
      return m.id !== currentId ? agentApiMessages(m, true) : agentApiMessages(m, keepRecent ?? false, hard);
    const text = m.role === 'user' ? withFiles(m.content, m.files) : saidBy(m);
    if (m.role === 'user' && m.images?.length) {
      return {
        role: 'user',
        content: [
          ...m.images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
          ...(text ? [{ type: 'text' as const, text }] : []),
        ],
      };
    }
    return { role: m.role, content: text };
  });
}


/** Деньги: «0,0012 $», «0,30 $», «3,40 $». */
export function usd(n: number): string {
  if (!n) return '0 $';
  if (n < 0.0001) return 'меньше 0,0001 $';
  return `${n >= 0.1 ? n.toFixed(2) : String(Number(n.toPrecision(2)))} $`.replace('.', ',');
}

/** Файлы уходят в модель текстом перед сообщением. */
function withFiles(text: string, files?: AttachedFile[]): string {
  if (!files?.length) return text;
  const blocks = files.map((f) => `<file name="${f.folder ? f.folder + '/' : ''}${f.name}">\n${f.text}\n</file>`);
  return blocks.join('\n\n') + (text ? '\n\n' + text : '');
}

// ---------- Чтение файлов и папок ----------

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FOLDER_FILES = 200;
const MAX_FOLDER_BYTES = 2 * 1024 * 1024;
const SKIP_DIRS = /(^|\/)(node_modules|\.git|dist|build|\.venv|venv|__pycache__|\.next|\.cache)(\/|$)/;

async function readTextFile(file: File): Promise<string | null> {
  if (file.size > MAX_FILE_BYTES) return null;
  const buf = new Uint8Array(await file.arrayBuffer());
  // «Юникод» из Блокнота: два байта на букву
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) return new TextDecoder(buf[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buf);
  // Нулевой байт в начале — почти наверняка не текст
  if (buf.subarray(0, 8192).includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // Старые русские файлы бывают в кодировке Windows
    return new TextDecoder('windows-1251').decode(buf);
  }
}

export interface ReadResult {
  images: string[];
  files: AttachedFile[];
  /** Не прикрепились — с причиной: «файл.zip (не текст)». */
  skipped: string[];
}

/**
 * Текст любого поддерживаемого файла: обычный текст, PDF, Word, Excel, PowerPoint.
 * PDF-скан без текста — картинки страниц. null + причина — не получилось.
 */
async function readAny(f: File): Promise<{ text: string } | { images: string[] } | { error: string }> {
  try {
    if (isDocFile(f)) {
      if (f.size > MAX_DOC_BYTES) return { error: 'больше 50 МБ' };
      return (await readDocFile(f)) ?? { error: 'не открылся' };
    }
    const old = /\.(doc|xls|ppt)$/i.exec(f.name);
    if (old) return { error: `старый формат, сохраните как ${old[0].toLowerCase()}x` };
    if (f.size > MAX_FILE_BYTES) return { error: 'больше 512 КБ' };
    const text = await readTextFile(f);
    return text === null ? { error: 'не текст' } : { text };
  } catch {
    return { error: 'не открылся' };
  }
}

/** Документы храним и целиком: модели хватает текста, а человеку нужно открыть сам документ. */
async function original(f: File, keepDoc: (f: File) => Promise<string>): Promise<{ doc?: string }> {
  const doc = isDocFile(f) ? await keepDoc(f).catch(() => undefined) : undefined;
  return doc ? { doc } : {};
}

/** Разбирает выбранные файлы: картинки → картинки, текст и документы → файлы, остальное — пропуск. */
export async function readFiles(list: File[], keepDoc: (f: File) => Promise<string>): Promise<ReadResult> {
  const out: ReadResult = { images: [], files: [], skipped: [] };
  for (const f of list) {
    if (f.type.startsWith('image/')) {
      out.images.push(await imageToDataUrl(f));
      continue;
    }
    const r = await readAny(f);
    if ('error' in r) out.skipped.push(`${f.name} (${r.error})`);
    else if ('images' in r) out.images.push(...r.images);
    else {
      out.files.push({ name: f.name, size: f.size, text: r.text, ...(await original(f, keepDoc)) });
    }
  }
  return out;
}

export interface PathFile {
  file: File;
  /** Путь вида «папка/подпапка/файл.txt». */
  path: string;
}

/** Читает папку: только текстовые файлы, без node_modules/.git и т.п. */
export async function readFolder(list: PathFile[], keepDoc: (f: File) => Promise<string>): Promise<ReadResult & { folder: string }> {
  const out = { images: [] as string[], files: [] as AttachedFile[], skipped: [] as string[], folder: '' };
  let total = 0;
  for (const { file: f, path } of list) {
    const [root, ...rest] = path.split('/');
    out.folder ||= root;
    const inner = rest.join('/') || f.name;
    if (SKIP_DIRS.test(inner)) continue;
    if (out.files.length >= MAX_FOLDER_FILES || total + f.size > MAX_FOLDER_BYTES) {
      out.skipped.push(`${inner} (папка слишком большая)`);
      continue;
    }
    const r = await readAny(f);
    if (!('text' in r)) {
      out.skipped.push(`${inner} (${'error' in r ? r.error : 'скан без текста'})`);
      continue;
    }
    total += r.text.length;
    out.files.push({ name: inner, size: f.size, text: r.text, folder: root, ...(await original(f, keepDoc)) });
  }
  return out;
}

/** Обходит перетащенную в окно папку (FileSystemEntry) и собирает файлы с путями. */
export async function walkEntry(entry: FileSystemEntry, prefix = ''): Promise<PathFile[]> {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    return [{ file, path }];
  }
  if (SKIP_DIRS.test(path)) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children: FileSystemEntry[] = [];
  // readEntries отдаёт порциями — читаем до пустого ответа
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    children.push(...batch);
  }
  const nested = await Promise.all(children.map((c) => walkEntry(c, path)));
  return nested.flat();
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',')} КБ`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
}

const MAX_IMAGE_SIDE = 2048;

/** Читает картинку и при необходимости уменьшает до 2048 px по большей стороне. */
export async function imageToDataUrl(file: File): Promise<string> {
  const original = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const img = new Image();
  img.src = original;
  await img.decode();
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
  if (scale === 1) return original;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.9);
}

/** Картинка для правки: full уходит модели, thumb — копия поменьше для чата. */
export interface EditSource {
  full: string;
  thumb: string;
  width: number;
  height: number;
}

/**
 * Готовит картинку к правке: около мегапикселя (на больше модели не рассчитаны), стороны кратны 32.
 * Пропорции прежние, лишние пиксели по краям обрезаются.
 */
export async function prepareEdit(from: File | string): Promise<EditSource> {
  const url = typeof from === 'string' ? from : URL.createObjectURL(from);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const area = img.naturalWidth * img.naturalHeight;
    const k = Math.sqrt(Math.min(1024 * 1024, Math.max(768 * 768, area)) / area);
    const side = (n: number) => Math.min(2048, Math.max(256, Math.round((n * k) / 32) * 32));
    const width = side(img.naturalWidth);
    const height = side(img.naturalHeight);
    const draw = (w: number, h: number, quality: number) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d')!;
      // Прозрачные места — белые: JPEG прозрачности не знает
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, (w - img.naturalWidth * s) / 2, (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
      return c.toDataURL('image/jpeg', quality);
    };
    // Копию в чате можно открыть на весь экран, поэтому она не совсем маленькая
    const t = Math.min(1, 1280 / Math.max(width, height));
    return { full: draw(width, height, 0.95), thumb: draw(Math.round(width * t), Math.round(height * t), 0.85), width, height };
  } finally {
    if (typeof from !== 'string') URL.revokeObjectURL(url);
  }
}

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/** Картинку — в буфер обмена: её можно вставить в любую программу. */
export async function copyImage(url: string): Promise<void> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d')!.drawImage(img, 0, 0);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('пустая картинка'))), 'image/png'));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

// ---------- Окно «Контекст»: из чего состоит память модели ----------

export interface ContextPart {
  id: 'rules' | 'project' | 'profile' | 'memory' | 'summary' | 'messages' | 'attachments';
  label: string;
  tokens: number;
}

const tok = (chars: number) => Math.round(chars / 3.5);
const filesChars = (files?: AttachedFile[]) => (files ?? []).reduce((s, f) => s + f.text.length + f.name.length + 20, 0);

/**
 * Раскладка контекста по видам. Каждая часть считается примерно (3,5 символа = токен),
 * а если модель уже сообщила точный размер запроса — все части подгоняются под него.
 */
export function contextBreakdown(o: {
  rules: string;
  /** Правила проекта из AGENTS.md. */
  project: string;
  profile: string;
  /** Память о пользователе и описание её инструмента; выключена — пусто. */
  memory: string;
  /** Пересказ сжатой части разговора (если сжимали). */
  summary?: string;
  /** Сообщения, которые модель видит целиком (после пересказа). */
  messages: StoredMessage[];
  draft: { images: string[]; files: AttachedFile[] };
}): { parts: ContextPart[]; exact: boolean } {
  const textOf = (ms: StoredMessage[]) => ms.reduce((s, m) => s + m.content.length + 8 + agentChars(m), 0);
  const attOf = (ms: { images?: string[]; files?: AttachedFile[] }[]) =>
    ms.reduce((s, m) => s + tok(filesChars(m.files)) + (m.images?.length ?? 0) * 768, 0);
  const summaryTokens = tok(o.summary?.length ?? 0);
  const fixed = tok(o.rules.length) + tok(o.project.length) + tok(o.profile.length) + tok(o.memory.length) + summaryTokens;

  // Поправка по точному размеру прошлого запроса
  let factor = 1;
  let exact = false;
  for (let k = o.messages.length - 1; k >= 0; k--) {
    const pt = o.messages[k].stats?.promptTokens;
    if (!pt) continue;
    const before = o.messages.slice(0, k);
    const est = fixed + tok(textOf(before)) + attOf(before);
    if (est > 0) {
      factor = Math.min(2, Math.max(0.5, pt / est));
      exact = true;
    }
    break;
  }
  const f = (n: number) => Math.round(n * factor);
  return {
    exact,
    parts: [
      { id: 'rules', label: 'Системные правила', tokens: f(tok(o.rules.length)) },
      ...(o.project ? [{ id: 'project' as const, label: 'Правила проекта', tokens: f(tok(o.project.length)) }] : []),
      { id: 'profile', label: 'Пожелания из настроек', tokens: f(tok(o.profile.length)) },
      { id: 'memory', label: 'Память о вас', tokens: f(tok(o.memory.length)) },
      ...(o.summary ? [{ id: 'summary' as const, label: 'Пересказ (сжатое начало)', tokens: f(summaryTokens) }] : []),
      { id: 'messages', label: 'Сообщения', tokens: f(tok(textOf(o.messages))) },
      { id: 'attachments', label: 'Вложения', tokens: f(attOf([...o.messages, o.draft])) },
    ],
  };
}

// ---------- Время сообщений ----------

const RTF = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });

/** «только что», «32 минуты назад», «3 часа назад», «вчера, 14:05», «10 дек., 14:05» */
export function messageTime(t: number, now = Date.now()): string {
  const sec = Math.round((now - t) / 1000);
  if (sec < 45) return 'только что';
  const min = Math.round(sec / 60);
  if (min < 60) return RTF.format(-min, 'minute');
  const hm = new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(new Date(t))) / 86_400_000);
  if (days === 0) return RTF.format(-Math.round(min / 60), 'hour');
  if (days === 1) return `вчера, ${hm}`;
  return `${new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}, ${hm}`;
}

/** То же для списков (поиск, артефакты) — без часов: «только что», «3 часа назад», «вчера», «10 дек.» */
export function listTime(t: number, now = Date.now()): string {
  return messageTime(t, now).replace(/, \d{1,2}:\d{2}$/, '');
}

/** Показать другой вариант ответа: показанный уходит в versions, выбранный встаёт на его место. */
export function switchVersion(m: StoredMessage, j: number): StoredMessage {
  const all = allVersions(m);
  if (j < 0 || j >= all.length) return m;
  const next = all[j];
  return { ...next, versions: all.filter((_, i) => i !== j), versionIdx: j };
}

/** Все варианты ответа по порядку, включая показанный. */
export function allVersions(m: StoredMessage): MessageVersion[] {
  const { versions = [], versionIdx = versions.length, draftCalls: _, ...cur } = m;
  const all = [...versions];
  all.splice(versionIdx, 0, cur);
  return all;
}

/** Чат одним текстом Markdown: чтобы сохранить или переслать. */
export function chatToMarkdown(c: StoredChat): string {
  const out = ['# ' + c.title, ''];
  for (const m of c.messages) {
    out.push(m.role === 'user' ? '## Вы' : '## Модель', '');
    const text = [...(m.steps ?? []).map((s) => s.content), m.content].map((s) => s?.trim()).filter(Boolean).join('\n\n');
    if (text) out.push(text, '');
    if (m.files?.length) out.push(m.files.map((f) => 'Файл: ' + f.name).join('\n'), '');
  }
  return out.join('\n');
}

/** Отдать файл в «Загрузки» браузера. */
export function saveFile(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
