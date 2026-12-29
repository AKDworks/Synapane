/*
 * Файлы во вкладке справа: PDF страницами, Word документом, Excel таблицей, PowerPoint слайдами, остальное текстом.
 * Файла на диске нет (старый чат, перенос с другого компьютера) — показываем текст, который прочитала модель.
 */
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import * as I from '../icons';
import { api, type AttachedFile } from '../api';
import { openPdf } from '../documents';
import { copyText } from '../utils';
import { PaneBar } from './Artifact';
import { Sheets } from './DocPreview';
import { CodeText } from './PanelViews';

/** Прикреплённый файл или целая папка. */
export interface AttachedView {
  name: string;
  files: AttachedFile[];
  folder?: boolean;
}

/** Одна страница PDF: рисуем, только пока она рядом с экраном, — длинный документ не занимает память. */
function PdfPage({ doc, n, width, ratio, root }: { doc: PDFDocumentProxy; n: number; width: number; ratio: number; root: HTMLElement }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [own, setOwn] = useState(ratio);
  useEffect(() => {
    const seen = new IntersectionObserver((e) => setNear(e[e.length - 1].isIntersecting), { root, rootMargin: '900px 0px' });
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, [root]);
  useEffect(() => {
    const el = box.current;
    if (!near || !width || !el) return;
    let stop = () => {};
    let gone = false;
    void (async () => {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      if (gone) return;
      setOwn(base.height / base.width);
      const scale = width / base.width;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: scale * dpr });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const drawing = page.render({ canvas, viewport });
      stop = () => drawing.cancel();
      await drawing.promise;
      if (gone) return;
      // Поверх картинки прозрачный текст: его можно выделить и скопировать
      const text = document.createElement('div');
      text.className = 'pdf-text';
      text.style.setProperty('--total-scale-factor', String(scale));
      const { TextLayer } = await import('pdfjs-dist');
      const layer = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: page.getViewport({ scale }) });
      stop = () => layer.cancel();
      if (gone) return;
      el.replaceChildren(canvas, text);
      await layer.render();
    })().catch(() => {});
    return () => {
      gone = true;
      stop();
    };
  }, [doc, n, near, width]);
  useEffect(() => {
    if (!near) box.current?.replaceChildren();
  }, [near]);
  return <div ref={box} className="pdf-page" style={{ width, height: Math.round(width * own) }} />;
}

function PdfView({ data, onFail }: { data: ArrayBuffer; onFail: () => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    let gone = false;
    const task = openPdf(data.slice(0));
    task
      .then(async (t) => {
        const d = await t.promise;
        const v = (await d.getPage(1)).getViewport({ scale: 1 });
        if (gone) return;
        setRatio(v.height / v.width);
        setDoc(d);
      })
      .catch(() => !gone && onFail());
    return () => {
      gone = true;
      void task.then((t) => t.destroy()).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  // Панель тянут за край — страницы перерисовываются, когда остановились
  useEffect(() => {
    if (!root) return;
    let timer = 0;
    const fit = () => setWidth(Math.max(200, Math.min(900, root.clientWidth - 36)));
    fit();
    const size = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => root.clientWidth && fit(), 150);
    });
    size.observe(root);
    return () => {
      window.clearTimeout(timer);
      size.disconnect();
    };
  }, [root]);
  return (
    <div className="artifact-body doc-body pdf-body" ref={setRoot}>
      {doc && root && width > 0 && Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} width={width} ratio={ratio} root={root} />)}
    </div>
  );
}

/** Word: готовая страница узлами. */
function DocxView({ data, onFail }: { data: ArrayBuffer; onFail: () => void }) {
  const box = useNodes(async () => {
    const r = await (await import('../docx-view')).readDocxPage(data);
    return r && { nodes: [r.page], free: r.free };
  }, onFail);
  return <div className="artifact-body doc-body" ref={box} />;
}

function PptxView({ data, onFail }: { data: ArrayBuffer; onFail: () => void }) {
  const box = useNodes(async () => {
    const r = await (await import('../office')).readPptxPages(data);
    return r && { nodes: r.slides, free: r.free };
  }, onFail);
  return (
    <div className="artifact-body doc-body">
      <div className="pptx-slides" ref={box} />
    </div>
  );
}

function useNodes(read: () => Promise<{ nodes: HTMLElement[]; free: () => void } | null>, onFail: () => void) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false;
    let free = () => {};
    read().then(
      (r) => {
        if (gone) return r?.free();
        if (!r) return onFail();
        free = r.free;
        box.current?.replaceChildren(...r.nodes);
      },
      () => !gone && onFail(),
    );
    return () => {
      gone = true;
      free();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return box;
}

/** Больше строк на экране не нужно: дальше открывают в самом Excel. */
const SHOWN_ROWS = 1000;
function XlsxView({ data, onFail }: { data: ArrayBuffer; onFail: () => void }) {
  const [args, setArgs] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    let gone = false;
    import('../office')
      .then((o) => o.readXlsx(data, true))
      .then(
        (sheets) => {
          if (gone) return;
          if (!sheets) return onFail();
          setArgs({ sheets: sheets.map((s) => ({ name: s.name, rows: s.rows.slice(0, SHOWN_ROWS).map((r) => r.map((v) => (/^-?\d+\.\d+%?$/.test(v) ? v.replace('.', ',') : v))) })) });
        },
        () => !gone && onFail(),
      );
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  return <div className="artifact-body doc-body">{args && <Sheets args={args} />}</div>;
}

/** Документ по адресу: PDF, Word, Excel или PowerPoint. */
export function DocFileView({ name, url, onFail }: { name: string; url: string; onFail: () => void }) {
  const [data, setData] = useState<ArrayBuffer | null>(null);
  useEffect(() => {
    let gone = false;
    setData(null);
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error())))
      .then(
        (d) => !gone && setData(d),
        () => !gone && onFail(),
      );
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  if (!data) return <div className="artifact-body doc-body" />;
  const View = /\.docx$/i.test(name) ? DocxView : /\.xlsx$/i.test(name) ? XlsxView : /\.pptx$/i.test(name) ? PptxView : PdfView;
  return <View data={data} onFail={onFail} />;
}

/** Эти файлы — просто текст: переносим строки. Остальные показываем как код, с номерами строк. */
const CODE = /\.(?!(txt|md|log|pdf|docx|xlsx|pptx|rtf)$)[^.]+$/i;

export function AttachedFileView({ view, onOpen, onError }: { view: AttachedView; onOpen: (f: AttachedFile) => void; onError: (text: string) => void }) {
  const file = view.files[0];
  /** Документа нет или он не прочитался: вместо него текст. */
  const [plain, setPlain] = useState(!file?.doc);
  const [copied, setCopied] = useState(false);

  if (view.folder)
    return (
      <>
        <PaneBar address={view.name} />
        <div className="artifact-body pane-scroll">
          {view.files.map((f, i) => (
            <button key={i} className="tree-row" onClick={() => onOpen(f)}>
              <I.FileKind name={f.name} size={16} />
              <span className="activity-name">{f.name}</span>
            </button>
          ))}
        </div>
      </>
    );

  return (
    <>
      <PaneBar
        address={file.name}
        right={
          <>
            {file.doc && (
              <button className="btn small tool-open" onClick={() => api.openDoc(file.doc!, file.name).catch((e) => onError((e as Error).message))}>
                <I.External size={14} />
                Открыть в программе
              </button>
            )}
            <button
              className="icon-btn small"
              aria-label="Копировать текст"
              data-tip=""
              onClick={async () => {
                await copyText(file.text);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <I.Check size={16} /> : <I.Copy size={16} />}
            </button>
          </>
        }
      />
      {!plain ? (
        <DocFileView name={file.doc!} url={api.docUrl(file.doc!)} onFail={() => setPlain(true)} />
      ) : CODE.test(file.name) ? (
        <div className="pane-scroll code">
          <CodeText path={file.name} text={file.text} />
        </div>
      ) : (
        <div className="artifact-body pane-scroll file-plain">
          <pre>{file.text}</pre>
        </div>
      )}
    </>
  );
}
