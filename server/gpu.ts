/*
 * Состояние видеокарты для окна «Видеокарта» под полем ввода.
 * Только NVIDIA: спрашиваем nvidia-smi. Нет его — окна просто нет.
 *
 * nvidia-smi запускается один раз и сам присылает строку каждые 2 с (-lms), а не на каждый вопрос.
 * Окно перестало спрашивать дольше 20 с — выключаем его, чтобы зря не нагружать компьютер.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { GpuInfo } from '../src/api/types.ts';

const STEP_MS = 2000;
/** Сколько точек держит график: минута при шаге 2 с. */
const POINTS = 30;
const IDLE_MS = 20_000;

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
  /** nvidia-smi нет или он не запустился — больше не пробуем. */
  private missing = false;
  private lastSampleAt = 0;

  /** Последние данные; первый вопрос запускает слежение. */
  info(modelMb?: number): GpuInfo | null {
    this.lastAsked = Date.now();
    this.ensure();
    if (!this.last) return null;
    return {
      name: this.last.name,
      usedMb: this.last.usedMb,
      totalMb: this.last.totalMb,
      temperature: this.last.temperature,
      load: [...this.load],
      ...(modelMb ? { modelMb: Math.min(modelMb, this.last.usedMb) } : {}),
    };
  }

  /** Есть ли nvidia-smi — пока это неизвестно, считаем, что есть. */
  get available() {
    return !this.missing;
  }

  private ensure() {
    if (this.child || this.missing) return;
    try {
      this.child = spawn(
        'nvidia-smi',
        [
          '--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu',
          '--format=csv,noheader,nounits',
          `-lms`,
          String(STEP_MS),
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      );
    } catch {
      this.missing = true;
      return;
    }
    let buf = '';
    this.child.stdout!.on('data', (b: Buffer) => {
      buf += b.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) this.take(line);
    });
    this.child.on('error', () => {
      this.missing = true;
      this.child = null;
    });
    this.child.on('exit', () => {
      this.child = null;
    });
    this.timer ??= setInterval(() => {
      if (Date.now() - this.lastAsked > IDLE_MS) this.stop();
    }, 5000);
  }

  private take(line: string) {
    const [name, used, total, load, temp] = line.split(',').map((x) => x.trim());
    const n = (x: string | undefined) => (x && /^\d+(\.\d+)?$/.test(x) ? Number(x) : undefined);
    const usedMb = n(used);
    const totalMb = n(total);
    if (!name || usedMb === undefined || !totalMb) return;
    // Несколько видеокарт приходят строками подряд — берём только первую строку каждого замера
    if (Date.now() - this.lastSampleAt < STEP_MS / 2) return;
    this.lastSampleAt = Date.now();
    this.last = { name, usedMb, totalMb, load: n(load) ?? 0, temperature: n(temp) };
    this.load.push(this.last.load);
    if (this.load.length > POINTS) this.load.splice(0, this.load.length - POINTS);
  }

  stop() {
    this.child?.kill();
    this.child = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
