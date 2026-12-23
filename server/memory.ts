/*
 * Память о пользователе на диске: data/memory.json — обычный список строк.
 * Каждый раз читаем с диска: файл можно поправить руками.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ToolResult } from '../src/api/types.ts';
import { applyMemory } from '../src/memory.ts';

export class Memory {
  private file: string;
  /** Записи по очереди: два чата не затрут факты друг друга. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'memory.json');
  }

  /** Нет файла — пусто. Файл испорчен — ошибка: затирать его нельзя. */
  private async read(): Promise<string[]> {
    let raw: string;
    try {
      raw = await fs.readFile(this.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const list = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!Array.isArray(list)) throw new Error('не список');
    return list.filter((x): x is string => typeof x === 'string' && !!x.trim());
  }

  list(): Promise<string[]> {
    return this.read().catch(() => []);
  }

  remember(args: Record<string, unknown>): Promise<ToolResult> {
    const run = this.queue.then(async (): Promise<ToolResult> => {
      let facts: string[];
      try {
        facts = await this.read();
      } catch {
        return { ok: false, output: 'Файл памяти data/memory.json повреждён, записать не получилось.' };
      }
      const r = applyMemory(facts, args);
      if (r.facts !== facts) {
        const tmp = this.file + '.tmp';
        await fs.writeFile(tmp, JSON.stringify(r.facts, null, 1), 'utf8');
        await fs.rename(tmp, this.file);
      }
      return { ok: r.ok, output: r.output };
    });
    this.queue = run.catch(() => {});
    return run;
  }

  clear(): Promise<void> {
    const run = this.queue.then(() => fs.rm(this.file, { force: true }));
    this.queue = run.catch(() => {});
    return run;
  }
}
