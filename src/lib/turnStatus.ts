import { citedPages } from './figures'
import type { TurnRecord } from './historyDb'
import { answerStatus, splitAnswer, STATUS_TEXT, type AnswerStatus, type ParagraphInfo, type Provenance } from './provenance'
import type { UnitContext } from './units'

/** The one label an answer's paragraphs carry (v2.0). Everything else is backed by the notes. */
export const AI_LABEL = 'Written by AI'
export const UNCHECKED_TEXT = 'Answered before v1.8: not checked against your notes'
export const METHOD_STATUS = "Your notes' method, your numbers"

const infosOf = (turn: Pick<TurnRecord, 'provenance'>, count: number): ParagraphInfo[] =>
  Array.from({ length: count }, (_, i) => turn.provenance?.[i] ?? { kind: 'uncited' as const, hasAi: false })

/** The status of an answered turn (provenance.ts), or null when it can't be told: a pre-v1.8
 * turn (no labels) or an answer that wasn't kept. */
export function turnStatus(turn: TurnRecord, text: string | null): AnswerStatus | null {
  if (text === null || !turn.provenance) return null
  return answerStatus(infosOf(turn, splitAnswer(text, true).length), text)
}

/** The status line's words; a worked answer on the notes' method says so here, not per paragraph. */
export function statusLine(status: AnswerStatus, infos: readonly ParagraphInfo[] | undefined): string {
  if ((status !== 'notes' && status !== 'mixed') || !infos?.some((i) => i.kind === 'method')) return STATUS_TEXT[status]
  return infos.some((i) => i.hasAi || i.kind === 'ai' || i.kind === 'uncited') ? `${METHOD_STATUS}, partly AI` : METHOD_STATUS
}

/**
 * Which paragraphs sit in a "Written by AI" block: everything not backed by the notes word for
 * word (ai, uncited, method). A heading or lead-in makes no claim, so it goes with what follows
 * it, or with what came before at the end. Null infos (still arriving) are left unmarked.
 */
export function aiBlocks(infos: readonly (ParagraphInfo | null)[]): boolean[] {
  const isAi = (k: Provenance) => k === 'ai' || k === 'uncited' || k === 'method'
  const claim = (i: ParagraphInfo | null | undefined) => (i && i.kind !== 'plain' ? i : undefined)
  return infos.map((info, i) => {
    if (!info) return false
    const from = claim(info) ?? claim(infos.slice(i + 1).find(claim)) ?? claim(infos.slice(0, i).findLast(claim))
    return from !== undefined && isAi(from.kind)
  })
}

/** The answer's text that the notes back (all of it for a pre-v1.8 turn, which has no labels). */
export function notesBackedText(turn: Pick<TurnRecord, 'answer' | 'provenance'>): string {
  if (!turn.answer || !turn.provenance) return turn.answer ?? ''
  return splitAnswer(turn.answer, true)
    .filter((_, i) => turn.provenance![i]?.kind === 'notes' || turn.provenance![i]?.kind === 'method')
    .map((p) => p.runs.filter((r) => !r.ai).map((r) => r.text).join(''))
    .join('\n\n')
}

/**
 * The units a turn may show as a card: the first ranked one the answer cites in a paragraph the
 * notes back (a linked problem and solution count as one), or the one the question asked for
 * (instant). Null for an AI-only answer. A turn without a model answer ("This device only")
 * keeps its best match: there the passages are the answer.
 */
export function shownUnits(ctx: UnitContext | null, turn: TurnRecord): UnitContext | null {
  if (!ctx || turn.status === 'local' || turn.instantUnitId) return ctx
  const pages = citedPages(notesBackedText(turn), turn.docLabels)
  const cited = (u: UnitContext['hop'] | undefined) =>
    u != null && u.kind !== 'toc' && pages.some((p) => p.documentId === u.documentId && p.page >= u.startPage && p.page <= u.endPage)
  const at = ctx.hits.findIndex(({ unit }) => cited(unit) || (unit?.linkedUnitId !== undefined && cited(ctx.linked.get(unit.linkedUnitId))))
  const hop = cited(ctx.hop) ? ctx.hop : null
  if (at >= 0) return { ...ctx, hits: ctx.hits.slice(at), hop: at === 0 ? hop : null }
  // Only the unlinked "possible solution" is cited: it stands alone.
  return hop ? { hits: [{ ...ctx.hits[0], unit: hop }], linked: new Map(), hop: null } : null
}

/** The answer as plain text, without the provenance tags (Copy). */
export function plainAnswer(text: string): string {
  return splitAnswer(text, true)
    .map((p) => p.runs.map((r) => r.text).join('').trim())
    .join('\n\n')
}
