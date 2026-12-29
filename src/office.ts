/*
 * Excel и PowerPoint: таблица — значениями, презентация — слайдами на своих местах.
 * Диаграммы, эффекты и анимацию не рисуем. Полный вид — «Открыть в программе».
 * Слайды собираем узлами, а не строкой HTML: ничего из файла не может выполниться.
 */
import { unzipEntry } from './documents';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const kids = (el: Element | null | undefined, name?: string) => [...(el?.children ?? [])].filter((c) => !name || c.localName === name);
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0] as Element | undefined;
/** Путь из вложенных элементов: at(shape, 'spPr', 'xfrm', 'off'). */
const at = (el: Element | null | undefined, ...path: string[]) => path.reduce<Element | undefined>((e, n) => kid(e, n), el ?? undefined);
const deep = (el: Element | null | undefined, name: string) => (el ? [...el.getElementsByTagName('*')].filter((x) => x.localName === name) : []);

async function loadXml(buf: ArrayBuffer, name: string): Promise<Element | null> {
  const bytes = await unzipEntry(buf, name).catch(() => null);
  if (!bytes) return null;
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  return xml.getElementsByTagName('parsererror').length ? null : xml.documentElement;
}

/** Связи файла внутри архива: id → полный путь. */
async function loadRels(buf: ArrayBuffer, file: string): Promise<Map<string, { path: string; type: string }>> {
  const cut = file.lastIndexOf('/');
  const dir = file.slice(0, cut);
  const xml = await loadXml(buf, `${dir}/_rels/${file.slice(cut + 1)}.rels`);
  return new Map(
    kids(xml).map((r) => {
      const target = r.getAttribute('Target') ?? '';
      const parts = target.startsWith('/') ? [] : dir.split('/');
      for (const p of target.split('/')) if (p === '..') parts.pop();
        else if (p && p !== '.') parts.push(p);
      return [r.getAttribute('Id') ?? '', { path: parts.join('/'), type: (r.getAttribute('Type') ?? '').split('/').pop()! }];
    }),
  );
}

// ---------- Excel ----------

export interface SheetData {
  name: string;
  rows: string[][];
  /** Строк в файле больше, чем прочитали. */
  more: number;
}
const MAX_ROWS = 2000;
const MAX_COLS = 100;

const colIndex = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function showDate(serial: number, code: string, from1904: boolean): string {
  const d = new Date(Math.round((serial - (from1904 ? 24107 : 25569)) * 86400) * 1000);
  if (Number.isNaN(d.getTime())) return String(serial);
  const two = (n: number) => String(n).padStart(2, '0');
  const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  const date = `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
  return /[yd]/i.test(code) ? (/h/i.test(code) ? `${date} ${time}` : date) : time;
}

/** Готовые форматы Excel, у которых в файле нет записи. */
const BUILTIN: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'd.m.y', 15: 'd.m.y', 16: 'd.m', 17: 'm.y', 18: 'h:m', 19: 'h:m', 20: 'h:m', 21: 'h:m', 22: 'd.m.y h:m', 45: 'm:s h', 46: 'h', 47: 'h' };

/** shown — числа, как их показывает Excel (округлённые); иначе точные, для модели. */
export async function readXlsx(buf: ArrayBuffer, shown: boolean): Promise<SheetData[] | null> {
  const book = await loadXml(buf, 'xl/workbook.xml');
  if (!book) return null;
  const [rels, strXml, styleXml] = await Promise.all([loadRels(buf, 'xl/workbook.xml'), loadXml(buf, 'xl/sharedStrings.xml'), loadXml(buf, 'xl/styles.xml')]);
  const strings = kids(strXml, 'si').map((si) => [...kids(si, 't'), ...kids(si, 'r').flatMap((r) => kids(r, 't'))].map((t) => t.textContent).join(''));
  const codes = new Map(kids(kid(styleXml, 'numFmts')).map((f) => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '']));
  const formats = kids(kid(styleXml, 'cellXfs')).map((x) => {
    const id = Number(x.getAttribute('numFmtId'));
    // Текст в кавычках и [скобках] — не формат: «д.» в подписи не делает число датой
    return (codes.get(id) ?? BUILTIN[id] ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  });
  const from1904 = /^(1|true)$/.test(kid(book, 'workbookPr')?.getAttribute('date1904') ?? '');

  const cell = (c: Element): string => {
    const type = c.getAttribute('t');
    if (type === 'inlineStr') return deep(kid(c, 'is'), 't').map((t) => t.textContent).join('');
    const v = kid(c, 'v')?.textContent ?? '';
    const formula = kid(c, 'f')?.textContent;
    if (!v) return formula ? '=' + formula : '';
    if (type === 's') return strings[Number(v)] ?? '';
    if (type === 'b') return v === '1' ? 'ИСТИНА' : 'ЛОЖЬ';
    if (type === 'str' || type === 'e' || type === 'd') return v;
    const n = Number(v);
    if (Number.isNaN(n)) return v;
    const code = formats[Number(c.getAttribute('s') ?? -1)] ?? '';
    if (/[ydh]/i.test(code)) return showDate(n, code, from1904);
    const percent = code.includes('%');
    const x = percent ? n * 100 : n;
    const digits = /0\.(0+)/.exec(code)?.[1].length ?? (/0/.test(code) ? 0 : undefined);
    return (shown && digits !== undefined ? x.toFixed(digits) : String(Number(x.toPrecision(12)))) + (percent ? '%' : '');
  };

  const out: SheetData[] = [];
  for (const s of kids(kid(book, 'sheets'))) {
    const file = rels.get(s.getAttributeNS(R, 'id') ?? '');
    if (/hidden/i.test(s.getAttribute('state') ?? '') || file?.type !== 'worksheet') continue;
    const data = kids(kid(await loadXml(buf, file.path), 'sheetData'), 'row');
    const rows: string[][] = [];
    let more = 0;
    for (const r of data) {
      const n = Number(r.getAttribute('r')) - 1;
      const i = n >= rows.length ? n : rows.length;
      const cells = kids(r, 'c');
      if (i >= MAX_ROWS) {
        if (cells.length) more++;
        continue;
      }
      const row: string[] = [];
      cells.forEach((c, k) => {
        const ref = c.getAttribute('r');
        const j = ref ? colIndex(ref) : k;
        if (j < MAX_COLS) row[j] = cell(c);
      });
      while (rows.length < i) rows.push([]);
      rows.push(Array.from(row, (x) => x ?? ''));
    }
    while (rows.length && rows[rows.length - 1].every((x) => !x)) rows.pop();
    out.push({ name: s.getAttribute('name') ?? '', rows, more });
  }
  return out;
}

export async function readXlsxText(buf: ArrayBuffer): Promise<string | null> {
  const sheets = await readXlsx(buf, false);
  return (
    sheets
      ?.map((s) => `[лист ${s.name}]\n` + s.rows.filter((r) => r.some(Boolean)).map((r) => r.join(' | ')).join('\n') + (s.more ? `\n(показаны первые ${MAX_ROWS} строк, дальше ещё ${s.more})` : ''))
      .join('\n\n') ?? null
  );
}

// ---------- PowerPoint ----------

const MAIN = 'ppt/presentation.xml';

async function slideFiles(buf: ArrayBuffer): Promise<{ main: Element; files: string[] } | null> {
  const main = await loadXml(buf, MAIN);
  if (!main) return null;
  const rels = await loadRels(buf, MAIN);
  return { main, files: kids(kid(main, 'sldIdLst')).flatMap((s) => rels.get(s.getAttributeNS(R, 'id') ?? '')?.path ?? []) };
}

export async function readPptxText(buf: ArrayBuffer): Promise<string | null> {
  const p = await slideFiles(buf);
  if (!p) return null;
  const line = (e: Element) => [...e.getElementsByTagName('*')].map((x) => (x.localName === 't' ? x.textContent : x.localName === 'br' ? '\n' : '')).join('');
  const out: string[] = [];
  for (const [i, f] of p.files.entries()) {
    const xml = await loadXml(buf, f);
    const lines: string[] = [];
    const walk = (e: Element) => {
      if (e.localName === 'tr') lines.push(kids(e, 'tc').map((c) => line(c).trim()).join(' | '));
      else if (e.localName === 'p') lines.push(line(e));
      else kids(e).forEach(walk);
    };
    if (xml) walk(xml);
    out.push(`[слайд ${i + 1}]\n${lines.filter((l) => l.trim()).join('\n')}`);
  }
  return out.join('\n\n');
}

/** Слайд, его макет и образец: чего нет в слайде, ищем дальше по цепочке. */
interface Part {
  xml: Element;
  rels: Map<string, { path: string; type: string }>;
}
type Box = { x: number; y: number; w: number; h: number };
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

export async function readPptxPages(buf: ArrayBuffer): Promise<{ slides: HTMLElement[]; free: () => void } | null> {
  const p = await slideFiles(buf);
  if (!p) return null;
  const size = kid(p.main, 'sldSz');
  const W = Number(size?.getAttribute('cx')) || 12192000;
  const H = Number(size?.getAttribute('cy')) || 6858000;
  const parts = new Map<string, Promise<Part | null>>();
  const part = (file?: string) => {
    if (!file) return Promise.resolve(null);
    if (!parts.has(file)) parts.set(file, Promise.all([loadXml(buf, file), loadRels(buf, file)]).then(([xml, rels]) => (xml ? { xml, rels } : null)));
    return parts.get(file)!;
  };
  const next = (of: Part | null, type: string) => part([...(of?.rels.values() ?? [])].find((r) => r.type === type)?.path);
  const urls = new Map<string, Promise<string | null>>();
  const picture = (file?: string) => {
    const mime = MIME[file?.split('.').pop()?.toLowerCase() ?? ''];
    if (!file || !mime) return Promise.resolve(null);
    if (!urls.has(file)) urls.set(file, unzipEntry(buf, file).then((d) => (d ? URL.createObjectURL(new Blob([new Uint8Array(d)], { type: mime })) : null), () => null));
    return urls.get(file)!;
  };
  const cq = (emu: number) => (emu / W) * 100 + 'cqw';

  async function draw(file: string): Promise<HTMLElement> {
    const page = document.createElement('div');
    page.className = 'pptx-slide';
    page.style.aspectRatio = `${W} / ${H}`;
    const slide = await part(file);
    if (!slide) return page;
    const layout = await next(slide, 'slideLayout');
    const master = await next(layout, 'slideMaster');
    const theme = await next(master, 'theme');
    const chain = [slide, layout, master].filter((x): x is Part => !!x);

    // ---------- Цвета ----------
    const scheme = new Map(kids(at(theme?.xml, 'themeElements', 'clrScheme')).map((c) => [c.localName, c.firstElementChild?.getAttribute('lastClr') ?? c.firstElementChild?.getAttribute('val') ?? '000000']));
    const map = kid(master?.xml, 'clrMap');
    function color(box?: Element, ph?: string): string | undefined {
      const c = box && kids(box).find((x) => /Clr$/.test(x.localName));
      if (!c) return undefined;
      const v = c.getAttribute('val') ?? '';
      if (v === 'phClr') return ph;
      const hex = c.localName === 'srgbClr' ? v : c.localName === 'sysClr' ? (c.getAttribute('lastClr') ?? '') : scheme.get(map?.getAttribute(v) ?? v);
      if (!hex || !/^[\da-f]{6}$/i.test(hex)) return undefined;
      const num = (n: string) => Number(kid(c, n)?.getAttribute('val') ?? NaN) / 100000;
      const mod = num('lumMod'), off = num('lumOff'), alpha = num('alpha');
      const rgb = [0, 2, 4].map((i) => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * (mod || 1) + 255 * (off || 0))));
      return `rgb(${rgb.join(' ')} / ${Number.isNaN(alpha) ? 1 : alpha})`;
    }
    async function fill(e: Element | undefined, from: Part): Promise<string | undefined> {
      if (!e) return undefined;
      if (kid(e, 'noFill')) return 'none';
      const solid = color(kid(e, 'solidFill'));
      if (solid) return solid;
      const stops = kids(at(e, 'gradFill', 'gsLst')).map((g) => `${color(g) ?? 'transparent'} ${Number(g.getAttribute('pos')) / 1000}%`);
      if (stops.length > 1) return `linear-gradient(${Number(at(e, 'gradFill', 'lin')?.getAttribute('ang') ?? 0) / 60000 + 90}deg, ${stops.join(', ')})`;
      const url = await picture(from.rels.get(at(e, 'blipFill', 'blip')?.getAttributeNS(R, 'embed') ?? '')?.path);
      return url ? `center / 100% 100% url("${url}")` : undefined;
    }

    for (const c of chain) {
      const bg = at(c.xml, 'cSld', 'bg');
      if (!bg) continue;
      page.style.background = (await fill(kid(bg, 'bgPr'), c)) ?? color(kid(bg, 'bgRef')) ?? '#fff';
      break;
    }

    // ---------- Фигуры ----------
    const placeOf = (sp: Element) => deep(kids(sp).find((x) => /^nv/.test(x.localName)), 'ph')[0];
    const kind = (ph: Element) => ({ ctrTitle: 'title', subTitle: 'body', obj: 'body' })[ph.getAttribute('type') ?? 'obj'] ?? ph.getAttribute('type')!;
    /** Та же заготовка в макете и образце. */
    function parents(sp: Element, from: Part): Element[] {
      const ph = placeOf(sp);
      if (!ph) return [];
      const out: Element[] = [];
      for (const c of chain.slice(chain.indexOf(from) + 1)) {
        const all = kids(at(c.xml, 'cSld', 'spTree'), 'sp').filter(placeOf);
        const idx = ph.getAttribute('idx');
        const same = (c === layout && idx && all.find((x) => placeOf(x)!.getAttribute('idx') === idx)) || all.find((x) => kind(placeOf(x)!) === kind(ph));
        if (same) out.push(same);
      }
      return out;
    }

    function text(sp: Element, from: Part, to: HTMLElement, body = kid(sp, 'txBody')) {
      if (!body) return;
      const up = parents(sp, from);
      const ph = placeOf(sp);
      const base = at(master?.xml, 'txStyles', !ph ? 'otherStyle' : kind(ph) === 'title' ? 'titleStyle' : 'bodyStyle');
      const lists = [kid(body, 'lstStyle'), ...up.map((x) => at(x, 'txBody', 'lstStyle')), base];
      const box = document.createElement('div');
      box.className = 'pptx-text';
      const props = [kid(body, 'bodyPr'), ...up.map((x) => at(x, 'txBody', 'bodyPr'))];
      const attr = (n: string) => props.map((x) => x?.getAttribute(n)).find(Boolean);
      const anchor = attr('anchor');
      box.style.justifyContent = anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start';
      const inset = (n: string, d: number) => cq(Number(attr(n) ?? d));
      box.style.padding = `${inset('tIns', 45720)} ${inset('rIns', 91440)} ${inset('bIns', 45720)} ${inset('lIns', 91440)}`;
      const shrink = Number(at(body, 'bodyPr', 'normAutofit')?.getAttribute('fontScale') ?? 100000) / 100000;
      const own = color(at(sp, 'style', 'fontRef'));
      const numbers: number[] = [];
      for (const para of kids(body, 'p')) {
        const pp = kid(para, 'pPr');
        const lvl = Number(pp?.getAttribute('lvl') ?? 0);
        const levels = [pp, ...lists.map((l) => kid(l, `lvl${lvl + 1}pPr`) ?? kid(l, 'defPPr'))];
        const row = document.createElement('p');
        const algn = levels.map((l) => l?.getAttribute('algn')).find(Boolean);
        if (algn) row.style.textAlign = ({ ctr: 'center', r: 'right', just: 'justify' } as Record<string, string>)[algn] ?? 'left';
        const runs = levels.map((l) => kid(l, 'defRPr'));
        const sizeOf = (r?: Element) => (Number([r, ...runs].map((x) => x?.getAttribute('sz')).find(Boolean) ?? 1800) / 100) * shrink;
        const first = sizeOf(at(kids(para).find((x) => x.localName === 'r' || x.localName === 'fld'), 'rPr') ?? kid(para, 'endParaRPr'));
        row.style.fontSize = cq(first * 12700);
        const bullet = levels.map((l) => kids(l).find((x) => /^bu(None|Char|AutoNum)$/.test(x.localName))).find(Boolean);
        numbers.length = lvl + 1;
        if (bullet && bullet.localName !== 'buNone' && deep(para, 't').length) {
          const m = document.createElement('span');
          m.className = 'pptx-mark';
          m.textContent = bullet.localName === 'buChar' ? '•' : `${(numbers[lvl] = (numbers[lvl] ?? 0) + 1)}.`;
          row.classList.add('pptx-item');
          row.append(m);
        }
        const left = levels.map((l) => l?.getAttribute('marL')).find(Boolean);
        if (left) row.style.marginLeft = cq(Math.max(0, Number(left) - (row.firstChild ? 285750 : 0)));
        for (const r of kids(para)) {
          if (r.localName === 'br') row.append(document.createElement('br'));
          if (r.localName !== 'r' && r.localName !== 'fld') continue;
          const rp = kid(r, 'rPr');
          const span = document.createElement('span');
          span.textContent = kid(r, 't')?.textContent ?? '';
          const flag = (n: string) => [rp, ...runs].map((x) => x?.getAttribute(n)).find((x) => x != null);
          const s = span.style;
          if (sizeOf(rp) !== first) s.fontSize = cq(sizeOf(rp) * 12700);
          if (/^(1|true)$/.test(flag('b') ?? '')) s.fontWeight = '700';
          if (/^(1|true)$/.test(flag('i') ?? '')) s.fontStyle = 'italic';
          if (/sng|dbl/.test(flag('u') ?? '')) s.textDecoration = 'underline';
          if (flag('cap') === 'all') s.textTransform = 'uppercase';
          const c = color(kid(rp, 'solidFill')) ?? own ?? runs.map((x) => color(kid(x, 'solidFill'))).find(Boolean);
          if (c) s.color = c;
          const face = [rp, ...runs].map((x) => kid(x, 'latin')?.getAttribute('typeface')).find(Boolean);
          const font = face?.startsWith('+') ? at(theme?.xml, 'themeElements', 'fontScheme', face.startsWith('+mj') ? 'majorFont' : 'minorFont', 'latin')?.getAttribute('typeface') : face;
          if (font) s.fontFamily = `"${font.replace(/["\\]/g, '')}", sans-serif`;
          row.append(span);
        }
        // Маркер того же цвета, что и начало строки
        const mark = row.querySelector<HTMLElement>('.pptx-mark');
        if (mark) mark.style.color = (mark.nextElementSibling as HTMLElement | null)?.style.color ?? '';
        if (!row.childNodes.length) row.append(document.createElement('br'));
        box.append(row);
      }
      to.append(box);
    }

    type Shift = (b: Box) => Box;
    async function shapes(tree: Element | undefined, from: Part, shift: Shift, decor: boolean) {
      for (let sp of kids(tree)) {
        if (sp.localName === 'AlternateContent') sp = (kid(sp, 'Fallback') ?? kid(sp, 'Choice'))?.firstElementChild ?? sp;
        if (!/^(sp|pic|cxnSp|graphicFrame|grpSp)$/.test(sp.localName)) continue;
        // Заготовки макета («Заголовок слайда») на слайде не видны
        if (decor && placeOf(sp)) continue;
        const pr = kid(sp, sp.localName === 'grpSp' ? 'grpSpPr' : 'spPr');
        const xfrm = [kid(sp, 'xfrm'), kid(pr, 'xfrm'), ...parents(sp, from).map((x) => at(x, 'spPr', 'xfrm'))].find((x) => kid(x, 'ext'));
        const n = (e: Element | undefined, a: string) => Number(e?.getAttribute(a) ?? 0);
        const off = kid(xfrm, 'off'), ext = kid(xfrm, 'ext');
        const raw = { x: n(off, 'x'), y: n(off, 'y'), w: n(ext, 'cx'), h: n(ext, 'cy') };
        const b = shift(raw);
        if (sp.localName === 'grpSp') {
          const co = kid(xfrm, 'chOff'), ce = kid(xfrm, 'chExt');
          const kx = b.w / (n(ce, 'cx') || raw.w || 1), ky = b.h / (n(ce, 'cy') || raw.h || 1);
          await shapes(sp, from, xfrm ? (c) => ({ x: b.x + (c.x - n(co, 'x')) * kx, y: b.y + (c.y - n(co, 'y')) * ky, w: c.w * kx, h: c.h * ky }) : shift, decor);
          continue;
        }
        if (!xfrm) continue;
        const el = document.createElement('div');
        el.className = 'pptx-shape';
        const s = el.style;
        s.left = (b.x / W) * 100 + '%';
        s.top = (b.y / H) * 100 + '%';
        s.width = (b.w / W) * 100 + '%';
        s.height = (b.h / H) * 100 + '%';
        const turn = n(xfrm, 'rot') / 60000;
        if (turn) s.transform = `rotate(${turn}deg)`;
        const line = color(at(pr, 'ln', 'solidFill')) ?? (kid(pr, 'ln') && kid(kid(pr, 'ln'), 'noFill') ? undefined : color(at(sp, 'style', 'lnRef')));
        const thick = cq(n(kid(pr, 'ln'), 'w') || 9525);
        if (sp.localName === 'graphicFrame') {
          const tbl = deep(sp, 'tbl')[0];
          if (tbl) {
            const t = document.createElement('table');
            const cols = kids(kid(tbl, 'tblGrid')).map((c) => n(c, 'w'));
            const sum = cols.reduce((a, c) => a + c, 0) || 1;
            for (const c of cols) t.appendChild(document.createElement('col')).style.width = (c / sum) * 100 + '%';
            for (const tr of kids(tbl, 'tr')) {
              const row = t.insertRow();
              row.style.height = cq(n(tr, 'h'));
              for (const tc of kids(tr, 'tc')) {
                if (tc.getAttribute('hMerge') || tc.getAttribute('vMerge')) continue;
                const td = row.insertCell();
                td.colSpan = n(tc, 'gridSpan') || 1;
                td.rowSpan = n(tc, 'rowSpan') || 1;
                const back = await fill(kid(tc, 'tcPr'), from);
                if (back) td.style.background = back;
                text(sp, from, td, kid(tc, 'txBody'));
              }
            }
            el.append(t);
          } else el.classList.add('pptx-chart');
        } else if (sp.localName === 'pic') {
          const url = await picture(from.rels.get(at(sp, 'blipFill', 'blip')?.getAttributeNS(R, 'embed') ?? '')?.path);
          if (!url) continue;
          const crop = at(sp, 'blipFill', 'srcRect');
          const [l, t, r, d] = ['l', 't', 'r', 'b'].map((a) => n(crop, a) / 100000);
          const img = document.createElement('img');
          img.alt = '';
          img.src = url;
          img.style.cssText = `width:${100 / (1 - l - r)}%;height:${100 / (1 - t - d)}%;left:${(-l / (1 - l - r)) * 100}%;top:${(-t / (1 - t - d)) * 100}%`;
          el.append(img);
        } else if (sp.localName === 'cxnSp') {
          // Прямая линия по диагонали своей рамки
          const len = Math.hypot(b.w, b.h);
          const up = /^(1|true)$/.test(xfrm.getAttribute('flipV') ?? '') !== /^(1|true)$/.test(xfrm.getAttribute('flipH') ?? '');
          s.top = ((b.y + (up ? b.h : 0)) / H) * 100 + '%';
          s.width = (len / W) * 100 + '%';
          s.height = '0';
          s.borderTop = `max(1px, ${thick}) solid ${line ?? 'currentColor'}`;
          s.transformOrigin = '0 0';
          s.transform = `rotate(${((Math.atan2(b.h, b.w) * 180) / Math.PI) * (up ? -1 : 1)}deg)`;
        } else {
          const back = (await fill(pr, from)) ?? color(at(sp, 'style', 'fillRef'));
          if (back) s.background = back;
          if (line) s.border = `max(1px, ${thick}) solid ${line}`;
          const form = at(pr, 'prstGeom')?.getAttribute('prst') ?? '';
          if (form === 'ellipse') s.borderRadius = '50%';
          else if (/^(flowChartAlternateProcess|roundRect)$/.test(form)) s.borderRadius = cq(Math.min(b.w, b.h) * 0.16);
          text(sp, from, el);
        }
        page.append(el);
      }
    }
    const stay: Shift = (b) => b;
    const hides = (c: Part) => c.xml.getAttribute('showMasterSp') === '0';
    if (master && !hides(slide) && !(layout && hides(layout))) await shapes(at(master.xml, 'cSld', 'spTree'), master, stay, true);
    if (layout && !hides(slide)) await shapes(at(layout.xml, 'cSld', 'spTree'), layout, stay, true);
    await shapes(at(slide.xml, 'cSld', 'spTree'), slide, stay, false);
    return page;
  }

  const slides: HTMLElement[] = [];
  for (const f of p.files) slides.push(await draw(f));
  return { slides, free: () => urls.forEach((u) => void u.then((x) => x && URL.revokeObjectURL(x))) };
}
