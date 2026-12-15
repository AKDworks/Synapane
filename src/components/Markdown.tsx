import { createContext, memo, useContext, useRef, useState, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import * as I from '../icons';
import { copyText } from '../utils';
import { artifactKey, extractArtifacts, type Artifact } from '../artifacts';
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

const COMPONENTS: Components = {
  pre: function Pre({ node, children }) {
    const { artifacts, messageId } = useContext(MdCtx);
    const { resolved } = useContext(ArtifactContext);
    const offset = node?.position?.start.offset;
    const local = artifacts.find((a) => a.start === offset);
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
        <ReactMarkdown remarkPlugins={REMARK} rehypePlugins={REHYPE} components={COMPONENTS}>
          {text}
        </ReactMarkdown>
      </div>
    </MdCtx.Provider>
  );
});
