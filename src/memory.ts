/*
 * Память о пользователе: короткие факты, общие для всех чатов и моделей.
 * Здесь только правила (их используют и помощник, и заглушка); файл data/memory.json ведёт server/memory.ts.
 */
import type { ToolResult } from './api/types.ts';

/** Больше не храним: каждый факт уходит модели в каждом чате и занимает контекст. */
const MAX_FACTS = 30;
const MAX_LENGTH = 200;

const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH) : '');
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Пароли, ключи и номера карт в память не пускаем, даже если модель решила их записать. */
const SECRET = /парол|password|пин-?код|\bcvv\b|\bcvc\b|\b(sk|ghp|hf|xox[bp])[-_]\w{12,}|[\w+/=-]{32,}|(?:\d[ -]?){13,19}/i;

/** Вызов remember: добавить факт (fact), убрать старый (forget) или заменить один другим (оба). */
export function applyMemory(facts: string[], args: Record<string, unknown>): ToolResult & { facts: string[] } {
  const fact = clean(args.fact);
  const forget = norm(clean(args.forget));
  if (!fact && !forget) return { ok: false, output: 'Нужен fact или forget.', facts };
  if (SECRET.test(fact)) return { ok: false, output: 'Пароли, ключи и номера карт в память не записываются.', facts };
  let next = facts;
  if (forget) {
    const exact = facts.findIndex((f) => norm(f) === forget);
    const near = facts.flatMap((f, i) => (norm(f).includes(forget) || forget.includes(norm(f)) ? [i] : []));
    const at = exact >= 0 ? exact : near.length === 1 ? near[0] : -1;
    if (at >= 0) next = facts.filter((_, i) => i !== at);
    else if (!fact) return { ok: false, output: `Не понял, какой факт убрать. В памяти:\n${facts.map((f) => '- ' + f).join('\n') || '(пусто)'}`, facts };
  }
  if (!fact) return { ok: true, output: 'Забыл.', facts: next };
  if (next.some((f) => norm(f) === norm(fact))) return { ok: true, output: 'Это уже в памяти.', facts: next };
  if (next.length >= MAX_FACTS)
    return { ok: false, output: `Память полна (${MAX_FACTS} фактов). Вызови ещё раз и передай в forget наименее важный факт.`, facts };
  return { ok: true, output: 'Запомнил.', facts: [...next, fact] };
}
