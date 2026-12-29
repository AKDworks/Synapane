/*
 * Видеокарта: название, объём, сколько занято, нагрузка.
 * NVIDIA отвечает через nvidia-smi. AMD и Intel своей такой программы не ставят, поэтому их данные берём
 * у самой Windows: название и объём из реестра (раздел DirectX), занятую память и нагрузку из счётчиков —
 * тех же, что показывает Диспетчер задач.
 *
 * nvidia-smi запускается один раз и сам присылает строку каждые 2 с (-lms), а не на каждый вопрос.
 * Счётчики Windows читаем только по запросу. Перестали спрашивать дольше 20 с — выключаем и то и другое.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GpuInfo } from '../src/api/types.ts';

const STEP_MS = 2000;
/** Сколько точек держит график: минута при шаге 2 с. */
const POINTS = 30;
const IDLE_MS = 20_000;

const num = (x: string | undefined) => (x && /^\d+(\.\d+)?$/.test(x.trim()) ? Number(x) : undefined);

// ---------- Какая видеокарта ----------

interface WindowsGpu {
  name: string;
  totalMb: number;
  /** Встроена в процессор: своей памяти почти нет, работает в оперативной. */
  integrated: boolean;
  /** Номер видеокарты в счётчиках Windows: luid_0x00000000_0x0000FB2B. Нет — счётчики недоступны. */
  luid: string;
}

/** «AMD Radeon(TM) Graphics», «Radeon 780M», «Intel UHD» — встроенные; «Radeon (TM) RX 480 Graphics» и «Arc A770» — нет. */
const isIntegrated = (name: string) =>
  /intel/i.test(name) ? !/\barc\b.*\b[ab]\d{3}/i.test(name) : /radeon|\bamd\b/i.test(name) && !/\bRX \d{3}/i.test(name) && /graphics\s*$|\b\d{3}M\b/i.test(name);

/** Отдельная видеокарта важнее встроенной, из одинаковых — та, где памяти больше. */
const better = (a: WindowsGpu, b: WindowsGpu) => Number(a.integrated) - Number(b.integrated) || b.totalMb - a.totalMb;

/** Видеокарты из вывода reg query …\DirectX /s: самая большая из работающих сейчас. */
export function parseAdapters(out: string): WindowsGpu | null {
  const list = out.split(/^HKEY_/m).flatMap((block) => {
    const get = (key: string) => new RegExp(`^\\s+${key}\\s+REG_\\w+\\s+(.+?)\\s*$`, 'm').exec(block)?.[1];
    const name = get('Description');
    const luid = get('AdapterLuid');
    // 0x1414 — программная «видеокарта» самой Windows
    if (!name || !luid || Number(get('VendorId')) === 0x1414) return [];
    const id = BigInt(luid);
    const hex = (n: bigint) => '0x' + n.toString(16).toUpperCase().padStart(8, '0');
    const integrated = isIntegrated(name);
    // Встроенной Windows отдаёт и часть оперативной памяти
    const bytes = Number(get('DedicatedVideoMemory') ?? 0) + (integrated ? Number(get('SharedSystemMemory') ?? 0) : 0);
    return [
      {
        name,
        integrated,
        totalMb: Math.round(bytes / 1048576),
        luid: `luid_${hex(id >> 32n)}_${hex(id & 0xffffffffn)}`,
        seen: BigInt(get('LastSeen') ?? 0),
      },
    ];
  });
  // Записи о вынутых видеокартах остаются в реестре: у работающих отметка времени самая свежая
  const last = list.reduce((m, g) => (g.seen > m ? g.seen : m), 0n);
  const best = list.filter((g) => last - g.seen <= SEEN_TOGETHER && g.totalMb > 0).sort(better)[0];
  return best ? { name: best.name, totalMb: best.totalMb, integrated: best.integrated, luid: best.luid } : null;
}

/** Запасной способ: видеокарты из списка драйверов. Объём верный, но следить за нагрузкой по нему нельзя. */
export function parseDrivers(out: string): WindowsGpu | null {
  const list = out.split(/^HKEY_/m).flatMap((block) => {
    const get = (key: string) => new RegExp(`^\\s+${key.replace('.', '\\.')}\\s+REG_\\w+\\s+(.+?)\\s*$`, 'm').exec(block)?.[1];
    const name = get('DriverDesc');
    const mb = Math.round(Number(get('HardwareInformation.qwMemorySize') ?? 0) / 1048576);
    if (!name || !/amd|radeon|intel/i.test(name) || !(mb > 0)) return [];
    const integrated = isIntegrated(name);
    return [{ name, integrated, totalMb: integrated ? mb + Math.round(os.totalmem() / 2 / 1048576) : mb, luid: '' }];
  });
  return list.sort(better)[0] ?? null;
}

/** Windows отмечает все работающие видеокарты почти в одно время (доли секунды, счёт по 100 нс): берём минуту. */
const SEEN_TOGETHER = 600_000_000n;

let windowsGpu: WindowsGpu | null | undefined;
function findWindowsGpu(): WindowsGpu | null {
  if (windowsGpu !== undefined) return windowsGpu;
  const read = (key: string, parse: (out: string) => WindowsGpu | null) => {
    try {
      const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
      return parse(execFileSync(reg, ['query', key, '/s'], { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 16 * 1048576, stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch (e) {
      // К части веток доступа нет, и reg завершается с ошибкой, хотя остальное прочитал
      const out = (e as { stdout?: string }).stdout;
      return out ? parse(out) : null;
    }
  };
  windowsGpu = read('HKLM\\SOFTWARE\\Microsoft\\DirectX', parseAdapters) ?? read('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}', parseDrivers);
  return windowsGpu;
}

/** Первая видеокарта NVIDIA; null — её нет или драйвер не отвечает. */
function nvidiaSummary(): { name: string; totalMb: number } | null {
  try {
    const out = execFileSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    const [name, total] = out.trim().split(/\r?\n/)[0].split(',').map((x) => x.trim());
    return name && Number(total) > 0 ? { name, totalMb: Number(total) } : null;
  } catch {
    return null;
  }
}

let summary: { name: string; totalMb: number; nvidia: boolean; integrated: boolean } | null | undefined;
/** Название и объём видеокарты любой марки; null — видеокарты нет. */
export function gpuSummary() {
  if (summary !== undefined) return summary;
  const nv = nvidiaSummary();
  const other = nv ? null : findWindowsGpu();
  return (summary = nv ? { ...nv, nvidia: true, integrated: false } : other ? { name: other.name, totalMb: other.totalMb, nvidia: false, integrated: other.integrated } : null);
}

/**
 * Умеет ли эта сборка llama.cpp работать с видеокартой компьютера: CUDA — только NVIDIA, Vulkan — любая.
 * Узнаём по библиотекам рядом с llama-server.exe; незнакомую сборку считаем подходящей.
 */
export function engineSuits(server: string): boolean {
  const g = gpuSummary();
  if (!g) return true;
  try {
    const libs = fs.readdirSync(path.dirname(server)).filter((n) => /^ggml.*\.dll$/i.test(n)).join(' ').toLowerCase();
    if (!libs) return true;
    return (g.nvidia ? /ggml-(cuda|vulkan)/ : /ggml-(vulkan|hip|rocm|sycl|opencl)/).test(libs);
  } catch {
    return true;
  }
}

// ---------- Счётчики Windows (AMD, Intel) ----------

interface Counters {
  usedMb: number;
  /** Сколько из этого занял процесс, про который спросили. */
  pidMb: number;
  load: number;
}

/** На каждую строку (номер процесса или 0) отвечает строкой «занято|процессом|нагрузка». Кавычки только одинарные. */
const script = (luid: string, shared: boolean) => `
$kinds = ${shared ? "'Dedicated Usage','Shared Usage'" : "'Dedicated Usage'"}
$c = 'Diagnostics.PerformanceCounterCategory'
$mem = New-Object $c 'GPU Adapter Memory'; $proc = New-Object $c 'GPU Process Memory'; $eng = New-Object $c 'GPU Engine'
$prev = @{}
while ($null -ne ($q = [Console]::In.ReadLine())) {
  $used = 0; $own = 0; $now = @{}; $sum = @{}; $load = 0
  try { $all = $mem.ReadCategory(); foreach ($k in $kinds) { foreach ($i in $all[$k].Values) { if ($i.InstanceName -like '${luid}*') { $used += $i.RawValue } } } } catch { $used = -1 }
  if ($q -ne '0') { try { $all = $proc.ReadCategory(); foreach ($k in $kinds) { foreach ($i in $all[$k].Values) { if ($i.InstanceName -like ('pid_' + $q + '_${luid}*')) { $own += $i.RawValue } } } } catch {} }
  try { foreach ($i in $eng.ReadCategory()['Utilization Percentage'].Values) { $n = $i.InstanceName; if ($n -like '*${luid}*') {
    $now[$n] = $i.Sample
    if ($prev.ContainsKey($n)) { $sum[($n -replace '^pid_\\d+_', '')] += [Diagnostics.CounterSample]::Calculate($prev[$n], $i.Sample) }
  } } } catch {}
  $prev = $now
  foreach ($v in $sum.Values) { if ($v -gt $load) { $load = $v } }
  [Console]::Out.WriteLine('' + $used + '|' + $own + '|' + [Math]::Round([Math]::Min(100, $load)))
}`;

class WindowsCounters {
  private child: ChildProcess | null = null;
  private waiting: ((c: Counters | null) => void)[] = [];
  private idle: NodeJS.Timeout | null = null;
  private gpu: WindowsGpu;

  constructor(gpu: WindowsGpu) {
    this.gpu = gpu;
  }

  ask(pid = 0): Promise<Counters | null> {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref();
    return new Promise((resolve) => {
      if (!this.child) this.start();
      if (!this.child) return resolve(null);
      let done = false;
      const answer = (c: Counters | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(c);
      };
      // Первый ответ Windows готовит пару секунд. Молчит дольше — начинаем заново
      const timer = setTimeout(() => {
        this.stop();
        answer(null);
      }, 15_000);
      this.waiting.push(answer);
      this.child.stdin!.write(pid + '\n');
    });
  }

  private start() {
    const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const proc = spawn(ps, ['-NoProfile', '-NonInteractive', '-Command', script(this.gpu.luid, this.gpu.integrated)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = proc;
    let buf = '';
    proc.stdout!.on('data', (b: Buffer) => {
      buf += b.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const [used, own, load] = line.split('|').map(num);
        this.waiting.shift()?.(used === undefined ? null : { usedMb: Math.round(used / 1048576), pidMb: Math.round((own ?? 0) / 1048576), load: load ?? 0 });
      }
    });
    proc.stdin!.on('error', () => {});
    const gone = () => {
      if (this.child !== proc) return;
      this.child = null;
      for (const w of this.waiting.splice(0)) w(null);
    };
    proc.on('error', gone);
    proc.on('exit', gone);
  }

  stop() {
    const proc = this.child;
    this.child = null;
    for (const w of this.waiting.splice(0)) w(null);
    proc?.kill();
  }
}

let counters: WindowsCounters | null = null;
/** Данные счётчиков Windows; null — видеокарты нет или Windows не ответила. */
export async function windowsCounters(pid?: number): Promise<(Counters & { totalMb: number }) | null> {
  const g = findWindowsGpu();
  if (!g?.luid) return null;
  const c = await (counters ??= new WindowsCounters(g)).ask(pid);
  return c && { ...c, totalMb: g.totalMb };
}

/**
 * Сколько видеопамяти занято и сколько всего, МБ. pidMb — сколько занял процесс pid (так умеют счётчики
 * Windows, nvidia-smi для обычных видеокарт этого не говорит). null — видеокарты нет.
 */
export async function gpuMemory(pid?: number): Promise<{ used: number; total: number; pidMb?: number } | null> {
  const g = gpuSummary();
  if (!g) return null;
  if (!g.nvidia) {
    const c = await windowsCounters(pid);
    return c && { used: c.usedMb, total: c.totalMb, ...(pid ? { pidMb: c.pidMb } : {}) };
  }
  return new Promise((resolve) =>
    execFile('nvidia-smi', ['--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }, (e, out) => {
      if (e) return resolve(null);
      const [used, total] = out.trim().split(/\r?\n/)[0].split(',').map((x) => Number(x.trim()));
      resolve(used >= 0 && total > 0 ? { used, total } : null);
    }),
  );
}

// ---------- Окно «Видеокарта» под полем ввода ----------

interface Sample {
  name: string;
  usedMb: number;
  totalMb: number;
  load: number;
  temperature?: number;
}

export class GpuMonitor {
  private child: ChildProcess | null = null;
  private last: Sample | null = null;
  private load: number[] = [];
  private lastAsked = 0;
  private timer: NodeJS.Timeout | null = null;
  private asking = false;
  private lastSampleAt = 0;

  /** Последние данные; первый вопрос запускает слежение. */
  info(modelMb?: number, onCpu?: boolean): GpuInfo | null {
    this.lastAsked = Date.now();
    const g = gpuSummary();
    if (!g) return null;
    if (g.nvidia) this.watchNvidia();
    else void this.askWindows(g.name);
    if (!this.last) return null;
    return {
      name: this.last.name,
      usedMb: this.last.usedMb,
      totalMb: this.last.totalMb,
      temperature: this.last.temperature,
      load: [...this.load],
      ...(modelMb ? { modelMb: Math.min(modelMb, this.last.usedMb) } : {}),
      ...(onCpu ? { onCpu } : {}),
    };
  }

  private async askWindows(name: string) {
    if (this.asking || Date.now() - this.lastSampleAt < STEP_MS / 2) return;
    this.asking = true;
    const c = await windowsCounters();
    this.asking = false;
    if (c) this.take({ name, usedMb: c.usedMb, totalMb: c.totalMb, load: c.load });
  }

  private watchNvidia() {
    if (this.child) return;
    const proc = spawn(
      'nvidia-smi',
      ['--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits', '-lms', String(STEP_MS)],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    this.child = proc;
    let buf = '';
    proc.stdout!.on('data', (b: Buffer) => {
      buf += b.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const [name, used, total, load, temp] = line.split(',').map((x) => x.trim());
        const usedMb = num(used);
        const totalMb = num(total);
        // Несколько видеокарт приходят строками подряд — берём только первую строку каждого замера
        if (!name || usedMb === undefined || !totalMb || Date.now() - this.lastSampleAt < STEP_MS / 2) continue;
        this.take({ name, usedMb, totalMb, load: num(load) ?? 0, temperature: num(temp) });
      }
    });
    const gone = () => {
      if (this.child === proc) this.child = null;
    };
    proc.on('error', gone);
    proc.on('exit', gone);
    this.timer ??= setInterval(() => {
      if (Date.now() - this.lastAsked > IDLE_MS) this.stop();
    }, 5000);
  }

  private take(s: Sample) {
    this.lastSampleAt = Date.now();
    this.last = s;
    this.load.push(s.load);
    if (this.load.length > POINTS) this.load.splice(0, this.load.length - POINTS);
  }

  stop() {
    this.child?.kill();
    this.child = null;
    counters?.stop();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
