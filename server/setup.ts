/*
 * Первоначальная настройка: найти llama-server и модели на компьютере, узнать видеокарту.
 * Ищем только в обычных местах и неглубоко — быстро и без обхода всего диска.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SetupModel } from '../src/api/types.ts';
import { ggufContextLength } from './gguf.ts';
import { prettyModelName } from './llama.ts';

const exists = (p: string | undefined | null): p is string => !!p && fs.existsSync(p) && fs.statSync(p).isFile();

/** Папки верхнего уровня, где люди обычно держат llama.cpp: C:\llama.cpp, D:\Qwen4\llama и т.п. */
function rootDirs(): string[] {
  const out: string[] = [];
  for (const d of 'CDEFGH') {
    const root = `${d}:\\`;
    if (!fs.existsSync(root)) continue;
    try {
      for (const e of fs.readdirSync(root, { withFileTypes: true })) {
        if (!e.isDirectory() || /^(\$|windows$|programdata$|recovery$|system volume information$|users$)/i.test(e.name)) continue;
        out.push(path.join(root, e.name));
      }
    } catch {
      // нет доступа к диску — пропускаем
    }
  }
  return out;
}

/** llama-server.exe в папке или на один уровень глубже (D:\Qwen4 → D:\Qwen4\llama\llama-server.exe). */
function serverIn(dir: string): string | null {
  const direct = path.join(dir, 'llama-server.exe');
  if (exists(direct)) return direct;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name, 'llama-server.exe');
      if (exists(p)) return p;
    }
  } catch {
    // нет доступа
  }
  return null;
}

/** Ищем llama-server.exe: сначала то, что уже записано в настройках, потом обычные места. */
export function findServer(current?: string, extra: string[] = []): string | null {
  if (exists(current)) return current;
  // Скачанный мастером (data/llama.cpp)
  for (const d of extra) {
    const found = fs.existsSync(d) ? serverIn(d) : null;
    if (found) return found;
  }
  // В PATH (установлен через winget или вручную)
  try {
    const out = execFileSync('where', ['llama-server.exe'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'], // «не удаётся найти» — не ошибка, в журнал не пишем
    });
    const first = out.split(/\r?\n/).find((l) => l.trim());
    if (exists(first?.trim())) return first!.trim();
  } catch {
    // нет в PATH
  }
  const local = process.env.LOCALAPPDATA ?? '';
  const winget = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  const dirs = [
    path.join(local, 'llama.cpp'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'llama.cpp'),
    ...(fs.existsSync(winget)
      ? fs.readdirSync(winget).filter((n) => /llama/i.test(n)).map((n) => path.join(winget, n))
      : []),
    ...rootDirs(),
  ];
  for (const d of dirs) {
    const found = serverIn(d);
    if (found) return found;
  }
  return null;
}

/** Модели .gguf в папке: без mmproj (это «глаза» модели, не сама модель) и без второй и дальше частей разбитых файлов. */
export function modelsIn(dir: string): SetupModel[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((n) => /\.gguf$/i.test(n) && !/mmproj/i.test(n) && !/-0000[2-9]-of-\d+\.gguf$/i.test(n))
      .map((n) => {
        const p = path.join(dir, n);
        const maxContext = ggufContextLength(p);
        return { path: p, name: prettyModelName(n), sizeMb: Math.round(fs.statSync(p).size / 1048576), ...(maxContext ? { maxContext } : {}) };
      })
      .filter((m) => m.sizeMb > 50) // LoRA и прочие мелкие файлы — не модели
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

/** Где искать модели: папка выбранной модели и папки models рядом с llama-server. */
export function findModels(model: string | null, server: string | null, downloaded?: string): SetupModel[] {
  const dirs = new Set<string>();
  if (model) dirs.add(path.dirname(model));
  if (server) {
    const s = path.dirname(server);
    for (const d of [path.join(s, 'models'), path.join(s, '..', 'models'), s]) if (fs.existsSync(d)) dirs.add(path.resolve(d));
  }
  // Скачанные мастером: data/models/<модель>
  if (downloaded && fs.existsSync(downloaded))
    for (const e of fs.readdirSync(downloaded, { withFileTypes: true })) if (e.isDirectory()) dirs.add(path.join(downloaded, e.name));
  const seen = new Set<string>();
  return [...dirs].flatMap(modelsIn).filter((m) => !seen.has(m.path.toLowerCase()) && seen.add(m.path.toLowerCase()));
}

/** Название и объём видеокарты (первая NVIDIA). */
export function gpuSummary(): { name: string; totalMb: number } | null {
  try {
    const out = execFileSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    });
    const [name, total] = out.trim().split(/\r?\n/)[0].split(',').map((x) => x.trim());
    const totalMb = Number(total);
    return name && totalMb > 0 ? { name, totalMb } : null;
  } catch {
    return null;
  }
}
