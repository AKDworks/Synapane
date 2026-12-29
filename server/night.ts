/*
 * Ночной режим: закрыть лишние программы, не дать компьютеру уснуть, пока идёт работа,
 * а потом усыпить или выключить его. Утром закрытое можно вернуть.
 *
 * С Windows говорит помощник night.ps1. Программы он только просит закрыться, как крестик окна:
 * с несохранённой работой программа спросит о ней и останется. Synapane упал — помощник закрылся
 * вместе с ним, и компьютер снова засыпает как обычно.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { NightFinish, NightPrograms, NightState } from '../src/api/types.ts';

/** Сколько должно быть тихо, чтобы считать работу законченной. Вопрос к человеку ночью ждёт меньше (App.tsx). */
const QUIET_MS = 3 * 60_000;
/** Сколько видно предупреждение перед сном или выключением. */
const COUNTDOWN_MS = 60_000;
/** Мышь или клавиатуру трогали недавно — человек за компьютером, усыплять рано. */
const PRESENT_S = 120;
const TICK_MS = 15_000;
/** Сколько ждём, пока программы закроются по крестику. */
const CLOSE_MS = 8000;

// ---------- Помощник ----------

let child: ChildProcess | null = null;
let waiting: ((v: unknown) => void)[] = [];
let idle: NodeJS.Timeout | null = null;

function start() {
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const proc = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'night.ps1')], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  child = proc;
  let buf = '';
  proc.stdout!.on('data', (b: Buffer) => {
    buf += b.toString('latin1');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) {
      let v: unknown = null;
      try {
        v = JSON.parse(line);
      } catch {
        // не ответ, а сообщение Windows
      }
      waiting.shift()?.(v);
    }
  });
  proc.stdin!.on('error', () => {});
  const gone = () => {
    if (child !== proc) return;
    child = null;
    for (const w of waiting.splice(0)) w(null);
  };
  proc.on('error', gone);
  proc.on('exit', gone);
}

/** Закрыть помощника: Windows снова может уснуть. */
export function stopNightHelper() {
  const proc = child;
  child = null;
  for (const w of waiting.splice(0)) w(null);
  proc?.stdin!.end();
}

/** null — помощник не ответил или не смог. */
function ask<T>(request: { do: string; [k: string]: unknown }, ms = 30_000): Promise<T | null> {
  if (idle) clearTimeout(idle);
  idle = null;
  if (!child) start();
  return new Promise((resolve) => {
    const timer = setTimeout(stopNightHelper, ms);
    waiting.push((v) => {
      clearTimeout(timer);
      // Режим выключен и спрашивать больше нечего — помощник не нужен
      if (!state.on && child && !waiting.length) {
        idle = setTimeout(() => !state.on && stopNightHelper(), 60_000);
        idle.unref();
      }
      resolve(v as T | null);
    });
    // Только латиница: кодировка консоли Windows у всех разная
    child!.stdin!.write(JSON.stringify(request).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n');
  });
}

// ---------- Какие программы можно закрыть ----------

interface Proc {
  pid: number;
  parent: number;
  born: number;
  mb: number;
  gpu: number;
  /** 2 — есть окно на экране, 1 — только скрытое (значок у часов), 0 — окон нет. */
  win: 0 | 1 | 2;
  path: string;
}
export interface Look {
  procs: Proc[];
  clients: number[];
  battery: boolean;
}
export interface Program {
  id: string;
  path: string;
  /** Главные процессы: закрылись они — закрылась программа. */
  main: number[];
  all: number[];
  mb: number;
  gpu: number;
}

const WINDOWS = (process.env.SystemRoot ?? 'C:\\Windows').toLowerCase() + '\\';
/** Терминалы и запускалки чужого кода: по одному пути их не вернуть, а внутри может идти работа. */
const HOSTS = /\\(windowsterminal|openconsole|pwsh|powershell|cmd|wezterm-gui|alacritty|javaw?|pythonw?|node|electron)\.exe$/;
const BROWSERS = /\\(chrome|msedge|firefox|opera|browser|brave|vivaldi|arc|zen|chromium)\.exe$/;
/** Части самой Windows и защита, которые лежат вне папки Windows. */
const PARTS = /\\windowsapps\\microsoftwindows\.|\\windows defender|\\msedgewebview2\.exe$|\\common files\\/;
/** Драйверы и антивирусы узнаём по издателю. */
const MAKERS =
  /nvidia|advanced micro devices|\bamd\b|\bintel\b|realtek|kaspersky|касперск|\beset\b|avast|\bavg\b|avira|bitdefender|malwarebytes|norton|symantec|gen digital|mcafee|doctor web|dr\.?web|sophos|trend micro|comodo|360\b.*(security|total)|qihoo|panda security|f-secure|webroot/i;

const low = (p: Proc) => p.path.toLowerCase();
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('\\') + 1);
/** Номер версии в пути меняется с обновлением — выбор человека от этого теряться не должен. */
const idOf = (p: string) => p.toLowerCase().replace(/\d+(\.\d+)+/g, '*');

/** Программы, которые можно предложить закрыть: без Windows, самого Synapane и окна, в котором он открыт. */
export function findPrograms(look: Look, self: number): Program[] {
  const byPid = new Map(look.procs.map((p) => [p.pid, p]));
  // Номера процессов Windows раздаёт повторно: родитель моложе ребёнка — это уже другая программа
  const parent = (p: Proc) => {
    const q = byPid.get(p.parent);
    return q && q.born <= p.born ? q : undefined;
  };
  const system = (p: Proc) => !p.path || low(p).startsWith(WINDOWS);
  /** Помощники программы лежат в её же папке. Игра в папке Steam — уже отдельная программа. */
  const root = (p: Proc): Proc => {
    for (let i = 0; i < 30; i++) {
      const q = parent(p);
      if (!q || system(q)) break;
      const own = low(p).startsWith(dirOf(low(q))) && !(low(p).includes('\\steamapps\\') && !low(q).includes('\\steamapps\\'));
      if (!own && !low(p).endsWith('\\msedgewebview2.exe')) break;
      p = q;
    }
    return p;
  };
  const kept = new Set<number>();
  const keep = (p: Proc | undefined) => p && !system(p) && kept.add(root(p).pid);
  for (let p = byPid.get(self), i = 0; p && i < 30; p = parent(p), i++) keep(p);
  for (const c of look.clients) keep(byPid.get(c));
  for (const p of look.procs) {
    for (let q: Proc | undefined = p, i = 0; q && i < 30; q = parent(q), i++) if (q.pid === self) keep(p);
  }
  const found = new Map<string, Program & { shown: boolean; hidden: boolean }>();
  for (const p of look.procs) {
    if (system(p)) continue;
    const r = root(p);
    const file = low(r);
    if (kept.has(r.pid) || HOSTS.test(file) || PARTS.test(file)) continue;
    // Не нашли, в каком браузере открыт Synapane, — не трогаем ни один
    if (!look.clients.length && BROWSERS.test(file)) continue;
    const id = idOf(r.path);
    const g = found.get(id) ?? { id, path: r.path, main: [], all: [], mb: 0, gpu: 0, shown: false, hidden: false };
    if (r === p) g.main.push(p.pid);
    g.all.push(p.pid);
    g.mb += p.mb;
    g.gpu += p.gpu;
    g.shown ||= p.win === 2;
    g.hidden ||= p.win === 1;
    found.set(id, g);
  }
  // Без окна показываем только то, что заметно занимает память
  return [...found.values()]
    .filter((g) => g.shown || (g.hidden && (g.mb >= 100 || g.gpu >= 100)))
    .map(({ shown: _s, hidden: _h, ...g }) => g);
}

type Named = Program & { name: string; icon: string | null; app: string };

async function programs(): Promise<{ list: Named[]; battery: boolean }> {
  const look = await ask<Look>({ do: 'look', port });
  if (!look) throw new Error('Windows не отдала список программ. Попробуйте ещё раз.');
  const found = findPrograms(look, process.pid);
  const about = (found.length && (await ask<{ name: string; maker: string; icon: string; app: string }[]>({ do: 'about', pids: found.map((g) => g.main[0]) }))) || [];
  const list = found.flatMap((g, i) => {
    const a = about[i];
    if (a && MAKERS.test(a.maker)) return [];
    const file = g.path.slice(g.path.lastIndexOf('\\') + 1).replace(/\.exe$/i, '');
    return [{ ...g, name: a?.name.trim() || file, icon: a?.icon ? `data:image/png;base64,${a.icon}` : null, app: a?.app ?? '' }];
  });
  return { list: list.sort((a, b) => b.mb + b.gpu - (a.mb + a.gpu)), battery: look.battery };
}

// ---------- Режим ----------

interface Closed {
  id: string;
  name: string;
  icon: string | null;
  path: string;
  app: string;
}

let file = '';
let port = 0;
let busy: () => boolean = () => false;
let tell: (s: NightState) => void = () => {};
let log: (...a: unknown[]) => void = () => {};

/** Что отметили в прошлый раз. */
let picked: string[] = [];
let closed: Closed[] = [];
const state: Omit<NightState, 'closed'> = { on: false, finish: 'sleep', since: null, closing: null, stayed: [], freedMb: 0, freedGpuMb: 0, doneAt: null, actAt: null };
/** Работа уже была: пока ничего не поручили, заканчивать нечего. */
let worked = false;
let lastBusy = 0;
let ticker: NodeJS.Timeout | null = null;
let countdown: NodeJS.Timeout | null = null;

export const nightState = (): NightState => ({ ...state, closed: closed.map(({ name, icon }) => ({ name, icon })) });

/** Записываем сразу: после выключения компьютера список закрытого ещё понадобится. */
function changed() {
  try {
    fs.writeFileSync(file, JSON.stringify({ picked, finish: state.finish, closed, doneAt: state.doneAt }));
  } catch (e) {
    log('Ночной режим не записался:', String(e));
  }
  tell(nightState());
}

export function initNight(o: { data: string; port: number; busy: () => boolean; tell: (s: NightState) => void; log: (...a: unknown[]) => void }) {
  file = path.join(o.data, 'night.json');
  ({ port, busy, tell, log } = o);
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    picked = s.picked ?? [];
    closed = s.closed ?? [];
    state.finish = s.finish ?? 'sleep';
    state.doneAt = s.doneAt ?? null;
  } catch {
    // ещё не включали
  }
}

export async function nightPrograms(): Promise<NightPrograms> {
  const { list, battery } = await programs();
  return { battery, list: list.map(({ id, name, icon, mb, gpu }) => ({ id, name, icon, mb, gpuMb: gpu, picked: picked.includes(id) })) };
}

export async function startNight(ids: string[], finish: NightFinish) {
  if (state.on || state.closing) throw new Error('Ночной режим уже включён.');
  state.closing = { done: 0, total: ids.length };
  try {
    // Список собираем заново: пока человек выбирал, что-то могло закрыться само
    const { list } = await programs();
    const mine = list.filter((g) => ids.includes(g.id));
    // Прошлый выбор помним и для программ, которые сейчас не запущены
    picked = [...picked.filter((id) => !list.some((g) => g.id === id)), ...mine.map((g) => g.id)];
    Object.assign(state, { on: true, finish, since: Date.now(), closing: { done: 0, total: mine.length }, stayed: [], freedMb: 0, freedGpuMb: 0, doneAt: null, actAt: null });
    worked = false;
    lastBusy = Date.now();
    const still = await ask<number>({ do: 'awake', on: true });
    if (still === null) throw new Error('Windows не ответила. Попробуйте ещё раз.');
    ticker = setInterval(() => void tick(), TICK_MS);
    changed();
    log('Ночной режим включён, закрываю программ:', mine.length);
    await ask({ do: 'ask', groups: mine.map(({ all }) => ({ all })) });
    const until = Date.now() + CLOSE_MS;
    for (const [i, g] of mine.entries()) {
      const ok = await ask<boolean>({ do: 'closed', main: g.main, all: g.all, ms: Math.max(1000, until - Date.now()) }, 60_000);
      if (ok) {
        closed = [...closed.filter((c) => c.id !== g.id), { id: g.id, name: g.name, icon: g.icon, path: g.path, app: g.app }];
        state.freedMb += g.mb;
        state.freedGpuMb += g.gpu;
      } else state.stayed.push(g.name);
      state.closing = { done: i + 1, total: mine.length };
      changed();
    }
    log('Закрыто:', mine.length - state.stayed.length, state.stayed.length ? `остались: ${state.stayed.join(', ')}` : '');
  } catch (e) {
    end(null);
    throw e;
  } finally {
    state.closing = null;
    changed();
  }
}

/** doneAt — когда закончилась работа; null — режим выключил человек. */
function end(doneAt: number | null) {
  if (ticker) clearInterval(ticker);
  if (countdown) clearTimeout(countdown);
  ticker = countdown = null;
  const was = state.on;
  Object.assign(state, { on: false, since: null, actAt: null, doneAt });
  if (was) void ask({ do: 'awake', on: false });
}

export function stopNight() {
  if (!state.on || state.closing) return;
  // Отменили сон в последнюю минуту — работа всё равно закончена
  end(state.actAt ? lastBusy : null);
  log('Ночной режим выключен');
  changed();
}

export function setNightFinish(finish: NightFinish) {
  state.finish = finish;
  if (countdown) clearTimeout(countdown);
  countdown = null;
  state.actAt = null;
  changed();
}

async function tick() {
  // Помощник мог закрыться — тогда просьба не засыпать пропала, повторяем её каждый раз
  const still = (await ask<number>({ do: 'awake', on: true })) ?? 0;
  if (!state.on || state.closing) return;
  if (busy()) {
    worked = true;
    lastBusy = Date.now();
    if (state.actAt) setNightFinish(state.finish);
    return;
  }
  if (!worked || Date.now() - lastBusy < QUIET_MS || state.actAt) return;
  if (state.finish === 'none') {
    log('Ночной режим: работа закончена');
    end(lastBusy);
    return changed();
  }
  if (still < PRESENT_S) return;
  state.actAt = Date.now() + COUNTDOWN_MS;
  countdown = setTimeout(() => void act(), COUNTDOWN_MS);
  changed();
}

async function act() {
  const still = (await ask<number>({ do: 'awake', on: true })) ?? 0;
  if (!state.on || !state.actAt) return;
  // За эту минуту вернулся человек или пошла новая работа
  if (busy() || still < COUNTDOWN_MS / 1000) return setNightFinish(state.finish);
  const what = state.finish;
  log('Ночной режим: работа закончена,', what === 'sleep' ? 'усыпляю компьютер' : 'выключаю компьютер');
  end(lastBusy);
  changed();
  if (!(await ask<boolean>({ do: what }))) log('Windows не дала', what === 'sleep' ? 'уснуть' : 'выключить компьютер');
}

/** Открыть закрытое снова. Возвращает имена тех, что не открылись. */
export async function restoreNight(): Promise<string[]> {
  const { list } = await programs();
  const failed: string[] = [];
  for (const c of closed) {
    if (list.some((g) => g.id === c.id)) continue; // уже открыли сами
    const ok = await ask<boolean>(c.app ? { do: 'open', path: `shell:AppsFolder\\${c.app}` } : { do: 'open', path: c.path, dir: path.dirname(c.path) });
    if (!ok) failed.push(c.name);
  }
  log('Программы вернулись:', closed.length - failed.length, failed.length ? `не открылись: ${failed.join(', ')}` : '');
  forgetNight();
  return failed;
}

/** Закрытое возвращать не нужно. */
export function forgetNight() {
  closed = [];
  Object.assign(state, { doneAt: null, stayed: [], freedMb: 0, freedGpuMb: 0 });
  changed();
}

/** Человек увидел, что работа закончена: само окно больше не открываем. */
export function seenNight() {
  state.doneAt = null;
  changed();
}
