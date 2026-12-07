import { CheckCircle, CircleHalf, Cpu, MagnifyingGlass, Question, type Icon } from '@phosphor-icons/react'
import { LABEL_TEXT, STATUS_TEXT, type AnswerStatus as Status } from '../lib/provenance'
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

/** The four labels, each drawn the way it appears beside a paragraph (rule style + words). */
function LabelKey() {
  const rows: { rule: string; label: string; meaning: string }[] = [
    { rule: 'border-solid border-accent', label: LABEL_TEXT.notes, meaning: 'cites a page that was sent, and the page supports it.' },
    { rule: 'border-solid border-method', label: LABEL_TEXT.method, meaning: 'follows a worked example from your notes with the numbers you gave.' },
    { rule: 'border-dashed border-line-strong', label: LABEL_TEXT.ai, meaning: 'general knowledge, used only when Let AI fill gaps is on.' },
    { rule: 'border-dotted border-uncited', label: LABEL_TEXT.uncited, meaning: "no citation, or one the page doesn't support. Check it." },
  ]
  return (
    <div className="space-y-2">
      <p className="text-fg">What the labels beside each paragraph mean:</p>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.label} className={`border-l-2 pl-2 ${r.rule}`}>
            <span className="font-medium text-fg">{r.label}</span>: {r.meaning}
          </li>
        ))}
      </ul>
      <p>Page images are cut from your own file in this browser; nothing is sent for them.</p>
    </div>
  )
}

/** An answer's one-line status (provenance.ts's five states), with the label key. */
export function AnswerStatus({ status }: { status: Status | 'unchecked' }) {
  const StatusIcon = STATUS_ICON[status]
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted">
      <StatusIcon className={`size-4 shrink-0 ${status === 'notes' ? 'text-accent' : ''}`} aria-hidden="true" />
      <span data-answer-status={status}>{status === 'unchecked' ? UNCHECKED_TEXT : STATUS_TEXT[status]}</span>
      <InfoTip label="What the answer labels mean" side="top">
        <LabelKey />
      </InfoTip>
    </div>
  )
}
