/*
 * Тише во время диктовки: пока человек говорит, звук компьютера (музыка, видео) приглушён, потом — как был.
 * Звуком управляет маленький помощник hush.ps1. Закрывается он только концом ввода, а не «убийством»:
 * так он успевает вернуть громкость, даже если Synapane упал.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

/** Сколько помощник ждёт следующей диктовки, прежде чем закрыться. */
const IDLE_MS = 10 * 60_000;
let child: ChildProcess | null = null;
let idle: NodeJS.Timeout | null = null;

export function hush(on: boolean) {
  if (idle) clearTimeout(idle);
  idle = null;
  if (!child) {
    if (!on) return;
    const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const proc = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'hush.ps1')], {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    const gone = () => {
      if (child === proc) child = null;
    };
    proc.on('error', gone);
    proc.on('exit', gone);
    proc.stdin!.on('error', () => {});
    child = proc;
  }
  child.stdin!.write(on ? 'on\n' : 'off\n');
  if (!on) {
    idle = setTimeout(stopHush, IDLE_MS);
    idle.unref();
  }
}

/** Вернуть громкость и закрыть помощника. */
export function stopHush() {
  child?.stdin!.end();
  child = null;
}
