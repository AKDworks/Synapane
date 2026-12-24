/*
 * Режет ответ на самостоятельные куски разметки: абзацы, списки, блоки кода.
 * Пока ответ печатается, меняется только последний кусок — готовые заново не разбираются.
 * Правило одно: если есть сомнение, что граница безопасна, не режем.
 */

export interface MdBlock {
  /** Где кусок начинается в тексте сообщения. */
  start: number;
  text: string;
}

/** Сноски и ссылки вида [1]: адрес действуют на весь текст — такой ответ разбираем целиком. */
const SHARED = /^ {0,3}\[[^\]\n]+\]:/m;
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;

export function splitMarkdown(text: string): MdBlock[] {
  if (SHARED.test(text)) return [{ start: 0, text }];
  const out: MdBlock[] = [];
  let start = 0;
  let fence: { indent: number; mark: string } | null = null;
  let blank = false;
  let list = false;
  for (let pos = 0; pos < text.length; ) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? text.length : nl;
    const line = text.slice(pos, end).replace(/\r$/, '');
    if (!fence && !line.trim()) blank = true;
    else {
      const item = !fence && LIST_ITEM.test(line);
      // Отступ или новый пункт могут продолжать список, который был до пустой строки
      if (!fence && blank && pos > start && !/^\s/.test(line) && !(item && list)) {
        out.push({ start, text: text.slice(start, pos) });
        start = pos;
        list = false;
      }
      blank = false;
      list ||= item;
      // HTML может тянуться через пустые строки — дальше не режем
      if (!fence && /^\s*</.test(line)) break;
      const f = FENCE.exec(line);
      if (f && fence) {
        const closes = f[2][0] === fence.mark[0] && f[2].length >= fence.mark.length && !f[3].trim() && f[1].length <= fence.indent + 3;
        if (closes) fence = null;
      } else if (f && !(f[2][0] === '`' && f[3].includes('`'))) fence = { indent: f[1].length, mark: f[2] };
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (start < text.length || !out.length) out.push({ start, text: text.slice(start) });
  return out;
}
