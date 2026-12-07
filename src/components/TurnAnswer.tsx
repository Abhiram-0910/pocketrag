import type { TurnRecord } from '../lib/historyDb'
import { NOT_RETAINED_TEXT } from '../lib/answerCopy'
import { AI_END, AI_START } from '../lib/markdown'
import { LABEL_TEXT, splitAnswer, type Paragraph, type ParagraphInfo, type Provenance } from '../lib/provenance'
import { Markdown, type CiteProps } from './Markdown'

// v1.9: provenance is told by the rule's style and the chip's words, never by colour alone.
const KIND_CLASS: Record<Provenance, string> = {
  notes: 'border-l-2 border-solid border-accent pl-3',
  method: 'border-l-2 border-solid border-method pl-3',
  ai: 'border-l-2 border-dashed border-line-strong pl-3',
  uncited: 'border-l-2 border-dotted border-uncited pl-3',
  plain: 'border-l-2 border-transparent pl-3',
}
const CHIP_CLASS: Record<Exclude<Provenance, 'plain'>, string> = {
  notes: 'border-solid border-accent text-accent',
  method: 'border-solid border-method text-fg',
  ai: 'border-dashed border-line-strong text-muted',
  uncited: 'border-dotted border-uncited text-muted',
}

// An <ai> run's lines each carry their own markers, after any list or heading marker, so the
// Markdown parser keeps them whole; fence lines stay untouched.
const LINE_PREFIX = /^(\s*(?:[-*+]|\d{1,3}[.)]|#{1,6})\s+)?(.*)$/
const FENCE = /^\s*(```|\$\$|\\\[|\\\]|\|?\s*:?-{2,})/
function paragraphSource(p: Paragraph): string {
  // A paragraph that is all AI is labelled as a whole; inline marks are only for mixed ones.
  if (p.runs.every((r) => r.ai)) return p.runs.map((r) => r.text).join('')
  return p.runs
    .map((r) =>
      r.ai
        ? r.text
            .split('\n')
            .map((line) => {
              if (!line.trim() || FENCE.test(line)) return line
              const m = LINE_PREFIX.exec(line)!
              return `${m[1] ?? ''}${AI_START}${m[2]}${AI_END}`
            })
            .join('\n')
        : r.text,
    )
    .join('')
}

/** An answer's paragraphs, each with its provenance border, and a label where the kind
 * changes. `infos[i]` null: still arriving (no label yet). */
export function AnswerParagraphs({ paragraphs, infos, cite }: { paragraphs: Paragraph[]; infos: (ParagraphInfo | null)[]; cite: CiteProps }) {
  let previous: Provenance | null = null
  return (
    <div className="max-w-[72ch] space-y-3 text-base leading-[1.6] text-fg sm:text-[15px]" data-answer-text>
      {paragraphs.map((p, i) => {
        const info = infos[i] ?? null
        const kind: Provenance = info?.kind ?? 'plain'
        const chip = info !== null && kind !== 'plain' && kind !== previous ? kind : null
        if (info !== null && kind !== 'plain') previous = kind
        return (
          <div key={i} data-provenance={info ? kind : 'pending'} className={`space-y-2 ${KIND_CLASS[kind]}`}>
            {chip && (
              <span className={`inline-block rounded-sm border px-1.5 py-px text-xs font-medium ${CHIP_CLASS[chip]}`} data-provenance-chip={chip}>
                {LABEL_TEXT[chip]}
              </span>
            )}
            <Markdown source={paragraphSource(p)} cite={cite} />
          </div>
        )
      })}
    </div>
  )
}

/** An answered turn's text, each paragraph with its provenance rule. `text` null means a
 * web-grounded answer that wasn't retained. With `onCite`, citations are buttons. */
export function TurnAnswer({ turn, text, onCite }: { turn: TurnRecord; text: string | null; onCite?: (label: number, page: number) => void }) {
  const cite: CiteProps = { labels: new Set(turn.docLabels.map((d) => d.label)), onCite }
  const paragraphs = text !== null ? splitAnswer(text, true) : []
  const infos = turn.provenance ? paragraphs.map((_, i) => turn.provenance![i] ?? { kind: 'uncited' as const, hasAi: false }) : null
  return (
    <>
      {turn.imageIncluded && <p className="text-xs text-muted">A page image was included in this request.</p>}
      {text !== null ? (
        <AnswerParagraphs paragraphs={paragraphs} infos={infos ?? paragraphs.map(() => null)} cite={cite} />
      ) : (
        <p className="text-sm text-muted italic">{NOT_RETAINED_TEXT}</p>
      )}
      {turn.truncated && <p className="text-xs text-warn">The answer was cut short at the model&apos;s length limit.</p>}
    </>
  )
}

