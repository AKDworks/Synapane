/*
 * Артефакты: блоки ```html и ```svg в ответе модели.
 * Они показываются карточкой в чате и открываются в панели справа (просмотр работает без интернета).
 *
 * Правки: вместо того чтобы переписывать файл целиком, модель присылает блок ```edit с заменами
 *   <<<<<<< SEARCH / ======= / >>>>>>> REPLACE
 * Synapane сам применяет их к последней версии артефакта — получается новая версия (v2, v3, …).
 */

import type { ArtifactSummary, StoredChat } from './api/types.ts';

export type ArtifactLang = 'html' | 'svg';

export interface Artifact {
  /** Позиция блока в тексте сообщения — по ней карточка находит свой артефакт. */
  start: number;
  lang: ArtifactLang;
  /** Код этой версии (у правки — уже с применёнными заменами; пока правка пишется — её текст). */
  code: string;
  /** Блок закрыт (модель дописала его до конца). */
  closed: boolean;
  title: string;
  /** Целый файл или правка к прошлой версии. */
  kind: 'full' | 'edit';
  /** Номер версии и сколько их всего (заполняет resolveArtifacts). */
  version?: number;
  versions?: number;
  /** Общий ключ всех версий одного артефакта. */
  lineage?: string;
  /** Правка не применилась совсем — что пошло не так. */
  error?: string;
  /** Сколько замен применено. */
  changes?: number;
  /** Что поменялось — по строчке на замену (для списка под карточкой). */
  summary?: string[];
  /** Замены, которые не нашли своё место в коде. */
  failed?: string[];
  /** Блок правки — часть группы, её показывает карточка первого блока. */
  hidden?: boolean;
  /** Ответ остановили, пока модель писала этот блок: код не дописан. */
  truncated?: boolean;
}

const FENCE = /(^|\n)```(html|svg|edit)[^\n]*\n([\s\S]*?)(\n```|$)/g;

interface Block {
  start: number;
  kind: 'full' | 'edit';
  lang: ArtifactLang;
  body: string;
  closed: boolean;
}

function extractBlocks(content: string): Block[] {
  const out: Block[] = [];
  for (const m of content.matchAll(FENCE)) {
    const tag = m[2];
    out.push({
      start: (m.index ?? 0) + m[1].length,
      kind: tag === 'edit' ? 'edit' : 'full',
      lang: tag === 'svg' ? 'svg' : 'html',
      body: m[3],
      closed: m[4] === '\n```',
    });
  }
  return out;
}

/** Блоки одного сообщения без учёта истории (для мест, где чата нет). */
export function extractArtifacts(content: string): Artifact[] {
  return extractBlocks(content).map((b) => ({
    start: b.start,
    lang: b.lang,
    code: b.body,
    closed: b.closed,
    title: b.kind === 'edit' ? 'Правка' : artifactTitle(b.body, b.lang),
    kind: b.kind,
  }));
}

// ---------- Правки «найти → заменить» ----------

export interface Edit {
  search: string;
  replace: string;
}

const EDIT_BLOCK = /<{5,}[ \t]*SEARCH[^\n]*\n([\s\S]*?)\n?={5,}[ \t]*\n([\s\S]*?)\n?>{5,}[ \t]*REPLACE/g;

export function parseEdits(body: string): Edit[] {
  return [...body.matchAll(EDIT_BLOCK)].map((m) => ({ search: m[1], replace: m[2] })).filter((e) => e.search.trim());
}

/** Ищет кусок построчно, не обращая внимания на отступы и пробелы в концах строк. */
function fuzzyReplace(code: string, search: string, replace: string): string | null {
  const lines = code.split('\n');
  const want = search.split('\n').map((l) => l.trim());
  while (want.length && !want[0]) want.shift();
  while (want.length && !want[want.length - 1]) want.pop();
  if (!want.length) return null;
  for (let i = 0; i + want.length <= lines.length; i++) {
    let ok = true;
    for (let j = 0; j < want.length && ok; j++) ok = lines[i + j].trim() === want[j];
    if (!ok) continue;
    // Сохраняем отступ найденного места, если модель его потеряла
    const indent = /^\s*/.exec(lines[i])?.[0] ?? '';
    const repl = replace.split('\n').map((l) => (/^\s/.test(l) || !l ? l : indent + l));
    return [...lines.slice(0, i), ...repl, ...lines.slice(i + want.length)].join('\n');
  }
  return null;
}

/** Короткое имя замены для списка: «body», «.display», «function calc()». */
export function editLabel(e: Edit): string {
  const line = e.search.split('\n').map((l) => l.trim()).find((l) => l && !/^[{}()\];,]+$/.test(l)) ?? '';
  const sel = /^([^{]{1,60}?)\s*\{/.exec(line)?.[1];
  const text = (sel ?? line).replace(/\s+/g, ' ');
  return text.length > 44 ? text.slice(0, 43) + '…' : text || 'фрагмент';
}

/** Применяет все замены, какие получится; не нашедшие места возвращает в failed. */
export function applyEdits(code: string, edits: Edit[]): { code: string; applied: number; failed: string[] } {
  let out = code;
  let applied = 0;
  const failed: string[] = [];
  for (const e of edits) {
    const i = out.indexOf(e.search);
    if (i !== -1) {
      out = out.slice(0, i) + e.replace + out.slice(i + e.search.length);
      applied++;
      continue;
    }
    const fuzzy = fuzzyReplace(out, e.search, e.replace);
    if (fuzzy !== null) {
      out = fuzzy;
      applied++;
      continue;
    }
    failed.push(editLabel(e));
  }
  return { code: out, applied, failed };
}

// ---------- Версии в пределах чата ----------

export const artifactKey = (messageId: string, start: number) => `${messageId}:${start}`;

/**
 * Проходит по сообщениям чата по порядку и собирает все версии артефактов.
 * Целый файл с тем же названием — новая версия того же артефакта.
 * Все правки ОДНОГО ответа — одна новая версия последнего артефакта (одна карточка), даже если модель
 * разбила их на несколько блоков. streamingId — ответ, который ещё пишется: его правки пока не применяем.
 */
export function resolveArtifacts(
  messages: { id: string; role: string; content: string }[],
  streamingId?: string,
): Map<string, Artifact> {
  const map = new Map<string, Artifact>();
  const lineages = new Map<string, Artifact[]>();
  const byTitle = new Map<string, string>();
  let last: Artifact | null = null;

  const push = (key: string, a: Artifact, lineage: string) => {
    const list = lineages.get(lineage) ?? [];
    list.push(a);
    lineages.set(lineage, list);
    a.lineage = lineage;
    a.version = list.length;
    map.set(key, a);
  };

  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    const blocks = extractBlocks(m.content);
    const editBlocks = blocks.filter((b) => b.kind === 'edit');
    for (const b of blocks) {
      const key = artifactKey(m.id, b.start);
      // Ответ уже не пишется, а блок не закрыт — значит, нажали «стоп» посреди кода
      const truncated = !b.closed && m.id !== streamingId;
      if (b.kind === 'full') {
        const title = artifactTitle(b.body, b.lang);
        const a: Artifact = { start: b.start, lang: b.lang, code: b.body, closed: b.closed || truncated, title, kind: 'full', truncated: truncated || undefined };
        const lineage = byTitle.get(title.toLowerCase()) ?? key;
        byTitle.set(title.toLowerCase(), lineage);
        push(key, a, lineage);
        if (b.closed) last = a;
        continue;
      }
      // Правки: карточку показывает только первый блок, остальные — часть той же группы
      if (b !== editBlocks[0]) {
        map.set(key, { start: b.start, lang: 'html', code: '', closed: true, title: '', kind: 'edit', hidden: true });
        continue;
      }
      const edits = editBlocks.flatMap((x) => parseEdits(x.body));
      if (m.id !== streamingId && !editBlocks.every((x) => x.closed)) {
        // Остановили, пока модель писала правки, — не применяем недописанное
        map.set(key, { start: b.start, lang: 'html', code: editBlocks.map((x) => x.body).join('\n\n'), closed: true, title: last?.title ?? 'Правка', kind: 'edit', truncated: true, changes: edits.length });
        continue;
      }
      const done = editBlocks.every((x) => x.closed) && m.id !== streamingId;
      const base: Artifact | null = last;
      if (!base) {
        map.set(key, { start: b.start, lang: 'html', code: b.body, closed: done, title: 'Правка', kind: 'edit', error: done ? 'Нечего править: в чате ещё нет артефакта' : undefined, changes: edits.length });
        continue;
      }
      if (!done) {
        // Пока правки пишутся — в панели видно их текст, на карточке — счётчик
        map.set(key, { start: b.start, lang: base.lang, code: editBlocks.map((x) => x.body).join('\n\n'), closed: false, title: base.title, kind: 'edit', lineage: base.lineage, version: (lineages.get(base.lineage!)?.length ?? 0) + 1, changes: edits.length });
        continue;
      }
      const res = applyEdits(base.code, edits);
      if (!res.applied) {
        const error = edits.length ? `Не нашёл в коде мест для замены (${res.failed.slice(0, 2).join(', ')})` : 'В правке нет ни одной замены';
        map.set(key, { start: b.start, lang: base.lang, code: base.code, closed: true, title: base.title, kind: 'edit', lineage: base.lineage, error, changes: 0, failed: res.failed });
        continue;
      }
      const labels = edits.map(editLabel);
      const failedSet = [...res.failed];
      const summary = labels.filter((l) => {
        const k = failedSet.indexOf(l);
        if (k === -1) return true;
        failedSet.splice(k, 1);
        return false;
      });
      const title = artifactTitle(res.code, base.lang);
      const a: Artifact = { start: b.start, lang: base.lang, code: res.code, closed: true, title, kind: 'edit', changes: res.applied, summary, failed: res.failed.length ? res.failed : undefined };
      push(key, a, base.lineage!);
      byTitle.set(title.toLowerCase(), base.lineage!);
      last = a;
    }
  }
  for (const list of lineages.values()) for (const a of list) a.versions = list.length;
  return map;
}

/** Все версии артефакта по порядку: [{ key, artifact }]. */
export function lineageVersions(map: Map<string, Artifact>, lineage: string): { key: string; artifact: Artifact }[] {
  return [...map.entries()]
    .filter(([, a]) => a.lineage === lineage && a.version)
    .map(([key, artifact]) => ({ key, artifact }))
    .sort((x, y) => (x.artifact.version ?? 0) - (y.artifact.version ?? 0));
}

/** Самая свежая готовая версия последнего артефакта в чате (для подсказки модели). */
export function latestArtifact(map: Map<string, Artifact>): Artifact | null {
  let last: Artifact | null = null;
  for (const a of map.values()) if (a.closed && !a.error && !a.truncated && a.version) last = a;
  return last;
}

/** Строки, которые есть в любой странице: по ним нельзя понять, тот же это файл или другой. */
const BOILERPLATE = /^(<!doctype[^>]*>|<\/?(html|head|body|style|script)\b[^>]*>|<meta\b[^>]*>|[{}()\[\];,]+)$/i;
/** Значимые строки кода: без пустых, шаблонных и совсем коротких. */
const meaningful = (code: string) =>
  code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 3 && !BOILERPLATE.test(l));

/**
 * Модель начала писать заново уже готовый артефакт вместо правки (маленькие модели так делают часто).
 * true — это тот же файл, false — другой, null — пока написано слишком мало, чтобы понять.
 */
export function looksLikeRewrite(old: Pick<Artifact, 'code' | 'lang'>, body: string, lang: ArtifactLang, closed: boolean): boolean | null {
  if (lang !== old.lang) return false;
  const TITLE = /<title[^>]*>([^<]{1,80})<\/title>/i;
  const was = TITLE.exec(old.code)?.[1]?.trim().toLowerCase();
  const now = TITLE.exec(body)?.[1]?.trim().toLowerCase();
  if (was && now) return was === now;
  // Без названия — сравниваем первые строки с текущим кодом
  const lines = meaningful(body).slice(0, 20);
  if (lines.length < 12 && !closed) return null;
  if (!lines.length) return false;
  const known = new Set(meaningful(old.code));
  return lines.filter((l) => known.has(l)).length / lines.length >= 0.7;
}

export function artifactTitle(code: string, lang: ArtifactLang): string {
  const t = /<title[^>]*>([^<]{1,80})<\/title>/i.exec(code)?.[1]?.trim();
  if (t) return t;
  return lang === 'svg' ? 'Рисунок' : 'Страница';
}

export const LANG_LABEL: Record<ArtifactLang, string> = { html: 'Страница · HTML', svg: 'Рисунок · SVG' };

/** Запрет любых внешних запросов внутри артефакта: только то, что написано в самом коде. */
const CSP =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:\">";

/** Готовит документ для окна просмотра. */
export function buildSrcDoc(a: Pick<Artifact, 'code' | 'lang'>): string {
  if (a.lang === 'svg') {
    return `<!DOCTYPE html><html><head>${CSP}<style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#fff}svg{max-width:100%;max-height:100%}</style></head><body>${a.code}</body></html>`;
  }
  // Если страница сама не задала фон — даём белый (окно просмотра прозрачное, чтобы не было белых краёв)
  const head = /background/i.test(a.code) ? CSP : CSP + '<style>html{background:#fff;color:#000}</style>';
  if (/<head[^>]*>/i.test(a.code)) return a.code.replace(/<head[^>]*>/i, (h) => h + head);
  if (/<html[^>]*>/i.test(a.code)) return a.code.replace(/<html[^>]*>/i, (h) => `${h}<head>${head}</head>`);
  return `<!DOCTYPE html><html><head>${head}</head><body>${a.code}</body></html>`;
}

export function downloadArtifact(a: Pick<Artifact, 'code' | 'lang' | 'title'>) {
  const blob = new Blob([a.code], { type: a.lang === 'svg' ? 'image/svg+xml' : 'text/html' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${a.title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'artifact'}.${a.lang}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Все артефакты из всех чатов — по последней версии каждого, новые сверху (для страницы «Артефакты»). */
export function artifactsFromChats(chats: Iterable<StoredChat>): ArtifactSummary[] {
  const out: ArtifactSummary[] = [];
  for (const c of chats) {
    const map = resolveArtifacts(c.messages);
    const latest = new Map<string, { key: string; a: Artifact }>();
    for (const [key, a] of map) if (a.closed && !a.error && a.lineage) latest.set(a.lineage, { key, a });
    for (const { key, a } of latest.values()) {
      const [messageId] = key.split(':');
      const msg = c.messages.find((m) => m.id === messageId);
      out.push({ chatId: c.id, chatTitle: c.title, messageId, start: a.start, title: a.title, lang: a.lang, code: a.code, updatedAt: msg?.createdAt ?? c.updatedAt });
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
