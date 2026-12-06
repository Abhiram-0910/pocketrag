import { STATUS_TEXT, type AnswerStatus as Status } from '../lib/provenance'
import { StatusBanner } from './ui/StatusBanner'

const STATUS_VARIANT: Record<Status, 'success' | 'info' | 'warning'> = {
  notes: 'success',
  mixed: 'info',
  ai: 'info',
  nothing: 'warning',
  device: 'info',
}

/** An answer's one-line status (provenance.ts's five states). */
export function AnswerStatus({ status }: { status: Status }) {
  return (
    <StatusBanner variant={STATUS_VARIANT[status]}>
      <span data-answer-status={status}>{STATUS_TEXT[status]}</span>
    </StatusBanner>
  )
}
