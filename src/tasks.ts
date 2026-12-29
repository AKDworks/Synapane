/*
 * Список задач агента (инструмент update_tasks): модель показывает, из чего состоит работа и что уже сделано.
 * Ничего не выполняет — список виден в тексте ответа, с последним состоянием. На одну работу список один:
 * прервалась и продолжилась в новом ответе — список переезжает туда.
 */
import type { AgentStep, ApiTool, StoredMessage, ToolRun } from './api/types';

export const TASKS = 'update_tasks';

export interface Task {
  text: string;
  status: 'todo' | 'doing' | 'done';
}

export const TASKS_TOOL: ApiTool = {
  type: 'function',
  function: {
    name: TASKS,
    description: 'Список задач, его видит пользователь. Присылай список целиком: в начале работы из 3 и более этапов и каждый раз, когда этап готов: ему done, следующему doing. Не копи отметки до конца. Пустой список убирает его.',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: { text: { type: 'string', description: 'Коротко, до 8 слов' }, status: { type: 'string', enum: ['todo', 'doing', 'done'] } },
            required: ['text', 'status'],
          },
        },
      },
      required: ['tasks'],
    },
  },
};

const DONE = /^(done|completed?|finished|готово|сделано)$/i;
const DOING = /^(doing|in[_ -]?progress|active|current|в работе|делаю)$/i;
const DROPPED = /^(cancell?ed|skipped|removed|отменено|пропущено)$/i;

/** Слабые модели присылают список по-разному: строками, с другими названиями полей. Понимаем всё похожее. */
export function parseTasks(args: string): Task[] {
  let v: unknown;
  try {
    v = JSON.parse(args || '{}');
  } catch {
    return [];
  }
  let list = Array.isArray(v) ? v : (v as { tasks?: unknown } | null)?.tasks;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      list = String(list).split('\n');
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 30)
    .map((x): Task => {
      const o = (x && typeof x === 'object' ? x : { text: x }) as Record<string, unknown>;
      const raw = String(o.text ?? o.title ?? o.content ?? o.task ?? '').replace(/\s+/g, ' ').trim();
      // Строка с отметкой или номером: «- [x] Сделать», «2. Проверить»
      const box = /^(?:[-*•]\s*)?\[([ xхv✓~-]?)\]\s*/i.exec(raw);
      const text = raw.slice(box?.[0].length ?? 0).replace(/^(?:[-*•]|\d{1,2}[.)])\s+/, '').slice(0, 200);
      const s = String(o.status ?? (o.done === true || o.completed === true || /[xхv✓]/i.test(box?.[1] ?? '') ? 'done' : '')).trim();
      if (DROPPED.test(s)) return { text: '', status: 'todo' };
      return { text, status: DONE.test(s) ? 'done' : DOING.test(s) ? 'doing' : 'todo' };
    })
    .filter((t) => t.text);
}

/** Модель прислала пустой список: он больше не нужен. */
export function clearsTasks(args: string): boolean {
  try {
    const v = JSON.parse(args || '{}');
    const list = Array.isArray(v) ? v : v?.tasks;
    return Array.isArray(list) && !list.length;
  } catch {
    return false;
  }
}

const norm = (t: string) => t.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Сколько задач второго списка было в первом. */
const common = (a: Task[], b: Task[]) => {
  const known = new Set(a.map((t) => norm(t.text)));
  return b.filter((t) => known.has(norm(t.text))).length;
};

/** Новый список поверх прежнего. Модель иногда присылает не всё: одну строку или только оставшееся. */
export function mergeTasks(prev: Task[], next: Task[]): Task[] {
  const same = common(prev, next);
  if (!same || next.length >= prev.length) return next;
  const fresh = new Map(next.map((t) => [norm(t.text), t]));
  // Прислала только то, что изменилось
  if (same === next.length && (next.length === 1 || (next.length === 2 && prev.length > 4))) {
    const moved = next.some((t) => t.status === 'doing');
    return prev.map((t) => fresh.get(norm(t.text)) ?? (moved && t.status === 'doing' ? { ...t, status: 'todo' } : t));
  }
  // Прислала только оставшееся: сделанное не теряем
  return [...prev.filter((t) => t.status === 'done' && !fresh.has(norm(t.text))), ...next];
}

/** Ответ модели на вызов: коротко напоминаем, что сейчас и сколько осталось. */
export function tasksOutput(tasks: Task[]): string {
  const left = tasks.filter((t) => t.status !== 'done');
  if (!left.length) return 'Список показан, всё готово.';
  const now = tasks[currentTask(tasks)];
  return `Список показан. Сейчас: ${now.text}. Осталось: ${left.length}.`;
}

/** Какая задача идёт сейчас. Модель часто отмечает только готовое, тогда это первая неготовая. */
export function currentTask(tasks: Task[]): number {
  const doing = tasks.findIndex((t) => t.status === 'doing');
  return doing >= 0 ? doing : tasks.findIndex((t) => t.status !== 'done');
}

/** Законченные вызовы не меняются, а чат перерисовывается часто: разбираем каждый один раз. */
const read = new WeakMap<ToolRun, Task[]>();
function tasksOfRun(c: ToolRun): Task[] {
  let t = read.get(c);
  if (!t) read.set(c, (t = parseTasks(c.arguments)));
  return t;
}

const listCalls = (steps: AgentStep[]) => steps.flatMap((s) => s.calls).filter((c) => c.name === TASKS && c.status === 'done');

/** Состояние списка после этих шагов. base — список, с которым ответ начался. */
export function tasksIn(steps: AgentStep[], base: Task[] = []): Task[] {
  return listCalls(steps).reduce((list, c) => (tasksOfRun(c).length ? mergeTasks(list, tasksOfRun(c)) : []), base);
}

const left = (list: Task[]) => list.some((t) => t.status !== 'done');
/** Работа, а не чтение ради ответа на вопрос. */
const ACTS = /^(write_file|edit_file|delete_file|move_file|make_\w+|run_command)$/;

/** Список, который видно в этом ответе. Перешедший из прошлого — когда работа правда продолжилась. */
export function shownTasks(m: StoredMessage): Task[] {
  const steps = m.steps ?? [];
  if (!listCalls(steps).length && !m.resumed && !steps.some((s) => s.calls.some((c) => ACTS.test(c.name)))) return [];
  return tasksIn(steps, m.tasks);
}

/** «Продолжай» и похожее: список нужен сразу, а не с первым действием. */
export const wantsMore = (text: string) => /продолж|доделай|доделыв|дальше|continue|go on/i.test(text.slice(0, 60)) && !/\?\s*$/.test(text);

/** Незаконченный список, который достаётся следующему ответу. */
export function carriedTasks(messages: StoredMessage[]): Task[] {
  const answers = messages.filter((m) => m.role === 'assistant').slice(-3).reverse();
  for (const m of answers) {
    // Файлы вернули как были: отметки больше не правда
    if (m.undone) return [];
    if (!m.tasks && !listCalls(m.steps ?? []).length) continue;
    const list = tasksIn(m.steps ?? [], m.tasks);
    return left(list) ? list : [];
  }
  return [];
}

/** Ответы, чей список уже показан ниже, в продолжении той же работы. */
export function movedLists(messages: StoredMessage[]): Set<string> {
  const moved = new Set<string>();
  let last: { id: string; list: Task[] } | undefined;
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    const list = shownTasks(m);
    if (!list.length) continue;
    if (last && m.tasks && common(last.list, list)) moved.add(last.id);
    last = { id: m.id, list };
  }
  return moved;
}

const MARK = { done: 'готово', doing: 'в работе', todo: 'не начато' };
/** Приписка к сообщению человека (видит только модель): от прошлого ответа остался список. */
export const carriedNote = (list: Task[]) =>
  `\n\n(От Synapane: в прошлом ответе остался незаконченный список задач.\n${list.map((t) => `[${MARK[t.status]}] ${t.text}`).join('\n')}\nЭто сообщение продолжает ту работу — сначала пришли весь список через update_tasks с верными отметками и работай дальше. Просят о другом — ответь на просьбу. Список больше не нужен — пришли пустой tasks.)`;

/** Модель закончила ответ, а в списке остались неотмеченные задачи. */
export const unmarkedNote = (list: Task[]) =>
  `(От Synapane: ответ готов, но в списке задач не отмечено: ${list.filter((t) => t.status !== 'done').map((t) => `«${t.text}»`).join(', ')}. Уже сделано — отметь через update_tasks. Не сделано — доделай сейчас. Не нужно — пришли пустой tasks. Ждёшь ответа пользователя — напиши только «жду».)`;
