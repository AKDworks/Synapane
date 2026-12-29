/*
 * Обновление Synapane по кнопке: узнать последний выпуск на GitHub, скачать и собрать его в папке .update.
 * Пока сборка не удалась, рабочие файлы не трогаем. Заменяет их отдельный процесс (update-apply.ts),
 * когда этот уже выключился. Папка data с чатами и моделями в обновлении не участвует.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { unzip } from './download.ts';
import type { UpdateInfo, UpdateState } from '../src/api/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORK = path.join(ROOT, '.update');
const LATEST = 'https://api.github.com/repos/AKDworks/Synapane/releases/latest';

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const VERSION: string = readJson(path.join(ROOT, 'package.json')).version;

let state: UpdateState = { state: 'idle' };
export const updateState = () => ({ ...state, current: VERSION });

function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

async function latestRelease(): Promise<{ version: string; zip: string; page: string }> {
  let r: Response;
  try {
    r = await fetch(LATEST, { headers: { 'user-agent': 'Synapane' }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new Error('Не получилось связаться с GitHub. Проверьте интернет.');
  }
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub просит подождать. Попробуйте через час.' : `GitHub ответил ошибкой ${r.status}.`);
  const j = (await r.json()) as { tag_name: string; zipball_url: string; html_url: string };
  const version = /^v?(\d+\.\d+\.\d+)$/.exec(j.tag_name)?.[1];
  if (!version) throw new Error('Не понял номер версии на GitHub.');
  return { version, zip: j.zipball_url, page: j.html_url };
}

export async function checkUpdate(): Promise<UpdateInfo> {
  const { version, page } = await latestRelease();
  return { current: VERSION, latest: version, newer: newer(version, VERSION), page, git: fs.existsSync(path.join(ROOT, '.git')) };
}

/** Запустить node-программу и дождаться её; не удалось — ошибка с концом вывода. */
function run(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (b) => (out += b));
    p.stderr.on('data', (b) => (out += b));
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(out.slice(-2000)))));
  });
}

/** Нужные библиотеки те же? Номер самого Synapane в package-lock.json не считается. */
function sameLibraries(a: string, b: string): boolean {
  const libs = (dir: string) => {
    const { packages } = readJson(path.join(dir, 'package-lock.json')) as { packages: Record<string, { version?: string }> };
    return JSON.stringify({ ...packages, '': { ...packages[''], version: '' } });
  };
  return libs(a) === libs(b);
}

/**
 * Начать обновление; ход виден через updateState().
 * whenFree ждёт, пока модель закончит отвечать и рисовать; exit выключает помощника.
 */
export function startUpdate(port: number, dataDir: string, log: (...a: unknown[]) => void, whenFree: () => Promise<void>, exit: () => void) {
  if (state.state === 'working' || state.state === 'restarting') return;
  state = { state: 'working', step: 'download' };
  void (async () => {
    if (fs.existsSync(path.join(ROOT, '.git'))) throw new Error('Эта копия связана с Git. Обновите её командой git pull.');
    const rel = await latestRelease();
    if (!newer(rel.version, VERSION)) throw new Error('Уже установлена последняя версия.');
    log('Обновление до', rel.version);

    await fsp.rm(WORK, { recursive: true, force: true });
    await fsp.mkdir(path.join(WORK, 'zip'), { recursive: true });
    const zip = path.join(WORK, 'new.zip');
    const r = await fetch(rel.zip, { headers: { 'user-agent': 'Synapane' } });
    if (!r.ok || !r.body) throw new Error(`Не получилось скачать обновление: GitHub ответил ${r.status}.`);
    await pipeline(Readable.fromWeb(r.body as import('node:stream/web').ReadableStream), fs.createWriteStream(zip));
    await unzip(zip, path.join(WORK, 'zip'));

    // В архиве GitHub всё лежит в одной папке
    const next = path.join(WORK, 'zip', fs.readdirSync(path.join(WORK, 'zip'))[0]);
    const pkg = readJson(path.join(next, 'package.json'));
    if (pkg.name !== 'synapane' || pkg.version !== rel.version || !fs.existsSync(path.join(next, 'server', 'index.ts')))
      throw new Error('В архиве не та версия. Попробуйте позже.');

    state = { state: 'working', step: 'install' };
    if (fs.existsSync(path.join(ROOT, 'node_modules', 'vite')) && sameLibraries(ROOT, next)) {
      // Библиотеки не менялись: для сборки берём нынешние
      await fsp.symlink(path.join(ROOT, 'node_modules'), path.join(next, 'node_modules'), 'junction');
    } else {
      const npm = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (!fs.existsSync(npm)) throw new Error('Не нашёл npm. Переустановите Node.js с nodejs.org.');
      await run([npm, 'ci', '--no-audit', '--no-fund'], next);
    }
    state = { state: 'working', step: 'build' };
    await run([path.join(next, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], next);
    // Снимаем только ссылку, сами библиотеки остаются
    if (fs.lstatSync(path.join(next, 'node_modules')).isSymbolicLink()) await fsp.unlink(path.join(next, 'node_modules'));

    state = { state: 'working', step: 'wait' };
    await whenFree();
    state = { state: 'restarting' };
    spawn(
      process.execPath,
      [path.join(ROOT, 'server', 'update-apply.ts'), next, String(process.pid), String(port), rel.version, path.join(dataDir, 'logs', 'update.log')],
      { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true },
    ).unref();
    // Окно успевает узнать, что начался перезапуск
    setTimeout(exit, 1500);
  })().catch(async (e: Error) => {
    log('Обновление не удалось:', e.message);
    await fsp.rm(WORK, { recursive: true, force: true }).catch(() => {});
    // Вывод npm и сборки остаётся в журнале, в окне — одна строка
    const long = e.message.length > 160 || e.message.includes('\n');
    state = { state: 'error', error: long ? 'Не получилось подготовить новую версию. Подробности в data\\logs\\server.log.' : e.message };
  });
}
