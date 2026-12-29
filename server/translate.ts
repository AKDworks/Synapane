/*
 * Перевод описания картинки на английский. Модель перевода работает на процессоре: видеокарта и модель
 * чата не затронуты. Запускается на один перевод и сразу выключается.
 */
import path from 'node:path';
import { Worker } from 'node:worker_threads';

let worker: Worker | null = null;
export function stopTranslator() {
  void worker?.terminate();
  worker = null;
}

/** engine — папка движка, model — папка модели. */
export async function toEnglish(engine: string, model: string, text: string): Promise<string> {
  if (!text.trim()) return '';
  stopTranslator();
  const w = new Worker(path.join(import.meta.dirname, 'bergamot.ts'), { workerData: { engine, model, text: text.slice(0, 4000) } });
  worker = w;
  try {
    return await new Promise<string>((resolve, reject) => {
      w.once('message', (r: { text?: string; error?: string }) => (r.text ? resolve(r.text) : reject(new Error(r.error || 'пустой ответ'))));
      w.once('error', reject);
      w.once('exit', () => reject(new Error('перевод прерван')));
    });
  } finally {
    void w.terminate();
    if (worker === w) worker = null;
  }
}
