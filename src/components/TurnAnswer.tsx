import type { TurnRecord } from '../lib/historyDb'
import { NOT_RETAINED_TEXT } from '../lib/answerCopy'
import { AI_END, AI_START } from '../lib/markdown'
import { splitAnswer, type Paragraph, type ParagraphInfo } from '../lib/provenance'
import { AI_LABEL, aiBlocks } from '../lib/turnStatus'
import { Markdown, type CiteProps } from './Markdown'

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

/**
 * An answer's paragraphs. Those the notes back read as plain text; each run of the others is one
 * block with a thin rule and one "Written by AI" chip at its start (v2.0). `infos[i]` null:
 * still arriving, not marked yet.
 */
export function AnswerParagraphs({ paragraphs, infos, cite }: { paragraphs: Paragraph[]; infos: (ParagraphInfo | null)[]; cite: CiteProps }) {
  const ai = aiBlocks(infos)
  const groups: { ai: boolean; at: number[] }[] = []
  paragraphs.forEach((_, i) => {
    const last = groups.at(-1)
    if (last && last.ai === ai[i]) last.at.push(i)
    else groups.push({ ai: ai[i] ?? false, at: [i] })
  })
  return (
    <div className="max-w-[72ch] space-y-3 text-base leading-[1.6] text-fg sm:text-[15px]" data-answer-text>
      {groups.map((g) => (
        <div key={g.at[0]} className={`space-y-3 ${g.ai ? 'border-l border-line-strong pl-3' : ''}`} data-ai-block={g.ai || undefined}>
          {g.ai && (
            <p className="text-xs leading-none">
              <span className="inline-block rounded-sm border border-line-strong px-1.5 py-1 font-medium text-muted" data-ai-chip>
                {AI_LABEL}
              </span>
            </p>
          )}
          {g.at.map((i) => (
            <div key={i} data-provenance={infos[i]?.kind ?? 'pending'} className="space-y-2">
              <Markdown source={paragraphSource(paragraphs[i])} cite={cite} />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** An answered turn's text. `text` null: an answer
 * that wasn't kept. With `onCite`, citations are buttons. */
export function TurnAnswer({ turn, text, onCite }: { turn: TurnRecord; text: string | null; onCite?: (label: number, page: number) => void }) {
  const cite: CiteProps = { labels: new Set(turn.docLabels.map((d) => d.label)), onCite }
  const paragraphs = text !== null ? splitAnswer(text, true) : []
  const infos = turn.provenance ? paragraphs.map((_, i) => turn.provenance![i] ?? { kind: 'uncited' as const, hasAi: false }) : null
  return (
    <>
      {text !== null ? (
        <AnswerParagraphs paragraphs={paragraphs} infos={infos ?? paragraphs.map(() => null)} cite={cite} />
      ) : (
        <p className="text-sm text-muted italic">{NOT_RETAINED_TEXT}</p>
      )}
      {turn.truncated && <p className="text-xs text-warn">The answer was cut short at the model&apos;s length limit.</p>}
    </>
  )
}

