/*
 * Документ Word для просмотра: заголовки, списки, таблицы, картинки, выделение текста.
 * Это не точная копия Word: колонтитулы, колонки и сложные фигуры не рисуем. Полный вид — «Открыть в программе».
 * Страницу собираем узлами, а не строкой HTML: ничего из файла не может выполниться.
 */
import { unzipEntry } from './documents';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const kids = (el: Element | null | undefined, name?: string) => [...(el?.children ?? [])].filter((c) => !name || c.localName === name);
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0];
const val = (el: Element | null | undefined, name = 'val') => el?.getAttributeNS(W, name) ?? undefined;
/** Переключатель вроде <w:b/>: есть и не выключен. */
const on = (props: Element | undefined, name: string) => {
  const el = kid(props, name);
  if (!el) return undefined;
  return !/^(0|false|off|none)$/.test(val(el) ?? '');
};

interface Style {
  based?: string;
  level?: number;
  p?: Element;
  r?: Element;
}
interface Level {
  fmt: string;
  text: string;
  start: number;
}
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

const letter = (n: number) => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26));
function roman(n: number): string {
  let s = '';
  for (const [v, t] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const)
    for (; n >= v; n -= v) s += t;
  return s;
}
const RU = 'абвгдежзиклмнопрстуфхцчшщэюя';
function count(n: number, fmt: string): string {
  if (fmt === 'lowerLetter') return letter(n);
  if (fmt === 'upperLetter') return letter(n).toUpperCase();
  if (fmt === 'lowerRoman') return roman(n);
  if (fmt === 'upperRoman') return roman(n).toUpperCase();
  if (fmt === 'russianLower') return RU[(n - 1) % RU.length];
  if (fmt === 'russianUpper') return RU[(n - 1) % RU.length].toUpperCase();
  return String(n);
}

export async function readDocxPage(buf: ArrayBuffer): Promise<{ page: HTMLElement; free: () => void } | null> {
  const load = async (name: string) => {
    const bytes = await unzipEntry(buf, name).catch(() => null);
    if (!bytes) return null;
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    return xml.getElementsByTagName('parsererror').length ? null : xml.documentElement;
  };
  const [main, styleXml, numXml, relXml] = await Promise.all(['word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels'].map(load));
  const body = kid(main, 'body');
  if (!body) return null;

  // ---------- Стили, списки, ссылки ----------
  const styles = new Map<string, Style>();
  let normal: string | undefined;
  for (const s of kids(styleXml, 'style')) {
    const id = val(s, 'styleId');
    if (!id) continue;
    const name = val(kid(s, 'name')) ?? '';
    const outline = val(kid(kid(s, 'pPr'), 'outlineLvl'));
    const level = /^title$/i.test(name) ? 0 : /^heading (\d)/i.exec(name) ? Number(/^heading (\d)/i.exec(name)![1]) : outline !== undefined && Number(outline) < 9 ? Number(outline) + 1 : undefined;
    styles.set(id, { based: val(kid(s, 'basedOn')), level, p: kid(s, 'pPr'), r: kid(s, 'rPr') });
    if (val(s, 'type') === 'paragraph' && val(s, 'default') === '1') normal = id;
  }
  /** Стиль и всё, на чём он основан: от ближнего к дальнему. */
  const chain = (id?: string): Style[] => {
    const out: Style[] = [];
    for (let s = id ? styles.get(id) : undefined; s && !out.includes(s); s = s.based ? styles.get(s.based) : undefined) out.push(s);
    return out;
  };
  const defaults = kid(kid(kid(styleXml, 'docDefaults'), 'rPrDefault'), 'rPr');

  const abstract = new Map(kids(numXml, 'abstractNum').map((a) => [val(a, 'abstractNumId'), a]));
  const nums = new Map<string, Level[]>();
  for (const n of kids(numXml, 'num')) {
    const a = abstract.get(val(kid(n, 'abstractNumId')));
    nums.set(
      val(n, 'numId') ?? '',
      kids(a, 'lvl').map((l) => ({ fmt: val(kid(l, 'numFmt')) ?? 'decimal', text: val(kid(l, 'lvlText')) ?? '', start: Number(val(kid(l, 'start')) ?? 1) })),
    );
  }
  const counters = new Map<string, number[]>();
  function marker(id: string, level: number): string {
    const levels = nums.get(id);
    const l = levels?.[level];
    if (!l || l.fmt === 'none') return '';
    if (l.fmt === 'bullet') return level % 2 ? '◦' : '•';
    const c = counters.get(id) ?? [];
    counters.set(id, c);
    c[level] = (c[level] ?? l.start - 1) + 1;
    c.length = level + 1;
    return l.text.replace(/%(\d)/g, (_, d) => count(c[d - 1] ?? levels![d - 1]?.start ?? 1, levels![d - 1]?.fmt ?? 'decimal'));
  }

  const rels = new Map(kids(relXml).map((r) => [r.getAttribute('Id'), { target: r.getAttribute('Target') ?? '', outside: r.getAttribute('TargetMode') === 'External' }]));
  const urls: string[] = [];
  const waits: Promise<void>[] = [];

  // ---------- Содержание ----------
  const el = (tag: string, cls?: string) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  };

  function picture(rel: string | null, width?: number): HTMLElement | null {
    const r = rels.get(rel);
    const mime = MIME[r?.target.split('.').pop()?.toLowerCase() ?? ''];
    if (!r || r.outside || !mime) return null;
    const img = document.createElement('img');
    img.alt = '';
    if (width) img.style.width = width + 'px';
    const file = r.target.startsWith('/') ? r.target.slice(1) : 'word/' + r.target.replace(/^\.\//, '');
    waits.push(
      unzipEntry(buf, file).then(
        (data) => {
          if (!data) return img.remove();
          const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mime }));
          urls.push(url);
          img.src = url;
        },
        () => img.remove(),
      ),
    );
    return img;
  }

  /** Картинки и надписи внутри рисунка. */
  function drawing(d: Element, to: HTMLElement) {
    const width = Number([...d.getElementsByTagName('*')].find((x) => x.localName === 'extent')?.getAttribute('cx') ?? 0) / 9525;
    for (const x of d.getElementsByTagName('*')) {
      if (x.localName === 'blip') to.append(picture(x.getAttributeNS(R, 'embed'), Math.round(width) || undefined) ?? '');
      else if (x.localName === 'imagedata') to.append(picture(x.getAttributeNS(R, 'id')) ?? '');
      else if (x.localName === 'txbxContent') {
        const box = el('div', 'docx-box');
        blocks(x, box);
        to.append(box);
      }
    }
  }

  function run(r: Element, to: HTMLElement, base: Style[]) {
    const own = kid(r, 'rPr');
    const props = [own, ...chain(val(kid(own, 'rStyle'))).map((s) => s.r), ...base.map((s) => s.r), defaults];
    const flag = (name: string) => props.map((p) => on(p, name)).find((x) => x !== undefined);
    const pick = (name: string, attr = 'val') => props.map((p) => val(kid(p, name), attr)).find((x) => x !== undefined);
    if (flag('vanish')) return;
    const span = el('span');
    const s = span.style;
    if (flag('b')) s.fontWeight = '700';
    if (flag('i')) s.fontStyle = 'italic';
    const lines = [flag('u') && 'underline', (flag('strike') || flag('dstrike')) && 'line-through'].filter(Boolean).join(' ');
    if (lines) s.textDecoration = lines;
    if (flag('caps')) s.textTransform = 'uppercase';
    const color = pick('color');
    if (/^[\da-f]{6}$/i.test(color ?? '')) s.color = '#' + color;
    const back = val(kid(own, 'shd'), 'fill');
    const mark = val(kid(own, 'highlight'));
    if (/^[\da-f]{6}$/i.test(back ?? '')) s.backgroundColor = '#' + back;
    else if (mark && mark !== 'none') s.backgroundColor = mark;
    const size = Number(pick('sz'));
    if (size) s.fontSize = size / 2 + 'pt';
    const font = pick('rFonts', 'ascii') ?? pick('rFonts', 'cs');
    if (font) s.fontFamily = `"${font.replace(/["\\]/g, '')}", ${/courier|consol|mono|cascadia/i.test(font) ? 'monospace' : /times|georgia|cambria|garamond/i.test(font) ? 'serif' : 'sans-serif'}`;
    const vert = pick('vertAlign');
    if (vert === 'superscript') s.verticalAlign = 'super';
    if (vert === 'subscript') s.verticalAlign = 'sub';
    if (vert && vert !== 'baseline') s.fontSize = '0.7em';
    const add = (c: Element) => {
      if (c.localName === 't') span.append(c.textContent ?? '');
      else if (c.localName === 'tab') span.append('\t');
      else if (c.localName === 'noBreakHyphen') span.append('\u2011');
      else if (c.localName === 'cr') span.append(el('br'));
      else if (c.localName === 'br') span.append(val(c, 'type') === 'page' ? el('span', 'docx-break') : el('br'));
      else if (c.localName === 'drawing' || c.localName === 'pict' || c.localName === 'object') drawing(c, span);
      else if (c.localName === 'AlternateContent') kids(kid(c, 'Choice') ?? kid(c, 'Fallback')).forEach(add);
    };
    kids(r).forEach(add);
    if (span.childNodes.length) to.append(span);
  }

  function inline(p: Element, to: HTMLElement, base: Style[]) {
    for (const c of kids(p)) {
      if (c.localName === 'r') run(c, to, base);
      else if (c.localName === 'hyperlink') {
        const href = rels.get(c.getAttributeNS(R, 'id'));
        if (href?.outside && /^https?:/i.test(href.target)) {
          const a = document.createElement('a');
          a.href = href.target;
          a.target = '_blank';
          a.rel = 'noreferrer';
          inline(c, a, base);
          to.append(a);
        } else inline(c, to, base);
      } else if (c.localName === 'oMath' || c.localName === 'oMathPara') {
        const m = el('i');
        m.textContent = [...c.getElementsByTagName('*')].filter((x) => x.localName === 't').map((x) => x.textContent).join('');
        to.append(m);
      } else if (c.localName === 'sdt') inline(kid(c, 'sdtContent') ?? c, to, base);
      else if (/^(ins|smartTag|fldSimple|customXml)$/.test(c.localName)) inline(c, to, base);
    }
  }

  function paragraph(p: Element, to: HTMLElement) {
    const own = kid(p, 'pPr');
    const base = chain(val(kid(own, 'pStyle')) ?? normal);
    const props = [own, ...base.map((s) => s.p)];
    const find = (name: string) => props.map((x) => kid(x, name)).find(Boolean);
    const level = base.map((s) => s.level).find((x) => x !== undefined);
    const e = el(level === undefined ? 'p' : 'h' + Math.min(6, level + 1));
    const jc = val(find('jc'));
    if (jc) e.style.textAlign = jc === 'both' || jc === 'distribute' ? 'justify' : jc === 'end' ? 'right' : jc === 'start' ? 'left' : jc;
    const num = find('numPr');
    const id = val(kid(num, 'numId'));
    if (num && id && id !== '0') {
      const at = Number(val(kid(num, 'ilvl')) ?? 0);
      const mark = marker(id, at);
      if (mark) {
        const m = el('span', 'docx-mark');
        m.textContent = mark;
        e.append(m);
        e.classList.add('docx-item');
        if (at) e.style.marginLeft = at * 24 + 'px';
      }
    } else {
      const ind = find('ind');
      const px = (name: string) => Math.max(0, Math.min(200, Number(val(ind, name) ?? 0) / 15)) || 0;
      if (ind && px('firstLine')) e.style.textIndent = px('firstLine') + 'px';
      const left = px('left') || px('start');
      if (left) e.style.marginLeft = left + 'px';
    }
    inline(p, e, base);
    if (!e.childNodes.length) e.append(el('br'));
    to.append(e);
  }

  function table(t: Element, to: HTMLElement) {
    const out = el('table');
    /** Ячейки, которые тянутся вниз: столбец → ячейка. */
    const open = new Map<number, HTMLTableCellElement>();
    for (const tr of kids(t).flatMap((x) => (x.localName === 'tr' ? [x] : x.localName === 'sdt' ? kids(kid(x, 'sdtContent'), 'tr') : []))) {
      const row = el('tr');
      let col = 0;
      for (const tc of kids(tr).flatMap((x) => (x.localName === 'tc' ? [x] : x.localName === 'sdt' ? kids(kid(x, 'sdtContent'), 'tc') : []))) {
        const props = kid(tc, 'tcPr');
        const span = Math.max(1, Number(val(kid(props, 'gridSpan')) ?? 1));
        const merge = kid(props, 'vMerge');
        const above = open.get(col);
        if (merge && val(merge) !== 'restart' && above) above.rowSpan++;
        else {
          const td = document.createElement('td');
          if (span > 1) td.colSpan = span;
          const back = val(kid(props, 'shd'), 'fill');
          if (/^[\da-f]{6}$/i.test(back ?? '')) td.style.backgroundColor = '#' + back;
          blocks(tc, td);
          row.append(td);
          if (merge) open.set(col, td);
          else open.delete(col);
        }
        col += span;
      }
      out.append(row);
    }
    to.append(out);
  }

  function blocks(from: Element, to: HTMLElement) {
    for (const b of kids(from)) {
      if (b.localName === 'p') paragraph(b, to);
      else if (b.localName === 'tbl') table(b, to);
      else if (b.localName === 'sdt') blocks(kid(b, 'sdtContent') ?? b, to);
      else if (/^(ins|customXml)$/.test(b.localName)) blocks(b, to);
    }
  }

  const page = el('div', 'doc-page docx');
  blocks(body, page);
  await Promise.all(waits);
  return { page, free: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}
