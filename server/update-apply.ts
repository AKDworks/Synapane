/*
 * Второй шаг обновления, отдельный процесс: ждёт, пока Synapane выключится, меняет файлы на новые и запускает его.
 * Новая версия не ответила — возвращает прежнюю. Запускает его update.ts.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [next, pid, port, version, logFile] = process.argv.slice(2);
const ROOT = path.resolve(import.meta.dirname, '..');
const WORK = path.join(ROOT, '.update');
const OLD = path.join(WORK, 'old');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => fs.appendFileSync(logFile, `[${new Date().toLocaleString('ru-RU')}] ${a.join(' ')}\n`);

/** Файлы ещё секунду-другую бывают заняты (антивирус, закрывающиеся процессы) — пробуем снова. */
async function move(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (i >= 40) throw e;
      await sleep(500);
    }
  }
}

const alive = (id: number) => {
  try {
    process.kill(id, 0);
    return true;
  } catch {
    return false;
  }
};

function start(): ChildProcess {
  // --updated: окно уже открыто и ждёт, второе не нужно
  const p = spawn(process.execPath, [path.join(ROOT, 'server', 'index.ts'), '--updated'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', () => {});
  p.unref();
  return p;
}

/** Новая версия запустилась и отвечает? */
async function works(p: ChildProcess): Promise<boolean> {
  for (let i = 0; i < 60 && p.exitCode === null; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/update`, { signal: AbortSignal.timeout(1000) });
      if (r.ok && ((await r.json()) as { current: string }).current === version) return true;
    } catch {
      // ещё запускается
    }
    await sleep(1000);
  }
  return false;
}

for (let i = 0; i < 60 && alive(Number(pid)); i++) await sleep(500);
if (alive(Number(pid))) {
  log('Synapane не выключился, обновление отменено');
  process.exit(1);
}

/** Что уже заменили: было ли это раньше. */
const done: { name: string; had: boolean }[] = [];
async function rollback() {
  for (const { name, had } of done.reverse()) {
    fs.rmSync(path.join(ROOT, name), { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
    if (had) await move(path.join(OLD, name), path.join(ROOT, name));
  }
}

try {
  fs.mkdirSync(OLD, { recursive: true });
  for (const name of fs.readdirSync(next)) {
    // Личное не трогаем, даже если оно вдруг окажется в архиве
    if (['data', '.git', '.update'].includes(name)) continue;
    const had = fs.existsSync(path.join(ROOT, name));
    if (had) await move(path.join(ROOT, name), path.join(OLD, name));
    done.push({ name, had });
    await move(path.join(next, name), path.join(ROOT, name));
  }
  const p = start();
  if (!(await works(p))) {
    if (p.exitCode === null) p.kill();
    await sleep(1000);
    throw new Error('новая версия не запустилась');
  }
  log('Обновлено до', version);
} catch (e) {
  log('Возвращаю прежнюю версию:', (e as Error).message);
  await rollback();
  start();
}
fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
