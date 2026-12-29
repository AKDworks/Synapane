/*
 * Не даёт Windows уснуть, пока идёт работа (настройка «Не давать компьютеру уснуть»).
 * Держит просьбу к Windows отдельный процесс: закроется Synapane — закроется и он, и компьютер снова засыпает как обычно.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

/** Между шагами агента и соседними ответами бывают паузы — отпускаем не сразу. */
const LINGER = 2 * 60_000;
// 0x80000001: «работаем, не засыпай»; экран при этом гаснет как обычно
const SCRIPT = `$k = Add-Type -Name K -PassThru -MemberDefinition '[DllImport("kernel32")] public static extern uint SetThreadExecutionState(uint f);'; $null = $k::SetThreadExecutionState([uint32]2147483649); $k::SetThreadExecutionState([uint32]2147483649); $null = [Console]::In.ReadToEnd()`;

let child: ChildProcess | null = null;
let jobs = 0;
let timer: NodeJS.Timeout | undefined;

/** Началась работа. Возвращает функцию «закончилась». */
export function stayAwake(): () => void {
  jobs++;
  clearTimeout(timer);
  if (!child && process.platform === 'win32') {
    const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const proc = spawn(ps, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child = proc;
    const gone = () => {
      if (child === proc) child = null;
    };
    proc.on('error', gone);
    proc.on('exit', gone);
    proc.stdin!.on('error', () => {});
  }
  let over = false;
  return () => {
    if (over) return;
    over = true;
    if (--jobs === 0) timer = setTimeout(letSleep, LINGER).unref();
  };
}

export function letSleep() {
  clearTimeout(timer);
  child?.stdin?.end();
  child = null;
}
