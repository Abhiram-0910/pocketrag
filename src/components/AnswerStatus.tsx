import { CheckCircle, CircleHalf, Cpu, MagnifyingGlass, Question, type Icon } from '@phosphor-icons/react'
import type { AnswerStatus as Status, ParagraphInfo } from '../lib/provenance'
import { AI_LABEL, statusLine } from '../lib/turnStatus'
import { InfoTip } from './ui/InfoTip'

const STATUS_ICON: Record<Status | 'unchecked', Icon> = {
  notes: CheckCircle,
  mixed: CircleHalf,
  ai: Cpu,
  nothing: Question,
  device: MagnifyingGlass,
  unchecked: Question,
}

const UNCHECKED_TEXT = 'Answered before v1.8: not checked against your notes'

/** What the one label means, and what its absence means. */
function LabelKey() {
  return (
    <div className="space-y-2">
      <p className="border-l border-line-strong pl-2">
        <span className="font-medium text-fg">{AI_LABEL}</span>: general knowledge, steps worked with your numbers, or a claim none of your pages was found to
        support. Check it before you rely on it.
      </p>
      <p>Text without that label cites a page of yours, and the page&apos;s words match it. A dashed underline marks AI words inside such a paragraph.</p>
      <p>Page images are cut from your own file in this browser; nothing is sent for them.</p>
    </div>
  )
}

/** An answer's one-line status (provenance.ts's five states), above it, with the label key. */
export function AnswerStatus({ status, infos }: { status: Status | 'unchecked'; infos?: readonly ParagraphInfo[] }) {
  const StatusIcon = STATUS_ICON[status]
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted">
      <StatusIcon className={`size-4 shrink-0 ${status === 'notes' ? 'text-accent' : ''}`} aria-hidden="true" />
      <span data-answer-status={status}>{status === 'unchecked' ? UNCHECKED_TEXT : statusLine(status, infos)}</span>
      <InfoTip label="What Written by AI means">
        <LabelKey />
      </InfoTip>
    </div>
  )
}
