/*
 * Сжатие контекста (как /compact у Claude): модель кратко пересказывает начало разговора,
 * и дальше вместо старых сообщений получает этот пересказ. Сами сообщения остаются на экране.
 */
import type { ApiMessage, ChatCompact, StoredChat, StoredMessage } from './api/types';
import { describeRun } from './agent';

/** Сжимать само, когда занято больше этой доли памяти. */
export const AUTO_COMPACT_AT = 0.8;

/** Пересказ ещё действует: пересказанное сообщение на месте (не удалено правкой или «повторить»). */
export function activeCompact(chat: Pick<StoredChat, 'messages' | 'compact'> | null): ChatCompact | undefined {
  const c = chat?.compact;
  return c && chat!.messages.some((m) => m.id === c.upTo) ? c : undefined;
}

/** Сообщения, которые модель видит целиком (после пересказа). */
export function visibleMessages(messages: StoredMessage[], compact?: ChatCompact): StoredMessage[] {
  if (!compact) return messages;
  const i = messages.findIndex((m) => m.id === compact.upTo);
  return i === -1 ? messages : messages.slice(i + 1);
}

/** Пересказ — в системное сообщение. */
export function summaryNote(summary: string): string {
  return `Начало этого разговора сжато — вот его краткий пересказ (сами старые сообщения скрыты):\n${summary}`;
}

/** Сообщение как простой текст для пересказа: без картинок и содержимого файлов, действия агента — списком. */
function plainText(m: StoredMessage): string {
  const parts: string[] = [];
  for (const s of m.steps ?? []) {
    if (s.content) parts.push(s.content);
    parts.push('[Действия: ' + s.calls.map((c) => describeRun(c).title).join('; ') + ']');
  }
  if (m.content) parts.push(m.content);
  if (m.images?.length) parts.push(`[картинок: ${m.images.length}]`);
  if (m.files?.length) parts.push('[файлы: ' + m.files.map((f) => (f.folder ? f.folder + '/' : '') + f.name).join(', ') + ']');
  return parts.join('\n\n');
}

/** Слишком длинный текст: оставляем начало и конец. */
function cut(t: string, max: number): string {
  if (t.length <= max) return t;
  const head = Math.round(max * 0.7);
  return t.slice(0, head) + '\n…(пропущено)…\n' + t.slice(t.length - (max - head));
}

/**
 * Запрос на пересказ. maxChars — сколько текста влезет в память модели (с запасом на ответ):
 * если разговор больше, самые длинные сообщения подрезаются.
 */
export function compactRequest(messages: StoredMessage[], prev: ChatCompact | undefined, maxChars: number): ApiMessage[] {
  const items = messages.map((m) => ({ role: m.role, text: plainText(m) })).filter((x) => x.text);
  let total = items.reduce((s, x) => s + x.text.length, 0) + (prev?.summary.length ?? 0);
  // Подрезаем самые длинные, пока не влезет
  for (let guard = 0; total > maxChars && guard < 200; guard++) {
    const longest = items.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    if (longest.text.length < 400) break;
    const before = longest.text.length;
    longest.text = cut(longest.text, Math.round(before / 2));
    total -= before - longest.text.length;
  }
  const system = [
    'Ты сжимаешь историю разговора, чтобы его можно было продолжить с чистой памятью.',
    prev && `Пересказ ещё более ранней части разговора:\n${prev.summary}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    { role: 'system', content: system },
    ...items.map((x) => ({ role: x.role, content: x.text }) as ApiMessage),
    {
      role: 'user',
      content:
        'Перескажи весь разговор выше кратко, чтобы продолжить его без старых сообщений. Сохрани: о чём просил пользователь и его пожелания; ' +
        'что уже сделано и решено (код, файлы, артефакты — по названиям, без полного кода); важные факты, имена, числа; что осталось сделать. ' +
        'Пиши по-русски, списком, без вступлений, не больше 300 слов. Если чего-то не было — пропусти.',
    },
  ];
}
