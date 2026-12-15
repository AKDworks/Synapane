/*
 * Документы для повседневной работы: презентация (PowerPoint), документ (Word или PDF), таблица (Excel).
 * Модель присылает только содержание (заголовки, пункты, абзацы, строки таблицы), файл собирает Synapane:
 * ни Python, ни Office ставить не нужно, работает без интернета.
 *  - .pptx — pptxgenjs;
 *  - .docx — docx;
 *  - .xlsx — собираем сами (это zip с XML), без тяжёлых библиотек;
 *  - .pdf  — HTML печатает в PDF Microsoft Edge без окна (он есть в Windows).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { createRequire } from 'node:module';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageBreak,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

// pptxgenjs — модуль CommonJS: берём класс через require (так одинаково работает и в Node, и в проверке типов)
const PptxGenJS = createRequire(import.meta.url)('pptxgenjs') as typeof import('pptxgenjs').default;

export class DocError extends Error {}

// ---------- Что присылает модель ----------

export interface Slide {
  title?: string;
  bullets?: string[];
  text?: string;
  table?: unknown[][];
}

/** Кусок документа: заголовок, абзац, список, таблица, разрыв страницы. */
export interface Block {
  type: 'heading' | 'paragraph' | 'bullets' | 'numbered' | 'table' | 'pagebreak';
  text?: string;
  level?: number;
  items?: string[];
  rows?: unknown[][];
}

export interface Sheet {
  name?: string;
  rows?: unknown[][];
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((x) => x.trim()) : []);
const grid = (v: unknown): string[][] =>
  Array.isArray(v) ? v.filter(Array.isArray).map((r) => (r as unknown[]).map(str)) : [];

// ---------- Презентация ----------

const ACCENT = 'D97757';

export async function makePresentation(
  file: string,
  a: { title?: unknown; subtitle?: unknown; theme?: unknown; slides?: unknown },
): Promise<{ slides: number }> {
  const slides = (Array.isArray(a.slides) ? a.slides : []) as Slide[];
  if (!slides.length && !a.title) throw new DocError('Нужны title и slides — хотя бы один слайд.');
  const dark = a.theme === 'dark';
  const bg = dark ? '1F1E1C' : 'FFFFFF';
  const fg = dark ? 'F2EFEA' : '222222';
  const muted = dark ? 'B5B0A8' : '666666';

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 × 7.5 дюйма, 16:9
  pptx.title = str(a.title);

  // Титульный слайд
  const t = pptx.addSlide();
  t.background = { color: bg };
  t.addShape(pptx.ShapeType.rect, { x: 0.8, y: 3.2, w: 0.12, h: 1.3, fill: { color: ACCENT }, line: { color: ACCENT } });
  t.addText(str(a.title) || 'Презентация', { x: 1.1, y: 2.6, w: 11.4, h: 1.5, fontSize: 40, bold: true, color: fg, fontFace: 'Segoe UI' });
  if (a.subtitle) t.addText(str(a.subtitle), { x: 1.1, y: 4.1, w: 11.4, h: 0.8, fontSize: 20, color: muted, fontFace: 'Segoe UI' });

  for (const s of slides) {
    const sl = pptx.addSlide();
    sl.background = { color: bg };
    sl.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.55, w: 0.08, h: 0.7, fill: { color: ACCENT }, line: { color: ACCENT } });
    sl.addText(str(s.title), { x: 0.85, y: 0.45, w: 11.8, h: 0.9, fontSize: 30, bold: true, color: fg, fontFace: 'Segoe UI' });
    let y = 1.6;
    const bullets = strs(s.bullets);
    const table = grid(s.table);
    if (s.text) {
      const h = table.length || bullets.length ? 1.2 : 5.2;
      sl.addText(str(s.text), { x: 0.85, y, w: 11.8, h, fontSize: 18, color: fg, fontFace: 'Segoe UI', valign: 'top', fit: 'shrink' });
      y += h + 0.1;
    }
    if (bullets.length) {
      const h = table.length ? 2.2 : 7.5 - y - 0.5;
      sl.addText(
        bullets.map((b) => ({ text: b, options: { bullet: { code: '25CF' }, paraSpaceAfter: 8 } })),
        { x: 0.85, y, w: 11.8, h, fontSize: bullets.length > 6 ? 18 : 22, color: fg, fontFace: 'Segoe UI', valign: 'top', fit: 'shrink' },
      );
      y += h + 0.1;
    }
    if (table.length) {
      sl.addTable(
        table.map((r, i) =>
          r.map((c) => ({
            text: c,
            options: i === 0 ? { bold: true, color: 'FFFFFF', fill: { color: ACCENT } } : { color: fg, fill: { color: dark ? '2A2926' : 'F5F3EF' } },
          })),
        ),
        { x: 0.85, y, w: 11.8, fontSize: 14, fontFace: 'Segoe UI', border: { type: 'solid', color: dark ? '444444' : 'DDDDDD', pt: 0.5 } },
      );
    }
  }
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await pptx.writeFile({ fileName: file });
  return { slides: slides.length + 1 };
}

// ---------- Документ Word ----------

export async function makeDocx(file: string, a: { title?: unknown; blocks?: unknown }): Promise<{ blocks: number }> {
  const blocks = (Array.isArray(a.blocks) ? a.blocks : []) as Block[];
  if (!blocks.length && !a.title) throw new DocError('Нужны title и blocks — содержание документа.');
  const children: (Paragraph | Table)[] = [];
  if (a.title) children.push(new Paragraph({ text: str(a.title), heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER }));
  let list = 0;
  for (const b of blocks) {
    if (b.type === 'heading') {
      const lv = Math.min(3, Math.max(1, Number(b.level) || 1));
      children.push(new Paragraph({ text: str(b.text), heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][lv - 1] }));
    } else if (b.type === 'bullets') {
      for (const it of strs(b.items)) children.push(new Paragraph({ text: it, bullet: { level: 0 } }));
    } else if (b.type === 'numbered') {
      // У каждого нумерованного списка своя нумерация с 1
      list++;
      for (const it of strs(b.items)) children.push(new Paragraph({ text: it, numbering: { reference: 'numbers', level: 0, instance: list } }));
    } else if (b.type === 'table') {
      const rows = grid(b.rows);
      if (!rows.length) continue;
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: rows.map(
            (r, i) =>
              new TableRow({
                tableHeader: i === 0,
                children: r.map((c) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: c, bold: i === 0 })] })] })),
              }),
          ),
        }),
      );
      children.push(new Paragraph({ text: '' }));
    } else if (b.type === 'pagebreak') {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    } else {
      // Абзац; пустые строки внутри — отдельные абзацы
      for (const part of str(b.text).split(/\n{2,}/)) children.push(new Paragraph({ text: part.trim(), spacing: { after: 120 } }));
    }
  }
  const doc = new Document({
    title: str(a.title),
    styles: { default: { document: { run: { font: 'Times New Roman', size: 28 } } } }, // 14 пт, как в школе и вузе
    numbering: {
      config: [
        { reference: 'numbers', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
      ],
    },
    sections: [{ children }],
  });
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, await Packer.toBuffer(doc));
  return { blocks: blocks.length };
}

// ---------- PDF (через Edge) ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function docHtml(title: string, blocks: Block[]): string {
  const body = blocks
    .map((b) => {
      if (b.type === 'heading') {
        const lv = Math.min(3, Math.max(1, Number(b.level) || 1)) + 1;
        return `<h${lv}>${esc(str(b.text))}</h${lv}>`;
      }
      if (b.type === 'bullets') return `<ul>${strs(b.items).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
      if (b.type === 'numbered') return `<ol>${strs(b.items).map((i) => `<li>${esc(i)}</li>`).join('')}</ol>`;
      if (b.type === 'table') {
        const rows = grid(b.rows);
        return `<table>${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</table>`;
      }
      if (b.type === 'pagebreak') return '<div style="page-break-after: always"></div>';
      return str(b.text)
        .split(/\n{2,}/)
        .map((p) => `<p>${esc(p.trim())}</p>`)
        .join('');
    })
    .join('\n');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: A4; margin: 20mm 15mm 20mm 25mm; }
body { font-family: 'Times New Roman', serif; font-size: 14pt; line-height: 1.5; color: #111; }
h1 { text-align: center; font-size: 18pt; margin: 0 0 16pt; }
h2 { font-size: 16pt; margin: 18pt 0 8pt; } h3 { font-size: 14pt; margin: 14pt 0 6pt; } h4 { font-size: 14pt; font-style: italic; }
p { margin: 0 0 8pt; text-align: justify; text-indent: 1.25cm; }
table { border-collapse: collapse; width: 100%; margin: 8pt 0 12pt; font-size: 12pt; }
th, td { border: 1px solid #888; padding: 4pt 6pt; text-align: left; vertical-align: top; } th { background: #eee; }
</style></head><body>${title ? `<h1>${esc(title)}</h1>` : ''}${body}</body></html>`;
}

function findEdge(): string | null {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft\\Edge\\Application\\msedge.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export async function makePdf(file: string, a: { title?: unknown; blocks?: unknown }): Promise<{ blocks: number }> {
  const blocks = (Array.isArray(a.blocks) ? a.blocks : []) as Block[];
  if (!blocks.length && !a.title) throw new DocError('Нужны title и blocks — содержание документа.');
  const edge = findEdge();
  if (!edge) throw new DocError('Для PDF нужен Microsoft Edge, а он не найден. Сделай документ в формате docx.');
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'synapane-pdf-'));
  try {
    const html = path.join(tmp, 'doc.html');
    await fsp.writeFile(html, docHtml(str(a.title), blocks), 'utf8');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const out = path.join(tmp, 'out.pdf');
    await new Promise<void>((resolve, reject) => {
      const p = spawn(
        edge,
        [
          '--headless=new',
          '--disable-gpu',
          '--no-first-run',
          '--no-pdf-header-footer',
          `--user-data-dir=${path.join(tmp, 'profile')}`,
          `--print-to-pdf=${out}`,
          'file:///' + html.replace(/\\/g, '/'),
        ],
        { windowsHide: true, stdio: 'ignore' },
      );
      const timer = setTimeout(() => {
        p.kill();
        reject(new DocError('Edge не успел сделать PDF за минуту.'));
      }, 60_000);
      p.on('error', (e) => reject(new DocError('Edge не запустился: ' + e.message)));
      p.on('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (!fs.existsSync(out)) throw new DocError('Edge не сделал PDF.');
    await fsp.copyFile(out, file);
    return { blocks: blocks.length };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- Таблица Excel (свой маленький xlsx) ----------

const colName = (i: number) => {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function sheetXml(rows: unknown[][]): string {
  const widths: number[] = [];
  const body = rows
    .map((r, ri) => {
      const cells = r
        .map((v, ci) => {
          const ref = colName(ci) + (ri + 1);
          const len = str(v).length;
          widths[ci] = Math.max(widths[ci] ?? 8, Math.min(60, len + 2));
          const bold = ri === 0 ? ' s="1"' : '';
          if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${bold}><v>${v}</v></c>`;
          const sv = str(v);
          if (sv.startsWith('=') && sv.length > 1) return `<c r="${ref}"${bold}><f>${xmlEsc(sv.slice(1))}</f></c>`;
          // Числа, пришедшие строкой («12,5» или «12.5»), — числом, чтобы с ними работали формулы
          const num = sv.trim().replace(/\s/g, '').replace(',', '.');
          if (sv.trim() && /^-?\d+(\.\d+)?$/.test(num)) return `<c r="${ref}"${bold}><v>${Number(num)}</v></c>`;
          if (!sv) return '';
          return `<c r="${ref}" t="inlineStr"${bold}><is><t xml:space="preserve">${xmlEsc(sv)}</t></is></c>`;
        })
        .join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    })
    .join('');
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`;
}

export async function makeXlsx(file: string, a: { sheets?: unknown }): Promise<{ sheets: number; rows: number }> {
  const sheets = (Array.isArray(a.sheets) ? a.sheets : []) as Sheet[];
  if (!sheets.length) throw new DocError('Нужен sheets — хотя бы один лист с rows (первая строка — заголовки).');
  const used = new Set<string>();
  const names = sheets.map((s, i) => {
    let n = (str(s.name) || `Лист${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || `Лист${i + 1}`;
    while (used.has(n.toLowerCase())) n = n.slice(0, 28) + ` ${i + 1}`;
    used.add(n.toLowerCase());
    return n;
  });
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  // Стиль 1 — жирная строка заголовков
  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
  );
  let rows = 0;
  sheets.forEach((s, i) => {
    const r = Array.isArray(s.rows) ? (s.rows.filter(Array.isArray) as unknown[][]) : [];
    rows += r.length;
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(r));
  });
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return { sheets: sheets.length, rows };
}
