/*
 * Первоначальная настройка: найти llama-server и модели на компьютере.
 * Ищем только в обычных местах и неглубоко — быстро и без обхода всего диска.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SetupModel } from '../src/api/types.ts';
import { ggufCaps, ggufContextLength, ggufSizes } from './gguf.ts';
import { engineSuits } from './gpu.ts';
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
  if (exists(direct) && engineSuits(direct)) return direct;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name, 'llama-server.exe');
      if (exists(p) && engineSuits(p)) return p;
    }
  } catch {
    // нет доступа
  }
  return null;
}

/**
 * Ищем llama-server.exe: сначала то, что уже записано в настройках, потом обычные места.
 * Сборку, которая не работает с этой видеокартой, пропускаем: мастер предложит скачать подходящую.
 */
export function findServer(current?: string, extra: string[] = []): string | null {
  if (exists(current) && engineSuits(current)) return current;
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
    if (exists(first?.trim()) && engineSuits(first!.trim())) return first!.trim();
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

/** Файлы-дополнения LoRA: это не модели, их подключают к модели. */
const LORA = /lora|denseonly/i;

/** Дополнение LoRA к этой модели: лежит рядом и называется так же, без квантования (Qwen4-35B-A3B-Heretic-…). */
export function loraNear(model: string): string | undefined {
  const stem = path
    .basename(model)
    .replace(/(-\d{5}-of-\d{5})?\.gguf$/i, '')
    .replace(/-(UD-)?(I?Q\d\w*|BF16|F16|F32)$/i, '')
    .toLowerCase();
  try {
    const n = fs.readdirSync(path.dirname(model)).find((f) => /\.gguf$/i.test(f) && LORA.test(f) && f.toLowerCase().startsWith(stem + '-'));
    return n ? path.join(path.dirname(model), n) : undefined;
  } catch {
    return undefined;
  }
}

/** Размер модели: у разбитой на части (-00001-of-00003) — всех частей вместе. */
function modelBytes(file: string): number {
  const m = /-00001-of-(\d+)\.gguf$/i.exec(file);
  if (!m) return fs.statSync(file).size;
  let total = 0;
  for (let i = 1; i <= Number(m[1]); i++) {
    const part = file.replace(/-00001-of-/i, `-${String(i).padStart(5, '0')}-of-`);
    if (fs.existsSync(part)) total += fs.statSync(part).size;
  }
  return total;
}

/** Модели .gguf в папке: без mmproj (это «глаза» модели, не сама модель) и без второй и дальше частей разбитых файлов. */
export function modelsIn(dir: string): SetupModel[] {
  try {
    const names = fs.readdirSync(dir);
    // «Глаза» подключаем к модели, только если такой файл рядом один (см. mmprojNear)
    const vision = names.filter((n) => /mmproj.*\.gguf$/i.test(n)).length === 1;
    return names
      .filter((n) => /\.gguf$/i.test(n) && !/mmproj/i.test(n) && !LORA.test(n) && !/-0000[2-9]-of-\d+\.gguf$/i.test(n))
      .map((n) => {
        const p = path.join(dir, n);
        const maxContext = ggufContextLength(p);
        const lora = loraNear(p);
        const tableMb = Math.round(ggufSizes(p)?.table ?? 0);
        return {
          path: p,
          name: prettyModelName(n),
          sizeMb: Math.round(modelBytes(p) / 1048576),
          ...(tableMb ? { tableMb } : {}),
          ...(maxContext ? { maxContext } : {}),
          ...ggufCaps(p),
          vision,
          ...(lora ? { lora } : {}),
        };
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

