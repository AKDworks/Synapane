/* Сравнение двух версий текста по строкам — для вкладки «Изменения» (и в помощнике, и в заглушке). */

/** t: «+» добавлена, «-» убрана, « » не менялась; a и b — номера строки до и после. */
export interface DiffLine {
  t: '+' | '-' | ' ';
  a?: number;
  b?: number;
  s: string;
}
export interface TextDiff {
  added: number;
  removed: number;
  /** Куски с изменениями, вокруг каждого по три строки как есть. */
  hunks: DiffLine[][];
  /** Показано не всё: изменений слишком много. */
  cut?: boolean;
}

const CONTEXT = 3;
const MAX_LINES = 1500;
const MAX_WIDTH = 500;
/** Больше ячеек таблицы сравнения не считаем: показываем весь отличающийся кусок заменой. */
const MAX_CELLS = 4_000_000;

const split = (s: string) => {
  const l = s.replace(/\r\n?/g, '\n').split('\n');
  if (l[l.length - 1] === '') l.pop();
  return l;
};

export function diffText(before: string, after: string): TextDiff {
  const a = split(before);
  const b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let ea = a.length;
  let eb = b.length;
  while (ea > start && eb > start && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }

  const all: DiffLine[] = [];
  const line = (t: DiffLine['t'], i: number, j: number) =>
    all.push({ t, ...(t !== '+' ? { a: i + 1 } : {}), ...(t !== '-' ? { b: j + 1 } : {}), s: (t === '+' ? b[j] : a[i]).slice(0, MAX_WIDTH) });
  for (let i = 0; i < start; i++) line(' ', i, i);

  const n = ea - start;
  const m = eb - start;
  let i = 0;
  let j = 0;
  if (n && m && (n + 1) * (m + 1) <= MAX_CELLS) {
    // Самая длинная общая последовательность строк
    const w = m + 1;
    const lcs = new Uint16Array((n + 1) * w);
    for (let x = n - 1; x >= 0; x--)
      for (let y = m - 1; y >= 0; y--)
        lcs[x * w + y] = a[start + x] === b[start + y] ? lcs[(x + 1) * w + y + 1] + 1 : Math.max(lcs[(x + 1) * w + y], lcs[x * w + y + 1]);
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) line(' ', start + i++, start + j++);
      else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) line('-', start + i++, start + j);
      else line('+', start + i, start + j++);
    }
  }
  while (i < n) line('-', start + i++, start + j);
  while (j < m) line('+', start + i, start + j++);
  for (let k = 0; ea + k < a.length; k++) line(' ', ea + k, eb + k);

  let added = 0;
  let removed = 0;
  let shown = 0;
  let cut = false;
  const hunks: DiffLine[][] = [];
  /** До какой строки уже показано. */
  let end = -1;
  for (let k = 0; k < all.length; k++) {
    if (all[k].t === ' ') continue;
    if (all[k].t === '+') added++;
    else removed++;
    if (shown >= MAX_LINES) {
      cut = true;
      continue;
    }
    const from = Math.max(end + 1, k - CONTEXT);
    if (!hunks.length || from > end + 1) hunks.push([]);
    const to = Math.min(all.length - 1, k + CONTEXT);
    // Строки после изменения берём, только пока не начнётся следующее — его добавит свой проход
    for (let x = from; x <= to && (x <= k || all[x].t === ' '); x++) {
      hunks[hunks.length - 1].push(all[x]);
      end = x;
      shown++;
    }
  }
  return { added, removed, hunks, ...(cut ? { cut } : {}) };
}
