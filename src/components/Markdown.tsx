import { Fragment, type ReactNode } from 'react'
import { parseBlocks, type Block, type Inline } from '../lib/markdown'
import { renderMath } from '../lib/math'

// "(Doc N, page M)", as provenance.ts and the Worker read it.
const CITATION = /(Doc\s+\d+[\s,]*page\s+\d+)/i
const CITATION_PARTS = /Doc\s+(\d+)[\s,]*page\s+(\d+)/i

export interface CiteProps {
  labels: Set<number>
  onCite?: (label: number, page: number) => void
}

/** Sanitised MathML (lib/math.ts: KaTeX mathml output → DOMPurify MathML profile). The one
 * v1.8 raw-HTML sink, listed in htmlSinks.test.ts. */
function MathSpan({ tex, display }: { tex: string; display: boolean }) {
  return (
    <span
      data-math
      className={display ? 'my-2 block overflow-x-auto text-base' : 'text-[1.05em]'}
      dangerouslySetInnerHTML={{ __html: renderMath(tex, display) }}
    />
  )
}

function CitedText({ text, cite }: { text: string; cite: CiteProps }) {
  if (!cite.onCite) return <>{text}</>
  return (
    <>
      {text.split(CITATION).map((part, i) => {
        const m = i % 2 === 1 ? CITATION_PARTS.exec(part) : null
        if (!m || !cite.labels.has(Number(m[1]))) return part
        return (
          <button
            key={i}
            type="button"
            aria-label={`${part}: show it on the page`}
            className="cursor-pointer rounded-sm text-accent underline decoration-1 underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={() => cite.onCite?.(Number(m[1]), Number(m[2]))}
          >
            {part}
          </button>
        )
      })}
    </>
  )
}

function Inlines({ nodes, cite }: { nodes: Inline[]; cite: CiteProps }): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return <CitedText key={i} text={n.v} cite={cite} />
      case 'strong':
        return (
          <strong key={i} className="font-semibold">
            <Inlines nodes={n.c} cite={cite} />
          </strong>
        )
      case 'em':
        return (
          <em key={i}>
            <Inlines nodes={n.c} cite={cite} />
          </em>
        )
      case 'code':
        return (
          <code key={i} className="rounded bg-subtle px-1 font-mono text-[0.9em]">
            {n.v}
          </code>
        )
      case 'link':
        // A plain link: nothing fetched until the user clicks; no opener, referrer or SEO credit.
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline underline-offset-2">
            <Inlines nodes={n.c} cite={cite} />
          </a>
        )
      case 'math':
        return <MathSpan key={i} tex={n.tex} display={n.display} />
      case 'ai':
        return (
          <span key={i} data-ai-inline className="underline decoration-line-strong decoration-dashed underline-offset-4">
            <span className="sr-only">(AI, not from your notes:) </span>
            <Inlines nodes={n.c} cite={cite} />
          </span>
        )
    }
  })
}

const HEADING_CLASS = ['', 'text-lg font-semibold', 'text-base font-semibold', 'text-sm font-semibold', 'text-sm font-semibold', 'text-sm font-medium', 'text-sm font-medium']

function BlockView({ block, cite }: { block: Block; cite: CiteProps }) {
  switch (block.t) {
    case 'heading': {
      // Answers sit under the page's own h2/h3; their headings start at h3.
      const Tag = (['h3', 'h3', 'h3', 'h4', 'h5', 'h6', 'h6'] as const)[block.level]!
      return (
        <Tag className={`mt-3 first:mt-0 ${HEADING_CLASS[block.level]}`}>
          <Inlines nodes={block.c} cite={cite} />
        </Tag>
      )
    }
    case 'p':
      return (
        <p className="whitespace-pre-line break-words">
          <Inlines nodes={block.c} cite={cite} />
        </p>
      )
    case 'list': {
      const items = block.items.map((item, i) => (
        <li key={i} className="break-words">
          <Inlines nodes={item} cite={cite} />
        </li>
      ))
      return block.ordered ? (
        <ol start={block.start} className="list-decimal space-y-1 pl-6">
          {items}
        </ol>
      ) : (
        <ul className="list-disc space-y-1 pl-6">{items}</ul>
      )
    }
    case 'code':
      return (
        <pre className="overflow-x-auto rounded bg-subtle p-3 font-mono text-xs">
          <code>{block.v}</code>
        </pre>
      )
    case 'math':
      return <MathSpan tex={block.tex} display />
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead>
              <tr>
                {block.head.map((c, i) => (
                  <th key={i} className="border-b border-line-strong px-2 py-1 font-semibold">
                    <Inlines nodes={c} cite={cite} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((c, i) => (
                    <td key={i} className="border-b border-line px-2 py-1 align-top">
                      <Inlines nodes={c} cite={cite} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

/** Markdown source (the safe subset in lib/markdown.ts) as React elements. */
export function Markdown({ source, cite }: { source: string; cite: CiteProps }) {
  return (
    <>
      {parseBlocks(source).map((block, i) => (
        <Fragment key={i}>
          <BlockView block={block} cite={cite} />
        </Fragment>
      ))}
    </>
  )
}
