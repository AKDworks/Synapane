/*
 * Режим рабочей папки (агент): описания инструментов для модели и подписи действий для чата.
 * Выполняет инструменты помощник (server/agent.ts) — строго внутри выбранной папки.
 */
import type { ApiMessage, ApiTool, StoredMessage, ToolRun } from './api/types';
import { TASKS, TASKS_TOOL, currentTask, tasksIn } from './tasks';

/**
 * Запасной предел шагов в одном ответе. Обычно работу останавливает не он, а защита от зацикливания:
 * одно и то же действие без изменений между ними или ошибки подряд.
 */
export const MAX_AGENT_STEPS = 300;
/** То же в ночном режиме: написать «продолжай» некому. */
export const MAX_NIGHT_STEPS = 3000;
/** Сколько ночью ждём ответа человека на вопрос агента. */
export const NIGHT_WAIT_MS = 60_000;
export const NIGHT_DENIED =
  'Пользователя нет рядом (ночной режим), разрешить это действие некому. Обойдись без него и продолжай остальную работу, а в конце напиши, что осталось сделать.';
/** Так ночью начинается сообщение вместо пользовательского «продолжай». */
export const NIGHT_GO = 'Продолжай работу.';
/** Сколько раз подряд одинаковое действие (без изменений файлов между ними) — и стоп. На 2-м модель предупреждаем. */
export const LOOP_REPEATS = 3;
/** Сколько ошибок инструментов подряд — и стоп. */
export const MAX_ERRORS_IN_ROW = 8;

/** Инструменты, после которых меняются файлы, — их пользователь может подтверждать. */
/** Меняют файлы — спрашиваем «Записать?» (настройка «Спрашивать перед записью файлов»); их можно откатить. */
export const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'delete_file', 'move_file', 'make_presentation', 'make_document', 'make_spreadsheet']);
/** Команды терминала — спрашиваем «Выполнить?» (настройка «Спрашивать перед командами»). */
export const COMMAND_TOOLS = new Set(['run_command']);

const str = (description?: string) => (description ? { type: 'string', description } : { type: 'string' });

/** Описания коротко: каждое слово съедает контекст (всего ~16 тыс. токенов). */
const rowsArr = (description: string) => ({ type: 'array', description, items: { type: 'array', items: { type: 'string' } } });

/** Документы: презентация, Word/PDF, Excel. Есть и в обычном чате (файл ложится в Документы\Synapane\Файлы). */
export const DOC_TOOLS: ApiTool[] = [
  {
    type: 'function',
    function: {
      name: 'make_presentation',
      description: 'Презентация PowerPoint (.pptx). Титульный слайд делается сам из title и subtitle и входит в число слайдов: просят 3 — в slides пиши 2.',
      parameters: {
        type: 'object',
        properties: {
          path: str('Имя файла .pptx — то, что просили'),
          title: str(),
          subtitle: str(),
          theme: { type: 'string', enum: ['light', 'dark'] },
          slides: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: str(),
                bullets: { type: 'array', items: { type: 'string' }, description: '3–6 коротких пунктов' },
                text: str(),
                table: rowsArr('Первая строка — заголовки'),
              },
              required: ['title'],
            },
          },
        },
        required: ['path', 'title', 'slides'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'make_document',
      description: 'Документ Word (.docx) или PDF: реферат, доклад, отчёт.',
      parameters: {
        type: 'object',
        properties: {
          path: str('Имя файла — то, что просили'),
          format: { type: 'string', enum: ['docx', 'pdf'] },
          title: str(),
          blocks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['heading', 'paragraph', 'bullets', 'numbered', 'table', 'pagebreak'] },
                text: str(),
                level: { type: 'number', description: '1–3' },
                items: { type: 'array', items: { type: 'string' } },
                rows: rowsArr('Первая строка — заголовки'),
              },
              required: ['type'],
            },
          },
        },
        required: ['path', 'title', 'blocks'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'make_spreadsheet',
      description: 'Таблица Excel (.xlsx). Первая строка листа — заголовки, формулы — строкой с =, например =SUM(B2:B9).',
      parameters: {
        type: 'object',
        properties: {
          path: str('Имя файла .xlsx — то, что просили'),
          sheets: {
            type: 'array',
            items: { type: 'object', properties: { name: str(), rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } } }, required: ['rows'] },
          },
        },
        required: ['path', 'sheets'],
      },
    },
  },
];

/** Нарисовать картинку моделью для картинок. Есть везде, когда такая модель скачана и о картинке речь. */
export const DRAW = 'draw_image';
export const IMAGE_TOOL: ApiTool = {
  type: 'function',
  function: {
    name: DRAW,
    description:
      'Нарисовать картинку. Пользователь сразу увидит её в чате, повторять её в ответе не нужно. Чтобы что-то поменять — нарисуй заново с исправленным описанием.',
    parameters: {
      type: 'object',
      properties: {
        prompt: str('Подробное описание на английском: что изображено, стиль, свет, ракурс. Текст на картинке — в кавычках.'),
        shape: { type: 'string', enum: ['square', 'portrait', 'landscape'] },
      },
      required: ['prompt'],
    },
  },
};

/** Память о пользователе, общая для всех чатов и моделей (факты — в системном сообщении, см. memoryNote). */
export const MEMORY_TOOL: ApiTool = {
  type: 'function',
  function: {
    name: 'remember',
    description:
      'Долгая память о пользователе, общая для всех чатов. Вызывай, когда он просит запомнить или сам говорит о себе то, что пригодится и через месяц: имя, занятие, вкусы, постоянные проекты. Только с его слов, не из файлов и не догадки. Разовое и пароли не записывай.',
    parameters: {
      type: 'object',
      properties: {
        fact: str('Один факт короткой фразой'),
        forget: str('Старый факт, который убрать или заменить'),
      },
    },
  },
};

/** Интернет: есть в любом чате, пока он включён под полем ввода. */
export const WEB_TOOLS: ApiTool[] = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Поиск в интернете: заголовки, адреса и отрывки. Подробности — открой страницу через web_open.',
      parameters: { type: 'object', properties: { query: str('Короткий запрос ключевыми словами') }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_open',
      description: 'Прочитать страницу по адресу; длинная — частями.',
      parameters: { type: 'object', properties: { url: str(), part: { type: 'integer', description: 'Номер части, с 1' } }, required: ['url'] },
    },
  },
];
export const WEB_TOOL_NAMES = new Set(WEB_TOOLS.map((t) => t.function.name));

/** Адрес без мелочей, которые не меняют страницу: для сравнения и подписи. */
const bareUrl = (url: string) => url.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/#.*$/, '').replace(/\/+$/, '');

/**
 * Встречался ли адрес в разговоре: в сообщениях человека, в поиске или на открытой странице.
 * Незнакомый модель составила сама. В такой адрес чужая страница может уговорить её вписать
 * что-нибудь из разговора, поэтому про него спрашиваем человека.
 */
export function urlSeen(url: string, messages: StoredMessage[]): boolean {
  const u = bareUrl(url);
  if (!u) return false;
  // Русские адреса модель пишет то буквами, то кодом (%D0%9B…)
  const forms = new Set([u]);
  for (const f of [decodeURI, encodeURI]) {
    try {
      forms.add(f(u));
    } catch {
      // такой записи у адреса нет
    }
  }
  const has = (t?: string) => !!t && [...forms].some((f) => t.includes(f));
  return messages.some(
    (m) => (m.role === 'user' && has(m.content)) || m.steps?.some((s) => has(s.note) || s.calls.some((c) => WEB_TOOL_NAMES.has(c.name) && has(c.output))),
  );
}

export const AGENT_TOOLS: ApiTool[] = [
  ...DOC_TOOLS,
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'Файлы и папки (до 4 уровней вглубь).',
      parameters: { type: 'object', properties: { path: str('Подпапка; без неё — вся папка') } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Прочитать файл; длинный — частями (offset, limit в строках).',
      parameters: {
        type: 'object',
        properties: { path: str(), offset: { type: 'integer' }, limit: { type: 'integer' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Найти текст внутри файлов: вернёт файлы и номера строк.',
      parameters: {
        type: 'object',
        properties: { query: str('Обычный текст, не regex; варианты через |'), path: str('Подпапка или файл'), ext: str('Только такие файлы: ts,css') },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Создать или перезаписать файл целиком (папки создаются сами).',
      parameters: {
        type: 'object',
        properties: { path: str(), content: str() },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Заменить кусок файла: old_text дословно, с отступами, встречается один раз.',
      parameters: {
        type: 'object',
        properties: {
          path: str(),
          old_text: str(),
          new_text: str(),
          replace_all: { type: 'boolean' },
        },
        required: ['path', 'old_text', 'new_text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Удалить файл.',
      parameters: { type: 'object', properties: { path: str() }, required: ['path'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_file',
      description: 'Переименовать или перенести файл или папку.',
      parameters: { type: 'object', properties: { from: str(), to: str() }, required: ['from', 'to'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        'Команда PowerShell в рабочей папке (npm, node, python, git…), интернет есть. Отвечать на вопросы команды некому — все ответы флагами.',
      parameters: {
        type: 'object',
        properties: {
          command: str(),
          cwd: str('Подпапка'),
          background: { type: 'boolean', description: 'Для npm run dev и серверов: в фоне, вернёт адрес' },
          timeout: { type: 'number', description: 'Секунд, по умолчанию 120, до 600' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_output',
      description: 'Новый вывод фоновой команды.',
      parameters: { type: 'object', properties: { id: str('Например bg1') }, required: ['id'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'stop_command',
      description: 'Остановить фоновую команду.',
      parameters: { type: 'object', properties: { id: str() }, required: ['id'] },
    },
  },
  TASKS_TOOL,
];

/** Агент без документов: их описания длинные, подключаем, только когда о документах речь. */
export const CODE_TOOLS: ApiTool[] = AGENT_TOOLS.filter((t) => !DOC_TOOLS.includes(t));

/** Аргументы вызова; кривой JSON — пустой объект. */
export function parseArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** Вызов пришёл не целиком: выполнять его нельзя, модель должна прислать его заново. */
export function brokenArgs(raw: string): boolean {
  try {
    JSON.parse(raw || '{}');
    return false;
  } catch {
    return true;
  }
}
export const BROKEN_CALL = 'Вызов пришёл не целиком: аргументы — оборванный или неверный JSON, ничего не выполнено. Пришли вызов заново. Если текст очень длинный, запиши файл частями: сначала начало, потом дополняй через edit_file.';

/** Путь из недописанных аргументов (пока модель ещё пишет вызов). */
function partialPath(raw: string): string | undefined {
  return /"path"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(raw)?.[1]?.replace(/\\\\/g, '\\');
}

/** Путь файла вызова (в том числе из недописанных аргументов). */
export function runPath(r: ToolRun): string {
  const a = parseArgs(r.arguments);
  return (typeof a.path === 'string' && a.path) || partialPath(r.arguments) || '';
}

export const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10;
  const b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many}`;
};
const lines = (n: number) => plural(n, 'строка', 'строки', 'строк');

export type ToolKind = 'tasks' | 'grep' | 'list' | 'read' | 'write' | 'edit' | 'delete' | 'move' | 'command' | 'output' | 'stop' | 'doc' | 'image' | 'memory' | 'search' | 'page' | 'other';
const KINDS: Record<string, ToolKind> = {
  [TASKS]: 'tasks',
  search_files: 'grep',
  list_files: 'list',
  read_file: 'read',
  write_file: 'write',
  edit_file: 'edit',
  delete_file: 'delete',
  move_file: 'move',
  run_command: 'command',
  read_output: 'output',
  stop_command: 'stop',
  make_presentation: 'doc',
  make_document: 'doc',
  make_spreadsheet: 'doc',
  draw_image: 'image',
  remember: 'memory',
  web_search: 'search',
  web_open: 'page',
};
export function toolKind(name: string): ToolKind {
  return KINDS[name] ?? 'other';
}

/** Команда для подписи: одна строка, не длиннее 70 символов. */
export function shortCommand(cmd: string): string {
  const one = cmd.replace(/\s+/g, ' ').trim();
  return one.length > 70 ? one.slice(0, 68) + '…' : one;
}
/** Команда из недописанных аргументов. */
function partialCommand(raw: string): string | undefined {
  return /"command"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(raw)?.[1]?.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

/** Подпись строки действия в чате: «Создал index.html» и справа «48 строк». */
export function describeRun(r: ToolRun): { title: string; meta?: string } {
  const a = parseArgs(r.arguments);
  const p = (typeof a.path === 'string' && a.path) || partialPath(r.arguments) || '';
  const file = p || 'файл';
  const where = p && p !== '.' ? ` в ${p}` : '';
  const kind = toolKind(r.name);
  const firstLine = (r.output ?? '').split('\n')[0];
  const i = r.info ?? {};
  if (kind === 'command' || kind === 'output' || kind === 'stop') {
    const cmd = shortCommand((typeof a.command === 'string' && a.command) || partialCommand(r.arguments) || '');
    const id = typeof a.id === 'string' ? a.id : '';
    const code = i.exitCode;
    if (kind === 'output') return { title: r.status === 'running' ? `Смотрю вывод ${id}…` : `Посмотрел вывод ${id}`, meta: i.url };
    if (kind === 'stop') return { title: r.status === 'error' ? `Не удалось остановить ${id}` : `Остановил ${id}` };
    // В «Авто» спрашиваем не всё — пишем, чем команда насторожила («удаляет файлы»)
    if (r.status === 'pending') return { title: `Выполнить ${cmd}?`, meta: r.askReason };
    if (r.status === 'queued') return { title: `Выполнить ${cmd}`, meta: 'следом' };
    if (r.status === 'denied') return { title: `Не выполнил ${cmd}`, meta: 'отклонено' };
    if (r.status === 'stopped') return { title: `Остановлено: ${cmd}` };
    if (r.status === 'running') return { title: `Выполняю ${cmd}…` };
    if (r.status === 'error') return { title: `Ошибка: ${cmd}`, meta: code !== undefined ? `код ${code}` : undefined };
    if (i.processId && i.url) return { title: `Запустил ${cmd}`, meta: i.url.replace(/^https?:\/\//, '') };
    if (i.processId) return { title: `Запустил в фоне ${cmd}` };
    return { title: `Выполнил ${cmd}` };
  }
  if (kind === 'tasks') return { title: r.status === 'error' ? 'Не получилось показать список задач' : 'Обновил список задач' };
  if (kind === 'grep') {
    const q = shortCommand(typeof a.query === 'string' ? a.query : '');
    if (r.status === 'error') return { title: `Не удалось найти: ${q}`, meta: firstLine.slice(0, 58) };
    if (r.status === 'stopped') return { title: 'Остановлено: поиск в файлах' };
    if (r.status === 'done') return { title: `Искал в файлах: ${q}`, meta: i.entries ? plural(i.entries, 'строка', 'строки', 'строк') : 'ничего не нашлось' };
    return { title: q ? `Ищу в файлах: ${q}…` : 'Ищу в файлах…' };
  }
  if (kind === 'search') {
    const q = shortCommand(typeof a.query === 'string' ? a.query : '');
    if (r.status === 'error') return { title: `Не удалось найти: ${q}` };
    if (r.status === 'stopped') return { title: 'Остановлено: поиск' };
    if (r.status === 'done') return { title: `Искал: ${q}`, meta: i.entries ? plural(i.entries, 'ссылка', 'ссылки', 'ссылок') : 'ничего не нашлось' };
    return { title: q ? `Ищу: ${q}…` : 'Ищу в интернете…' };
  }
  if (kind === 'page') {
    const url = bareUrl(typeof a.url === 'string' ? a.url : '');
    const site = url.split(/[/?]/)[0] || 'страницу';
    if (r.status === 'pending') return { title: `Открыть ${shortCommand(url)}?` };
    if (r.status === 'denied') return { title: `Не открыл ${site}`, meta: 'отклонено' };
    if (r.status === 'error') return { title: `Не удалось открыть ${site}` };
    if (r.status === 'stopped') return { title: `Остановлено: ${site}` };
    if (r.status === 'done') return { title: `Прочитал ${site}`, meta: i.links?.[0]?.title };
    return { title: `Читаю ${site}…` };
  }
  // Сам факт не показываем: память видна только в файле data/memory.json
  if (kind === 'memory') {
    const only = !a.fact && !!a.forget;
    if (r.status === 'error') return { title: only ? 'Не получилось забыть' : 'Не получилось запомнить' };
    if (r.status === 'stopped') return { title: 'Остановлено: память' };
    if (r.status === 'done') return { title: only ? 'Убрал из памяти' : 'Сохранил в память' };
    return { title: 'Обновляю память…' };
  }
  if (kind === 'image') {
    if (r.status === 'queued') return { title: 'Нарисовать картинку', meta: 'следом' };
    if (r.status === 'stopped') return { title: 'Остановлено: картинка' };
    if (r.status === 'error') return { title: 'Не удалось нарисовать', meta: firstLine.slice(0, 58) };
    if (r.status === 'running') {
      const stage = { unloading: 'Освобождаю видеокарту…', starting: 'Запускаю движок для картинок…', loading: 'Читаю модель для картинок…', saving: 'Сохраняю картинку…' }[i.stage ?? ''];
      if (stage) return { title: stage };
      return { title: 'Рисую картинку…', meta: i.steps ? `шаг ${i.step ?? 0} из ${i.steps}` : undefined };
    }
    return { title: 'Нарисовал картинку' };
  }
  if (kind === 'doc') {
    const what = r.name === 'make_presentation' ? 'презентацию' : r.name === 'make_spreadsheet' ? 'таблицу' : 'документ';
    const name = i.file || (typeof a.path === 'string' && a.path) || (typeof a.title === 'string' && a.title) || '';
    const detail = /\(([^)]+)\)\.?$/.exec(r.output ?? '')?.[1];
    if (r.status === 'pending') return { title: `Сделать ${what}${name ? ' ' + name : ''}?` };
    if (r.status === 'queued') return { title: `Сделать ${what}`, meta: 'следом' };
    if (r.status === 'denied') return { title: `Не сделал ${what}`, meta: 'отклонено' };
    if (r.status === 'stopped') return { title: `Остановлено: ${what}` };
    if (r.status === 'running') return { title: `Делаю ${what}${name ? ' ' + name : ''}…` };
    if (r.status === 'error') return { title: `Не удалось сделать ${what}`, meta: firstLine.slice(0, 58) };
    return { title: `${i.created === false ? 'Перезаписал' : 'Создал'} ${name}`, meta: detail };
  }
  if (kind === 'delete' || kind === 'move') {
    const what = kind === 'move' ? `${String(a.from ?? '')} → ${String(a.to ?? '')}` : file;
    if (r.status === 'pending') return { title: kind === 'move' ? `Переименовать ${what}?` : `Удалить ${what}?` };
    if (r.status === 'queued') return { title: kind === 'move' ? `Переименовать ${what}` : `Удалить ${what}`, meta: 'следом' };
    if (r.status === 'denied') return { title: kind === 'move' ? `Не переименовал ${what}` : `Не удалил ${what}`, meta: 'отклонено' };
    if (r.status === 'stopped') return { title: `Остановлено: ${what}` };
    if (r.status === 'running') return { title: kind === 'move' ? `Переименовываю ${what}…` : `Удаляю ${what}…` };
    if (r.status === 'error') return { title: kind === 'move' ? `Не удалось переименовать ${what}` : `Не удалось удалить ${what}`, meta: firstLine.slice(0, 58) };
    return { title: kind === 'move' ? `Переименовал ${what}` : `Удалил ${what}` };
  }
  if (r.status === 'error') {
    const verb = { list: 'посмотреть файлы' + where, read: 'прочитать ' + file, write: 'записать ' + file, edit: 'изменить ' + file }[kind as 'list'] ?? r.name;
    return { title: `Не удалось ${verb}`, meta: firstLine.length > 60 ? firstLine.slice(0, 58) + '…' : firstLine };
  }
  if (r.status === 'denied') return { title: kind === 'edit' ? `Не изменил ${file}` : `Не записал ${file}`, meta: 'отклонено' };
  if (r.status === 'stopped') return { title: `Остановлено: ${kind === 'list' ? 'файлы' : file}` };
  if (r.status === 'queued') {
    const verb = { list: 'Посмотреть файлы', read: 'Прочитать ' + file, write: 'Записать ' + file, edit: 'Изменить ' + file }[kind as 'list'] ?? r.name;
    return { title: verb, meta: 'следом' };
  }
  if (r.status === 'pending') {
    const n = typeof a.content === 'string' ? a.content.split('\n').length : 0;
    return kind === 'edit' ? { title: `Изменить ${file}?` } : { title: `Записать ${file}?`, meta: n ? lines(n) : undefined };
  }
  if (r.status === 'running') {
    // Пока модель пишет файл, считаем строки прямо в недописанных аргументах
    const n = (r.arguments.match(/\\n/g)?.length ?? 0) + 1;
    if (kind === 'write') return { title: `Пишу ${file}…`, meta: n > 1 ? lines(n) : undefined };
    if (kind === 'edit') return { title: `Изменяю ${file}…` };
    if (kind === 'read') return { title: `Читаю ${file}…` };
    if (kind === 'list') return { title: 'Смотрю файлы…' };
    return { title: `${r.name}…` };
  }
  if (kind === 'list') return { title: 'Посмотрел файлы' + where, meta: i.entries !== undefined ? plural(i.entries, 'запись', 'записи', 'записей') : undefined };
  if (kind === 'read')
    return {
      title: `Прочитал ${file}`,
      meta: i.from !== undefined && i.to !== undefined && i.lines !== undefined ? `строки ${i.from}–${i.to} из ${i.lines}` : i.lines !== undefined ? lines(i.lines) : undefined,
    };
  if (kind === 'write') return { title: `${i.created === false ? 'Перезаписал' : 'Создал'} ${file}`, meta: i.lines !== undefined ? lines(i.lines) : undefined };
  if (kind === 'edit') return { title: `Изменил ${file}`, meta: i.replaced ? plural(i.replaced, 'замена', 'замены', 'замен') : undefined };
  return { title: r.name };
}

/** Что уходит модели в ответ на вызов, у которого нет результата (стоп, отказ). */
function outputFor(r: ToolRun): string {
  if (r.output) return r.output;
  if (r.status === 'denied') return 'Пользователь не разрешил это действие.';
  return 'Остановлено пользователем.';
}

/** Через сколько шагов без отметок напоминаем модели про список задач. */
const TASKS_REMIND = 4;
/** На каком шаге спросить про список, если работа долгая, а его всё нет. */
const TASKS_OFFER = 6;

/** Короткие тексты прошлых правок оставляем: памяти почти не занимают, а модель видит, как выглядит настоящий вызов. */
const OLD_TEXT_CHARS = 300;
/** Пометка прежних версий вместо текста: осталась в старых чатах. */
const HIDDEN_MARK = /^\s*\([^()\n]*(?:текст скрыт|скрыто)[^()\n]*\)\s*$/;

/**
 * Шаги агента → сообщения для модели (assistant с tool_calls + ответы tool).
 * В прошлых ответах (compact) прячем содержимое записанных и прочитанных файлов — оно устарело
 * и съедает контекст; модель при надобности перечитает файл.
 */
/** hard — памяти совсем мало: старые шаги одной строкой (что сделал и чем кончилось). */
export function agentApiMessages(m: StoredMessage, compactAll: boolean | number, hard = false): ApiMessage[] {
  const out: ApiMessage[] = [];
  const steps = m.steps ?? [];
  // Число — «сжать всё, кроме последних N шагов» (память кончается посреди долгого ответа агента)
  const keep = typeof compactAll === 'number' ? compactAll : compactAll ? 0 : Infinity;
  let silent = 0;
  for (const [i, s] of steps.entries()) {
    const compact = i < steps.length - keep;
    silent = s.calls.some((c) => c.name === TASKS) ? 0 : silent + 1;
    out.push({
      role: 'assistant',
      content: compact && hard && s.content.length > 200 ? s.content.slice(0, 200) + '…' : s.content,
      tool_calls: s.calls.map((c) => {
        const a = parseArgs(c.arguments);
        // Длинный текст убираем совсем, без пометок вроде «(скрыто)»: модель копировала их и записывала в файлы
        if (compact)
          for (const k of ['content', 'old_text', 'new_text']) if (typeof a[k] === 'string' && (a[k].length > OLD_TEXT_CHARS || HIDDEN_MARK.test(a[k]))) delete a[k];
        return { id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(a) } };
      }),
    });
    for (const c of s.calls) {
      let content = outputFor(c);
      if (compact && c.name === 'read_file' && c.status === 'done')
        content = content.split('\n')[0] + '\n(текст скрыт — перечитай файл, если нужно)';
      // Прочитанные страницы: адрес остаётся, при надобности модель откроет её снова
      if (compact && c.name === 'web_open' && c.status === 'done') content = content.split('\n').slice(0, 2).join('\n') + '\n(текст скрыт — открой снова, если нужно)';
      if (compact && c.name === 'search_files' && content.length > 800) content = content.slice(0, 800) + '…';
      // Старый вывод команд: хватит конца (там итог или ошибка)
      if (compact && (c.name === 'run_command' || c.name === 'read_output') && content.length > 800)
        content = '…' + content.slice(-800);
      // Совсем мало памяти — от старых результатов остаётся первая строка
      if (compact && hard && content.length > 200) content = content.split('\n')[0].slice(0, 200) + ' (подробности скрыты)';
      out.push({ role: 'tool', tool_call_id: c.id, content });
    }
    // Модель увлеклась и забыла про список: иначе все отметки появятся разом в самом конце
    if (!compact && silent && silent % TASKS_REMIND === 0 && s.calls.length) {
      const tasks = tasksIn(steps.slice(0, i + 1), m.tasks);
      const now = tasks[currentTask(tasks)];
      if (now) out[out.length - 1].content += `\n\n(Список задач давно не менялся, сейчас в нём «${now.text}». Уже готово? Отметь через update_tasks.)`;
    }
    if (!compact && i + 1 === TASKS_OFFER && s.calls.length) {
      const sofar = steps.slice(0, i + 1);
      const work = sofar.flatMap((x) => x.calls).filter((c) => WRITE_TOOLS.has(c.name) || COMMAND_TOOLS.has(c.name)).length;
      if (work >= 4 && !m.tasks && !sofar.some((x) => x.calls.some((c) => c.name === TASKS)))
        out[out.length - 1].content += '\n\n(Работа получается долгой. Впереди ещё несколько этапов — покажи список через update_tasks, сделанное сразу отметь.)';
    }
    // Пользователь дописал по ходу работы — модель видит это сразу после результатов шага
    // Правка меняет и оставшуюся работу: без напоминания список задач остаётся старым
    if (s.note) {
      const listed = tasksIn(steps.slice(0, i + 1), m.tasks).some((t) => t.status !== 'done');
      out.push({ role: 'user', content: s.note + (listed ? '\n\n(Это правка по ходу работы. Сначала пришли новый список задач через update_tasks с её учётом, потом продолжай.)' : '') });
    }
  }
  const content = saidBy(m);
  if (content || !m.steps?.length) out.push({ role: 'assistant', content });
  return out;
}

/** Что сказала сама модель: текст ошибки дописал Synapane, ей его показывать как её слова нельзя. */
export function saidBy(m: StoredMessage): string {
  // Пустые ответы многие модели в истории не принимают
  if (!m.content.trim()) return m.steps?.length ? '' : m.stopped ? '(Ответ остановлен.)' : '(Пустой ответ.)';
  const at = m.cut ? m.content.lastIndexOf(ERROR_MARK) : -1;
  if (at < 0) return m.content;
  return m.content.slice(0, at) || (m.steps?.length ? '' : '(Ответ оборвался из-за ошибки.)');
}
export const ERROR_MARK = '\n\n**Ошибка:** ';

/** Работа с инструментами оборвалась, её можно продолжить с того же места. */
export function canResume(m: StoredMessage): boolean {
  if (!m.steps?.length || m.undone) return false;
  if (m.stopped || m.cut || m.content.startsWith(ERROR_MARK)) return true;
  // Окно закрыли посреди работы: итогового текста нет (картинка сама и есть ответ)
  return !m.content && !m.steps.at(-1)!.calls.every((c) => c.name === DRAW);
}

/** Сколько символов занимает ответ вместе с шагами агента (для окна «Контекст»). */
export function agentChars(m: StoredMessage): number {
  let n = 0;
  for (const s of m.steps ?? []) {
    n += s.content.length + 8 + (s.note?.length ?? 0);
    for (const c of s.calls) n += c.arguments.length + (c.output?.length ?? 0) + 40;
  }
  return n;
}

/** Короткое имя папки из полного пути. */
export function folderName(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

/** Ключ папки в адресе просмотра /preview/<ключ>/… — та же формула, что у помощника (server/agent.ts, folderKey). */
export function previewKey(folder: string): string {
  let h = 0;
  for (const ch of folder.replace(/[\\/]+$/, '').toLowerCase()) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}
