/*
 * «Вернуть чаты из файла»: читаем то, что сохранила кнопка «Скачать все чаты».
 * Файл мог прийти от кого угодно, поэтому берём только понятное: чужие адреса и недоделанное не пропускаем.
 */
import type { AgentStep, StoredChat, StoredMessage, ToolRun } from './api/types';
import { parseTasks } from './tasks';
import { uid } from './utils';

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : Date.now());
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : []);
const isWeb = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\//i.test(v);
/** Картинка сообщения: сама или ссылка на файл этого Synapane. */
const isImage = (v: unknown): v is string => typeof v === 'string' && (/^data:image\/(png|jpeg|webp|gif);base64,/.test(v) || /^\/api\/[\w/.-]+$/.test(v));

function readCall(c: Record<string, unknown>): ToolRun {
  const { url, links, ...info } = isObj(c.info) ? c.info : {};
  const ended = ['done', 'error', 'denied', 'stopped'].includes(text(c.status));
  return {
    id: text(c.id) || uid(),
    name: text(c.name),
    arguments: text(c.arguments),
    status: ended ? (c.status as ToolRun['status']) : 'stopped',
    ...(typeof c.output === 'string' ? { output: c.output } : {}),
    info: {
      ...info,
      ...(isWeb(url) ? { url } : {}),
      ...(Array.isArray(links) ? { links: list(links).filter((l) => isWeb(l.url)).map((l) => ({ url: l.url as string, title: text(l.title) })) } : {}),
    },
  };
}

function readMessage(m: Record<string, unknown>): StoredMessage | null {
  if (m.role !== 'user' && m.role !== 'assistant') return null;
  const { draftCalls: _, ...rest } = m as unknown as StoredMessage;
  const images = Array.isArray(m.images) ? m.images.filter(isImage) : [];
  const versions = list(m.versions).map(readMessage).filter((x): x is StoredMessage => !!x);
  return {
    ...rest,
    id: text(m.id) || uid(),
    content: text(m.content),
    reasoning: typeof m.reasoning === 'string' ? m.reasoning : undefined,
    images: images.length ? images : undefined,
    files: Array.isArray(m.files) ? list(m.files).map((f) => ({ name: text(f.name) || 'Файл', size: Number(f.size) || 0, text: text(f.text), ...(typeof f.folder === 'string' ? { folder: f.folder } : {}), ...(/^[a-f0-9]{32}\.(pdf|docx|xlsx|pptx)$/.test(text(f.doc)) ? { doc: text(f.doc) } : {}) })) : undefined,
    stats: isObj(m.stats) && typeof m.stats.tokensPerSecond === 'number' ? rest.stats : undefined,
    steps: Array.isArray(m.steps)
      ? list(m.steps).map((s): AgentStep => ({ ...(s as unknown as AgentStep), content: text(s.content), reasoning: typeof s.reasoning === 'string' ? s.reasoning : undefined, note: typeof s.note === 'string' ? s.note : undefined, calls: list(s.calls).map(readCall) }))
      : undefined,
    cut: m.cut === 'full' ? 'full' : m.cut ? true : undefined,
    tasks: Array.isArray(m.tasks) ? parseTasks(JSON.stringify(m.tasks)) : undefined,
    versions: versions.length ? versions : undefined,
    versionIdx: versions.length ? Math.min(versions.length, Math.max(0, Number(m.versionIdx) || 0)) : undefined,
    createdAt: time(m.createdAt),
  };
}

/** Чаты и расходы из файла; не наш файл — ошибка понятным текстом. Расходы проверяет помощник. */
export function readBackup(json: string): { chats: StoredChat[]; usage?: unknown } {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    throw new Error('Файл не читается. Нужен тот, что скачан кнопкой «Скачать все чаты».');
  }
  if (!isObj(v) || !Array.isArray(v.chats)) throw new Error('В этом файле нет чатов Synapane.');
  const out: StoredChat[] = [];
  for (const c of list(v.chats)) {
    const messages = list(c.messages).map(readMessage).filter((x): x is StoredMessage => !!x);
    if (!messages.length) continue;
    const compact = isObj(c.compact) && typeof c.compact.summary === 'string' && messages.some((m) => m.id === (c.compact as { upTo?: unknown }).upTo);
    out.push({
      ...(c as unknown as StoredChat),
      id: /^[\w-]{1,100}$/.test(text(c.id)) ? text(c.id) : uid(),
      title: text(c.title).trim() || 'Без названия',
      space: c.space === 'api' ? 'api' : undefined,
      folder: typeof c.folder === 'string' ? c.folder : undefined,
      projectId: typeof c.projectId === 'string' ? c.projectId : undefined,
      compact: compact ? (c.compact as unknown as StoredChat['compact']) : undefined,
      createdAt: time(c.createdAt),
      updatedAt: time(c.updatedAt),
      messages,
    });
  }
  return { chats: out, usage: v.usage };
}
