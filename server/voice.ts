/*
 * Голосовой ввод: держит процесс распознавания (voice-worker.ts) с выбранной моделью.
 * Запускается при первом распознавании, закрывается после 10 минут без речи или при смене модели.
 */
import { fork, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { voiceModel } from './download.ts';

const IDLE_MS = 10 * 60_000;

let child: ChildProcess | null = null;
let loadedId = '';
let ready: Promise<void> | null = null;
let idle: NodeJS.Timeout | undefined;
let seq = 0;
const waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();

export function stopVoice() {
  clearTimeout(idle);
  child?.kill();
  child = null;
  loadedId = '';
  ready = null;
}

function start(id: string) {
  stopVoice();
  const m = voiceModel(id);
  if (!m) throw new Error('Модель для голоса не скачана. Скачайте её на странице «Модели».');
  const c = fork(path.join(import.meta.dirname, 'voice-worker.ts'), [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  child = c;
  loadedId = id;
  let err = '';
  c.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
  ready = new Promise((resolve, reject) => {
    c.on('message', (msg: { type: string; id?: number; text?: string; message?: string }) => {
      if (msg.type === 'ready') return resolve();
      const w = msg.id !== undefined ? waiting.get(msg.id) : undefined;
      if (msg.type === 'error' && !w) return reject(new Error(msg.message));
      if (!w) return;
      waiting.delete(msg.id!);
      if (msg.type === 'result') w.resolve(msg.text ?? '');
      else w.reject(new Error(msg.message));
    });
    c.on('exit', (code) => {
      const e = new Error(`Распознавание речи остановилось${code ? ` (код ${code})` : ''}. ${err.trim().split('\n').pop() ?? ''}`.trim());
      reject(e);
      for (const w of waiting.values()) w.reject(e);
      waiting.clear();
      if (child === c) {
        child = null;
        loadedId = '';
        ready = null;
      }
    });
  });
  c.send({ type: 'load', dir: m.dir, kind: m.kind });
}

/** Распознать речь (16 кГц, моно) выбранной моделью. */
export async function transcribe(id: string, samples: Float32Array): Promise<string> {
  if (!child || loadedId !== id) start(id);
  await ready;
  clearTimeout(idle);
  idle = setTimeout(stopVoice, IDLE_MS);
  const n = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(n, { resolve, reject });
    child!.send({ type: 'run', id: n, samples });
  });
}
