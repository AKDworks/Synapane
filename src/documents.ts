/*
 * Текст из документов: PDF (через pdf.js — лежит в проекте, без интернета) и Word .docx.
 * Модель получает текст документа, как обычный прикреплённый файл.
 * PDF без текста (скан) — первые страницы уходят картинками: модель умеет смотреть на картинки.
 */

export const MAX_DOC_BYTES = 50 * 1024 * 1024;
const MAX_PDF_PAGES = 300;
const SCAN_PAGES = 4;

export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
/** Файлы, у которых кроме текста есть вид: их храним целиком и показываем справа. */
export const DOC_FILE = /\.(pdf|docx|xlsx|pptx)$/i;
export const isDocFile = (f: File) => isPdf(f) || DOC_FILE.test(f.name);

/** Текст или картинки из документа. null — файл не читается. */
export async function readDocFile(f: File): Promise<{ text: string } | { images: string[] } | null> {
  if (isPdf(f)) return readPdf(f);
  let text: string | null;
  if (/\.docx$/i.test(f.name)) text = await readDocx(f);
  else {
    const office = await import('./office');
    text = await (/\.xlsx$/i.test(f.name) ? office.readXlsxText : office.readPptxText)(await f.arrayBuffer());
  }
  return text === null ? null : { text };
}

/** Открыть PDF. pdf.js тяжёлый — грузим, только когда он понадобился. */
export async function openPdf(data: ArrayBuffer) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  return pdfjs.getDocument({ data: new Uint8Array(data) });
}

/** Текст PDF по страницам; если текста нет (скан) — картинки первых страниц. */
export async function readPdf(file: File): Promise<{ text: string } | { images: string[] }> {
  const task = await openPdf(await file.arrayBuffer());
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    const n = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      for (const it of content.items) {
        if (!('str' in it)) continue;
        line += it.str + (it.hasEOL ? '\n' : '');
      }
      pages.push(line.replace(/[ \t]+\n/g, '\n').trim());
    }
    const letters = pages.join('').replace(/\s/g, '').length;
    if (letters >= 30 * n || letters > 2000) {
      const more = doc.numPages > n ? `\n\n(показаны первые ${n} страниц из ${doc.numPages})` : '';
      return { text: pages.map((p, i) => (n > 1 ? `[страница ${i + 1}]\n${p}` : p)).join('\n\n') + more };
    }
    // Почти нет текста — это скан: рисуем первые страницы картинками
    const images: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, SCAN_PAGES); i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(base.width, base.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      images.push(canvas.toDataURL('image/jpeg', 0.85));
    }
    return { images };
  } finally {
    task.destroy();
  }
}

// ---------- Word .docx: это zip-архив, текст — в word/document.xml ----------

/** Достаёт один файл из zip (без сторонних библиотек: распаковку делает сам браузер). */
export async function unzipEntry(buf: ArrayBuffer, name: string): Promise<Uint8Array | null> {
  const v = new DataView(buf);
  // Конец центрального каталога — ищем с конца
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66_000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count && p + 46 <= buf.byteLength; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) return null;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const entry = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    // Некоторые программы пишут пути в архиве через «\» — понимаем и так
    if (entry.replace(/\\/g, '/') !== name) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = new Uint8Array(buf, start, size);
    if (method === 0) return data;
    if (method !== 8) return null;
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return null;
}

/** Текст документа Word: абзацы — строками, таблицы — ячейками через « | ». */
export async function readDocx(file: File): Promise<string | null> {
  const xmlBytes = await unzipEntry(await file.arrayBuffer(), 'word/document.xml');
  if (!xmlBytes) return null;
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(xmlBytes), 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const out: string[] = [];
  const textOf = (el: Element) => {
    let s = '';
    for (const n of el.getElementsByTagNameNS(W, '*')) {
      if (n.localName === 't') s += n.textContent ?? '';
      else if (n.localName === 'tab') s += '\t';
      else if (n.localName === 'br') s += '\n';
    }
    return s;
  };
  const body = xml.getElementsByTagNameNS(W, 'body')[0];
  if (!body) return null;
  for (const block of body.children) {
    if (block.localName === 'p') out.push(textOf(block));
    else if (block.localName === 'tbl') {
      for (const row of block.getElementsByTagNameNS(W, 'tr')) {
        out.push([...row.getElementsByTagNameNS(W, 'tc')].map((c) => textOf(c).trim()).join(' | '));
      }
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
