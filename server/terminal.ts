/*
 * Терминал агента: команды PowerShell в рабочей папке (npm install, npm create vite, pip, git…).
 * Каждую команду по умолчанию сначала подтверждает человек (это делает окно, не помощник).
 *
 *  - обычная команда: ждём окончания (не дольше timeout), вывод — модели;
 *  - background: true — для того, что не заканчивается само (npm run dev): процесс живёт дальше,
 *    модели — вывод первых секунд и адрес вроде http://localhost:5173;
 *  - «стоп» в окне и выключение Synapane останавливают команду вместе со всеми её процессами.
 */
import { spawn, type ChildProcess } from 'node:child_process';

const WIN = process.platform === 'win32';
const MAX_OUT = 12_000;
const DEFAULT_TIMEOUT_S = 120;
const MAX_TIMEOUT_S = 600;
/** Сколько ждать фоновую команду, прежде чем ответить модели (раньше — если появился адрес). */
const BG_WAIT_MS = 10_000;
const MAX_BG = 5;

export interface CommandResult {
  ok: boolean;
  output: string;
  exitCode?: number;
  url?: string;
  processId?: string;
}

/** Убираем цвета терминала и «крутилки» (строки, перезаписанные через \r). */
export function plainOutput(s: string): string {
  return s
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1b\][^\x07]*\x07/g, '')
    .split('\n')
    .map((l) => l.replace(/\r$/, '').split('\r').pop() ?? '')
    .join('\n');
}

/** Длинный вывод: начало и конец (там обычно ошибка), середину выкидываем. */
function clip(s: string): string {
  if (s.length <= MAX_OUT) return s;
  return s.slice(0, 2000) + `\n… (пропущено ${s.length - MAX_OUT} символов) …\n` + s.slice(-(MAX_OUT - 2000));
}

const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}[^\s'")\]]*/;
const findUrl = (s: string) => s.match(URL_RE)?.[0].replace('0.0.0.0', 'localhost').replace(/[.,;]+$/, '');

/** Остановить процесс вместе с детьми (npm запускает node, тот — ещё процессы). */
export function killTree(proc: ChildProcess) {
  if (!proc.pid || proc.exitCode !== null) return;
  if (WIN) spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else proc.kill('SIGTERM');
}

function startShell(command: string, cwd: string): ChildProcess {
  if (!WIN) return spawn('sh', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  // UTF-8 на выходе (иначе русские буквы ломаются), без полосок прогресса; код выхода программы — наружу
  const script =
    "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8\n" +
    command +
    '\nif ($LASTEXITCODE -is [int] -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }';
  return spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Без вопросов «Ok to proceed? (y)» и без цветов — модель всё равно не может ответить
      env: { ...process.env, CI: '1', npm_config_yes: 'true', FORCE_COLOR: '0', NO_COLOR: '1' },
    },
  );
}

// ---------- Фоновые процессы ----------

interface Background {
  id: string;
  root: string;
  command: string;
  proc: ChildProcess;
  out: string;
  /** Сколько вывода модель уже видела. */
  seen: number;
  url?: string;
}
const background = new Map<string, Background>();
let bgCounter = 0;

/**
 * Команды, которые остановили бы сам Synapane: он работает на Node.js, модель — в llama-server.
 * «Остановить все node» (Get-Process node | Stop-Process, taskkill /IM node.exe) убивает и помощник Synapane.
 */
const STOP = /\b(stop-process|spps|taskkill|kill|killall|pkill)\b/i;
const OURS = /\b(node|llama-server|powershell|pwsh|msedge)(\.exe)?\b/i;
export function killsSynapane(command: string): boolean {
  return STOP.test(command) && OURS.test(command) && !/\bkill-port\b/i.test(command);
}

/** Выполнить команду. root — рабочая папка (для учёта фоновых), cwd — где запускать. */
export function runCommand(
  root: string,
  cwd: string,
  command: string,
  opts: { background?: boolean; timeoutS?: number; signal?: AbortSignal },
): Promise<CommandResult> {
  if (killsSynapane(command))
    return Promise.resolve({
      ok: false,
      output:
        'Не выполнено: команда остановила бы сам Synapane (он работает на Node.js) и модель. ' +
        'Останавливай только свои фоновые команды — stop_command с их id. Занят порт — запусти сервер на другом.',
    });
  if (opts.background && [...background.values()].filter((b) => b.root === root).length >= MAX_BG)
    return Promise.resolve({
      ok: false,
      output: `Уже запущено ${MAX_BG} фоновых команд. Останови ненужные (stop_command).`,
    });
  return new Promise((resolve) => {
    const proc = startShell(command, cwd);
    let out = '';
    let done = false;
    const take = (b: Buffer) => {
      out += b.toString('utf8');
      if (out.length > 400_000) out = out.slice(-200_000);
      if (bg) {
        bg.out = out;
        bg.url ??= findUrl(plainOutput(out));
      }
    };
    proc.stdout!.on('data', take);
    proc.stderr!.on('data', take);

    const finish = (r: CommandResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve(r);
    };
    const onAbort = () => {
      killTree(proc);
      if (bg) background.delete(bg.id);
      finish({ ok: false, output: clip(plainOutput(out)) + '\n(остановлено пользователем)' });
    };
    opts.signal?.addEventListener('abort', onAbort);

    let bg: Background | null = null;
    let timer: NodeJS.Timeout | undefined;
    let poll: NodeJS.Timeout | undefined;

    proc.on('error', (e) => finish({ ok: false, output: 'Команда не запустилась: ' + e.message }));
    proc.on('exit', (code) => {
      if (bg) {
        // Фоновая закончилась сама (обычно — ошибка): запись остаётся, пока модель не прочитает
        bg.out = out + `\n(процесс завершился, код ${code})`;
      }
      finish({
        ok: code === 0,
        exitCode: code ?? undefined,
        output: clip(plainOutput(out).trim()) + (code === 0 ? '' : `\n(код выхода ${code})`),
        ...(bg ? { processId: bg.id } : {}),
      });
    });

    if (opts.background) {
      bg = { id: `bg${++bgCounter}`, root, command, proc, out: '', seen: 0 };
      background.set(bg.id, bg);
      const started = Date.now();
      // Отвечаем, как только появился адрес (и ещё полсекунды на остаток вывода) или прошло 10 с
      let urlAt = 0;
      poll = setInterval(() => {
        if (bg!.url && !urlAt) urlAt = Date.now();
        if ((urlAt && Date.now() - urlAt > 500) || Date.now() - started > BG_WAIT_MS) {
          bg!.seen = out.length;
          finish({
            ok: true,
            output:
              `Запущено в фоне (id ${bg!.id}).` +
              (bg!.url ? ` Адрес: ${bg!.url}` : '') +
              '\n' +
              clip(plainOutput(out).trim()),
            url: bg!.url,
            processId: bg!.id,
          });
        }
      }, 250);
    } else {
      const limit = Math.min(MAX_TIMEOUT_S, Math.max(5, opts.timeoutS ?? DEFAULT_TIMEOUT_S));
      timer = setTimeout(() => {
        killTree(proc);
        finish({
          ok: false,
          output:
            clip(plainOutput(out).trim()) +
            `\n(команда не закончилась за ${limit} с — остановлена. То, что работает постоянно, например dev-сервер, запускай с background: true)`,
        });
      }, limit * 1000);
    }
  });
}

/** Новый вывод фоновой команды. */
export function readOutput(root: string, id: string): CommandResult {
  const bg = background.get(id);
  if (!bg || bg.root !== root) return { ok: false, output: `Фоновой команды ${id} нет. Запущены: ${listIds(root)}.` };
  const fresh = plainOutput(bg.out.slice(bg.seen)).trim();
  bg.seen = bg.out.length;
  const ended = bg.proc.exitCode !== null;
  if (ended) background.delete(id);
  return {
    ok: true,
    output: (fresh ? clip(fresh) : '(нового вывода нет)') + (ended ? '\n(процесс уже завершился)' : ''),
    url: bg.url,
    processId: id,
  };
}

export function stopCommand(root: string, id: string): CommandResult {
  const bg = background.get(id);
  if (!bg || bg.root !== root) return { ok: false, output: `Фоновой команды ${id} нет. Запущены: ${listIds(root)}.` };
  killTree(bg.proc);
  background.delete(id);
  return { ok: true, output: `Остановлено: ${bg.command}`, processId: id };
}

function listIds(root: string): string {
  const ids = [...background.values()].filter((b) => b.root === root).map((b) => `${b.id} (${b.command})`);
  return ids.length ? ids.join(', ') : 'ничего';
}

/** Выключение Synapane: останавливаем всё, что запускал агент. */
export function stopAllCommands() {
  for (const b of background.values()) killTree(b.proc);
  background.clear();
}
