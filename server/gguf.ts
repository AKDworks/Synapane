/**
 * Сколько памяти (контекста) модель держит по замыслу авторов — из заголовка файла .gguf
 * («<архитектура>.context_length»). Больше этого ставить нет смысла: модель начинает путаться.
 */
import fs from 'node:fs';

const cache = new Map<string, number | null>();

/** Предел контекста модели в токенах; null — не удалось прочитать. Читаем только начало файла. */
export function ggufContextLength(file: string): number | null {
  let key: string;
  try {
    const st = fs.statSync(file);
    key = `${file}|${st.size}|${st.mtimeMs}`;
  } catch {
    return null;
  }
  if (cache.has(key)) return cache.get(key)!;
  let result: number | null = null;
  try {
    result = read(file);
  } catch {
    result = null;
  }
  cache.set(key, result);
  return result;
}

// Типы значений в заголовке GGUF и их размер в байтах (строки и массивы — отдельно)
const SIZES: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

function read(file: string): number | null {
  // Нужные ключи лежат в самом начале, до списка слов токенизатора
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(4 * 1024 * 1024);
  let len: number;
  try {
    len = fs.readSync(fd, buf, 0, buf.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (len < 24 || buf.toString('latin1', 0, 4) !== 'GGUF') return null;
  let pos = 8;
  pos += 8; // число тензоров
  const kvCount = Number(buf.readBigUInt64LE(pos));
  pos += 8;
  const need = (n: number) => {
    if (pos + n > len) throw new Error('конец буфера');
  };
  const str = () => {
    need(8);
    const n = Number(buf.readBigUInt64LE(pos));
    pos += 8;
    need(n);
    const s = buf.toString('utf8', pos, pos + n);
    pos += n;
    return s;
  };
  const num = (type: number): number => {
    need(SIZES[type]);
    const v =
      type === 0 || type === 7 ? buf.readUInt8(pos)
      : type === 1 ? buf.readInt8(pos)
      : type === 2 ? buf.readUInt16LE(pos)
      : type === 3 ? buf.readInt16LE(pos)
      : type === 4 ? buf.readUInt32LE(pos)
      : type === 5 ? buf.readInt32LE(pos)
      : type === 6 ? buf.readFloatLE(pos)
      : type === 10 ? Number(buf.readBigUInt64LE(pos))
      : type === 11 ? Number(buf.readBigInt64LE(pos))
      : buf.readDoubleLE(pos);
    pos += SIZES[type];
    return v;
  };
  const skip = (type: number) => {
    if (type === 8) return void str();
    if (type === 9) {
      need(12);
      const inner = buf.readUInt32LE(pos);
      const n = Number(buf.readBigUInt64LE(pos + 4));
      pos += 12;
      if (inner in SIZES) {
        need(n * SIZES[inner]);
        pos += n * SIZES[inner];
      } else for (let i = 0; i < n; i++) skip(inner);
      return;
    }
    if (!(type in SIZES)) throw new Error('неизвестный тип');
    need(SIZES[type]);
    pos += SIZES[type];
  };
  let arch = '';
  for (let i = 0; i < kvCount; i++) {
    const k = str();
    need(4);
    const type = buf.readUInt32LE(pos);
    pos += 4;
    if (k === 'general.architecture' && type === 8) arch = str();
    else if (k.endsWith('.context_length') && (k === `${arch}.context_length` || !arch) && type in SIZES && type !== 6 && type !== 12) {
      const v = num(type);
      return v > 0 ? v : null;
    } else skip(type);
  }
  return null;
}
