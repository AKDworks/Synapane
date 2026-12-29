/*
 * Терминал агента: команды PowerShell в рабочей папке (npm install, npm create vite, pip, git…).
 * Каждую команду по умолчанию сначала подтверждает человек (это делает окно, не помощник).
 *
 *  - обычная команда: ждём окончания (не дольше timeout), вывод — модели;
 *  - background: true — для того, что не заканчивается само (npm run dev): процесс живёт дальше,
 *    модели — вывод первых секунд и адрес вроде http://localhost:5173;
 *  - «стоп» в окне и выключение Synapane останавливают команду вместе со всеми её процессами;
 *  - проект удалили или закрыли, освободив видеокарту, — его команды тоже останавливаем: пока процесс
 *    работает в папке, Windows не даёт её удалить.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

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

/** Остановить процесс вместе с детьми (npm запускает node, тот — ещё процессы). Ждать не обязательно. */
export function killTree(proc: ChildProcess): Promise<void> {
  if (!proc.pid || proc.exitCode !== null) return Promise.resolve();
  if (!WIN) {
    proc.kill('SIGTERM');
    return Promise.resolve();
  }
  const pid = String(proc.pid);
  return new Promise((resolve) => execFile('taskkill', ['/PID', pid, '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => resolve()));
}

/** Оболочки, которые запускал агент: по ним находим программы, оставшиеся после команды (Start-Process). */
interface Shell {
  pid: number;
  root: string;
  started: number;
  ended?: number;
}
let shells: Shell[] = [];
const sameRoot = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

interface Proc {
  pid: number;
  parent: number;
  created: number;
  name: string;
  exe: string;
}
function listProcesses(): Promise<Proc[]> {
  const script =
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Where-Object CreationDate | ForEach-Object { ' +
    "'{0}|{1}|{2}|{3}|{4}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.Name, $_.ExecutablePath }";
  return new Promise((resolve) =>
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', timeout: 10_000, maxBuffer: 4 << 20 }, (_e, out) =>
      resolve(
        (out ?? '').split(/\r?\n/).filter(Boolean).map((l) => {
          const [pid, parent, created, name, ...exe] = l.split('|');
          return { pid: Number(pid), parent: Number(parent), created: Number(created), name, exe: exe.join('|') };
        }),
      ),
    ),
  );
}

/** Что можно останавливать: серверы и среды выполнения. Браузер, редактор и другие программы человека не трогаем. */
const RUNTIME = /^(node|bun|deno|esbuild|python[\d.]*|pythonw|py|php|ruby|java|javaw|dotnet|go|cmd|powershell|pwsh|conhost)\.exe$/i;

/** Остановить то, что осталось работать после закончившихся команд. */
async function stopLeftovers(mine: Shell[]) {
  if (!WIN || !mine.length) return;
  const all = await listProcesses();
  const seen = new Set<number>([process.pid]);
  const stop = (parent: number, from: number, to: number, root: string) => {
    for (const p of all) {
      // Номера процессов Windows выдаёт повторно — сверяем ещё и время запуска
      if (p.parent !== parent || seen.has(p.pid) || p.created < from || p.created > to) continue;
      if (!RUNTIME.test(p.name) && !p.exe.toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep)) continue;
      seen.add(p.pid);
      stop(p.pid, p.created, Infinity, root);
      try {
        process.kill(p.pid, 'SIGKILL');
      } catch {
        // уже закончился сам
      }
    }
  };
  for (const s of mine) stop(s.pid, s.started - 1000, s.ended! + 1000, s.root);
}

function startShell(root: string, command: string, cwd: string): ChildProcess {
  const proc = spawnShell(command, cwd);
  if (proc.pid) {
    const s: Shell = { pid: proc.pid, root, started: Date.now() };
    shells.push(s);
    proc.on('exit', () => (s.ended = Date.now()));
  }
  return proc;
}

/**
 * Модели пишут команды как в Linux, а PowerShell из Windows не знает «a && b» и не запускает такую строку вовсе.
 * Переводим: b выполняется, только если a удалась. «&&» в кавычках и скобках не трогаем.
 */
export function forPowerShell(command: string): string {
  const c = command.replace(/(^|[;&|{(\n]\s*)mkdir\s+-p(?=\s)/g, '$1mkdir -Force');
  if (!c.includes('&&') || /@['"]/.test(c)) return c;
  let out = '';
  let part = '';
  let quote = '';
  let depth = 0;
  let open = 0;
  // Потоки и так читаем оба, а «2>&1» портит признак удачи у программ, которые пишут предупреждения
  const step = () => part.replace(/\s*2>&1\s*$/, '').trim();
  const close = () => {
    out += part.trimEnd() + ' } else { $global:LASTEXITCODE = [Math]::Max(1, [int]$LASTEXITCODE) }'.repeat(open);
    part = '';
    open = 0;
  };
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (ch === '`' && quote !== "'") part += ch + (c[++i] ?? '');
    else if (quote) {
      if (ch === quote) quote = '';
      part += ch;
    } else if (ch === '"' || ch === "'") part += quote = ch;
    else if (!depth && c.startsWith('&&', i)) {
      out += step() + '; if ($?) { ';
      part = '';
      open++;
      for (i++; /\s/.test(c[i + 1] ?? ''); ) i++;
    } else if (!depth && (ch === ';' || ch === '\n')) {
      close();
      out += ch;
    } else {
      if ('({'.includes(ch)) depth++;
      if (')}'.includes(ch)) depth--;
      part += ch;
    }
  }
  close();
  return out;
}

function spawnShell(command: string, cwd: string): ChildProcess {
  if (!WIN) return spawn('sh', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  // Удалась ли команда: код выхода программы, а у команд самого PowerShell — признак $?
  const script =
    forPowerShell(command) +
    '\n$synapaneOk = $?; if ($LASTEXITCODE -is [int] -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; if (-not $synapaneOk) { exit 1 }';
  // UTF-8 на выходе (иначе русские буквы ломаются), без полосок прогресса.
  // Команду передаём переменной: через -EncodedCommand Windows отдаёт ошибки разметкой CLIXML, и модель её не понимает
  const start =
    "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; " +
    '$synapaneRun = $env:SYNAPANE_RUN; $env:SYNAPANE_RUN = $null; . ([ScriptBlock]::Create($synapaneRun))';
  return spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', start],
    {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Без вопросов «Ok to proceed? (y)» и без цветов — модель всё равно не может ответить
      env: { ...process.env, CI: '1', npm_config_yes: 'true', FORCE_COLOR: '0', NO_COLOR: '1', SYNAPANE_RUN: script },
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
    const proc = startShell(root, command, cwd);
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

/** Остановить всё, что агент запустил в подходящих папках. Возвращает, сколько фоновых команд остановлено. */
async function stopWhere(match: (root: string) => boolean): Promise<number> {
  const bgs = [...background.values()].filter((b) => match(b.root));
  for (const b of bgs) background.delete(b.id);
  await Promise.all(bgs.map((b) => killTree(b.proc)));
  // Ещё идущие команды не трогаем: их останавливает «стоп»
  const mine = shells.filter((s) => s.ended && match(s.root));
  shells = shells.filter((s) => !mine.includes(s));
  await stopLeftovers(mine);
  return bgs.length;
}

/** Папку закрыли: останавливаем её команды, чтобы Windows дала её удалить. */
export const stopFolderCommands = (root: string) => stopWhere((r) => sameRoot(r, root));
/** Останавливаем команды всех папок, кроме открытой сейчас. */
export const stopOtherCommands = (open: string | null) => stopWhere((r) => !open || !sameRoot(r, open));
/** Выключение Synapane: останавливаем всё, что запускал агент. */
export const stopAllCommands = () => stopWhere(() => true);

/** То же, когда ждать уже нельзя (процесс Synapane завершается). */
export function stopAllCommandsNow() {
  for (const b of background.values()) {
    if (!b.proc.pid || b.proc.exitCode !== null) continue;
    try {
      if (WIN) execFileSync('taskkill', ['/PID', String(b.proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 3000 });
      else b.proc.kill('SIGTERM');
    } catch {
      // уже закончился сам
    }
  }
  background.clear();
}
