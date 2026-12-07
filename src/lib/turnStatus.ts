import type { TurnRecord } from './historyDb'
import { answerStatus, splitAnswer, type AnswerStatus } from './provenance'

/** The status of an answered turn (provenance.ts), or null when it can't be told: a pre-v1.8
 * turn (no labels) or a web-grounded answer that wasn't retained. */
export function turnStatus(turn: TurnRecord, text: string | null): AnswerStatus | null {
  if (text === null || !turn.provenance) return null
  const paragraphs = splitAnswer(text, true)
  return answerStatus(
    paragraphs.map((_, i) => turn.provenance![i] ?? { kind: 'uncited' as const, hasAi: false }),
    text,
  )
}

/** The answer as plain text, without the provenance tags (Copy). */
export function plainAnswer(text: string): string {
  return splitAnswer(text, true)
    .map((p) => p.runs.map((r) => r.text).join('').trim())
    .join('\n\n')
}
