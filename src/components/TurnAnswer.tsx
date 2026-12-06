import type { TurnRecord } from '../lib/historyDb'
import { NOT_RETAINED_TEXT } from '../lib/answerCopy'
import { AI_END, AI_START } from '../lib/markdown'
import { answerStatus, LABEL_TEXT, splitAnswer, STATUS_TEXT, type AnswerStatus, type Paragraph, type ParagraphInfo, type Provenance } from '../lib/provenance'
import { Markdown, type CiteProps } from './Markdown'
import { StatusBanner } from './ui/StatusBanner'

const KIND_CLASS: Record<Provenance, string> = {
  notes: 'border-emerald-500 dark:border-emerald-600',
  method: 'border-amber-500 dark:border-amber-500',
  ai: 'border-violet-500 dark:border-violet-400',
  uncited: 'border-dashed border-slate-400 dark:border-slate-500',
  plain: 'border-transparent',
}
const CHIP_CLASS: Record<Exclude<Provenance, 'plain'>, string> = {
  notes: 'bg-emerald-50 text-emerald-900 ring-emerald-300 dark:bg-emerald-950 dark:text-emerald-100 dark:ring-emerald-800',
  method: 'bg-amber-50 text-amber-900 ring-amber-300 dark:bg-amber-950 dark:text-amber-100 dark:ring-amber-800',
  ai: 'bg-violet-50 text-violet-900 ring-violet-300 dark:bg-violet-950 dark:text-violet-100 dark:ring-violet-800',
  uncited: 'bg-slate-50 text-slate-700 ring-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-600',
}

const STATUS_VARIANT: Record<AnswerStatus, 'success' | 'info' | 'warning'> = {
  notes: 'success',
  mixed: 'info',
  ai: 'info',
  nothing: 'warning',
  device: 'info',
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
    <div className="space-y-2 text-sm text-slate-900 dark:text-slate-100" data-answer-text>
      {paragraphs.map((p, i) => {
        const info = infos[i] ?? null
        const kind: Provenance = info?.kind ?? 'plain'
        const chip = info !== null && kind !== 'plain' && kind !== previous ? kind : null
        if (info !== null && kind !== 'plain') previous = kind
        return (
          <div key={i} data-provenance={info ? kind : 'pending'} className={`space-y-2 border-l-4 pl-3 ${KIND_CLASS[kind]}`}>
            {chip && <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ${CHIP_CLASS[chip]}`}>{LABEL_TEXT[chip]}</span>}
            <Markdown source={paragraphSource(p)} cite={cite} />
          </div>
        )
      })}
    </div>
  )
}

/** An answered turn's status banner, image note and text. `text` null means a web-grounded
 * answer that wasn't retained: the placeholder replaces the banner too. With `onCite`,
 * citations are buttons. Turns saved before v1.8 have no labels and say so. */
export function TurnAnswer({ turn, text, onCite }: { turn: TurnRecord; text: string | null; onCite?: (label: number, page: number) => void }) {
  const cite: CiteProps = { labels: new Set(turn.docLabels.map((d) => d.label)), onCite }
  const paragraphs = text !== null ? splitAnswer(text, true) : []
  const infos = turn.provenance ? paragraphs.map((_, i) => turn.provenance![i] ?? { kind: 'uncited' as const, hasAi: false }) : null
  const status = infos && text !== null ? answerStatus(infos, text) : null
  return (
    <>
      {status && (
        <StatusBanner variant={STATUS_VARIANT[status]}>
          <span data-answer-status={status}>{STATUS_TEXT[status]}</span>
        </StatusBanner>
      )}
      {text !== null && !infos && <p className="text-xs text-slate-500 dark:text-slate-400">Answered before v1.8: its paragraphs weren&apos;t checked against your notes.</p>}
      {turn.imageIncluded && <p className="text-xs text-slate-500 dark:text-slate-400">🖼️ A page image was included in this request.</p>}
      {text !== null ? (
        <AnswerParagraphs paragraphs={paragraphs} infos={infos ?? paragraphs.map(() => null)} cite={cite} />
      ) : (
        <p className="text-sm italic text-slate-600 dark:text-slate-400">{NOT_RETAINED_TEXT}</p>
      )}
      {turn.truncated && <p className="text-xs text-amber-800 dark:text-amber-300">The answer was cut short at the model&apos;s length limit.</p>}
    </>
  )
}
