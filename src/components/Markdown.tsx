import { createContext, memo, useContext, useRef, useState, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import * as I from '../icons';
import { copyText } from '../utils';
import { artifactKey, extractArtifacts, type Artifact } from '../artifacts';
import { splitMarkdown } from '../markdown-blocks';
import { ArtifactCard, ArtifactContext } from './Artifact';

function CodeBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  // Язык берём из класса language-xxx у <code>
  let lang = '';
  const child = Array.isArray(children) ? children[0] : children;
  if (child && typeof child === 'object' && 'props' in child) {
    const cls: string = (child.props as { className?: string }).className ?? '';
    lang = /language-(\S+)/.exec(cls)?.[1] ?? '';
  }
  const copy = async () => {
    const text = ref.current?.querySelector('code')?.innerText ?? '';
    await copyText(text.replace(/\n$/, ''));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="code-block">
      <div className="code-header">
        <span className="code-lang">{lang || 'текст'}</span>
        <button className={'code-copy' + (copied ? ' copied' : '')} onClick={copy}>
          {copied ? <I.Check size={14} /> : <I.Copy size={14} />}
          {copied ? 'Скопировано' : 'Копировать'}
        </button>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  );
}

/*
 * Набор компонентов создаётся ОДИН раз. Раньше он собирался заново на каждый кусочек ответа —
 * React считал карточку артефакта новой и пересоздавал её, отчего кружок загрузки дёргался.
 * Данные о текущем сообщении приходят через контекст.
 */
const MdCtx = createContext<{ artifacts: Artifact[]; messageId?: string }>({ artifacts: [] });
/** Где в тексте сообщения начинается этот кусок. */
const StartCtx = createContext(0);

const COMPONENTS: Components = {
  pre: function Pre({ node, children }) {
    const { artifacts, messageId } = useContext(MdCtx);
    const { resolved } = useContext(ArtifactContext);
    const start = useContext(StartCtx) + (node?.position?.start.offset ?? NaN);
    const local = artifacts.find((a) => a.start === start);
    if (local && messageId) {
      // С учётом истории чата: номер версии, применённые правки
      const art = resolved.get(artifactKey(messageId, local.start)) ?? local;
      return <ArtifactCard artifact={art} messageId={messageId} />;
    }
    return <CodeBlock>{children}</CodeBlock>;
  },
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  ),
};
const REMARK = [remarkGfm];
const REHYPE: NonNullable<Parameters<typeof ReactMarkdown>[0]['rehypePlugins']> = [
  [rehypeHighlight, { detect: false, ignoreMissing: true }],
];

/** Один кусок ответа. Его текст не изменился — заново он не разбирается. */
const Block = memo(function Block({ start, text, plain }: { start: number; text: string; plain: boolean }) {
  return (
    <StartCtx.Provider value={start}>
      <ReactMarkdown remarkPlugins={REMARK} rehypePlugins={plain ? undefined : REHYPE} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </StartCtx.Provider>
  );
});

export const Markdown = memo(function Markdown({
  text,
  streaming,
  messageId,
}: {
  text: string;
  streaming?: boolean;
  /** Если задан — блоки ```html и ```svg показываются карточками артефактов. */
  messageId?: string;
}) {
  const artifacts = messageId ? extractArtifacts(text) : [];
  return (
    <MdCtx.Provider value={{ artifacts, messageId }}>
      <div className={'md' + (streaming ? ' streaming' : '')}>
        {splitMarkdown(text).map((b, i) => (
          // Вместо кода артефакта видна карточка — раскрашивать его незачем
          <Block key={i} start={b.start} text={b.text} plain={artifacts.some((a) => a.start === b.start) && (b.text.match(/^\s*(```|~~~)/gm)?.length ?? 0) <= 2} />
        ))}
      </div>
    </MdCtx.Provider>
  );
});
