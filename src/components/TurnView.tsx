import { siblingPosition } from '../lib/conversation'
import type { TurnRecord } from '../lib/historyDb'
import { splitAnswer, STATUS_TEXT } from '../lib/provenance'
import { sanitizeGroundingHtml } from '../lib/sanitizeHtml'
import type { FailureAction } from '../lib/apiError'
import { answerFor } from '../store/chatStore'
import { AnswerParagraphs, TurnAnswer } from './TurnAnswer'
import { AnswerFigures } from './PageImages'
import { TurnReceipt } from './Receipts'
import { SourceExample } from './SourceExample'
import { TurnControls } from './TurnControls'
import { WebSources } from './WebSources'
import { FAILURE_ACTION_LABELS, storedFailureBanner, type AskFlow } from './useAskFlow'
import { StatusBanner } from './ui/StatusBanner'
import { Button } from './ui/Button'

/** A turn's question with Edit / Regenerate and the version navigator (v1.2). */
export function TurnControlsFor({ f, turn }: { f: AskFlow; turn: TurnRecord }) {
  const { index, count, prev, next } = siblingPosition(f.turns, turn)
  return (
    <TurnControls
      key={turn.id}
      turn={turn}
      index={index}
      count={count}
      canAsk={f.canQuery && !f.busy}
      canNavigate={!f.busy}
      onEdit={(question) => f.handleEdit(turn, question)}
      onRegenerate={turn.status === 'answered' ? () => f.handleRegenerate(turn) : undefined}
      onPrevious={() => prev && f.handleNavigate(prev, index, count, 'Previous version')}
      onNext={() => next && f.handleNavigate(next, index + 2, count, 'Next version')}
    />
  )
}

// A stored failure / timeout / interruption of a turn that isn't this session's live
// one: same copy and actions, rendered outside the live region (inLiveRegion drops the
// banner's own role) so opening an old conversation doesn't announce it.
export function TurnOutcome({
  f,
  turn,
  actionable,
  onFailureAction,
}: {
  f: AskFlow
  turn: TurnRecord
  actionable: boolean
  onFailureAction?: (action: FailureAction) => void
}) {
    const canRebuild = actionable && f.leafSources !== null && f.leafSources.complete && f.leafSources.chunks.length > 0
    const askAgain = (
      <Button variant="secondary" className="mt-2" onClick={() => f.handleAskAgain(turn.question)}>
        Ask again
      </Button>
    )
    if (turn.status === 'failed') {
      const banner = storedFailureBanner(turn, true)
      const action = banner.action
      return (
        <StatusBanner variant={banner.severity} inLiveRegion>
          <span className="block">{banner.message}</span>
          {canRebuild && <span className="block">Showing raw matched passages below.</span>}
          {actionable &&
            action &&
            (action !== 'retry' ? (
              <Button variant="secondary" className="mt-2" onClick={() => onFailureAction?.(action)}>
                {FAILURE_ACTION_LABELS[action]}
              </Button>
            ) : canRebuild ? (
              <Button variant="secondary" className="mt-2" onClick={() => void f.handleRetry()}>
                {FAILURE_ACTION_LABELS.retry}
              </Button>
            ) : (
              askAgain
            ))}
        </StatusBanner>
      )
    }
    if (turn.status === 'timed-out') {
      return (
        <StatusBanner variant="warning" inLiveRegion>
          <span className="block">This answer timed out.</span>
          {actionable &&
            (canRebuild ? (
              <Button variant="secondary" className="mt-2" onClick={() => void f.handleRetry()}>
                {FAILURE_ACTION_LABELS.retry}
              </Button>
            ) : (
              askAgain
            ))}
        </StatusBanner>
      )
    }
    // v1.3: a streamed answer stopped part-way — the user's Stop, or the stream failed (the
    // Worker's copy, verbatim). The partial text is shown as it arrived, marked "Stopped".
    if (turn.status === 'interrupted' && turn.interruption) {
      return (
        <div className="space-y-2" data-interrupted={turn.interruption}>
          {turn.interruption === 'stream-error' && turn.failure && (
            <StatusBanner variant="warning" inLiveRegion>
              {turn.failure.message}
            </StatusBanner>
          )}
          {turn.answer ? (
            <div className="rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">Stopped</p>
              <AnswerParagraphs paragraphs={splitAnswer(turn.answer, false)} infos={[]} cite={{ labels: new Set() }} />
            </div>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-400">Stopped before any of the answer arrived.</p>
          )}
          {actionable && (canRebuild ? (
            <Button variant="secondary" onClick={() => void f.handleRetry()}>
              {FAILURE_ACTION_LABELS.retry}
            </Button>
          ) : (
            askAgain
          ))}
        </div>
      )
    }
    if (turn.status === 'local' && turn.instantUnitId) {
      return (
        <div data-instant-turn className="space-y-2">
          <StatusBanner variant="success">
            <span data-answer-status="notes">{STATUS_TEXT.notes}</span>
          </StatusBanner>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            This question matches a part of your notes, shown below as it appears on the page. No model was asked.
          </p>
          {actionable && !f.deviceOnly && f.keyConfig !== null && f.leafSources !== null && turn.id === f.leaf?.id && (
            <Button variant="secondary" disabled={f.busy} onClick={() => void f.handleExplain()}>
              Explain this
            </Button>
          )}
          {turn.verify && <CheckLine verify={turn.verify} />}
        </div>
      )
    }
    if (turn.status === 'local') {
      return (
        <div data-local-turn className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
          <p className="font-medium" data-answer-status="device">
            {STATUS_TEXT.device} (This device only)
          </p>
          <p className="mt-1">
            {f.leafSources && f.leafSources.chunks.length > 0 && turn.id === f.leaf?.id
              ? `The ${f.leafSources.chunks.length} best-matching passages from your documents are listed under Sources below.`
              : 'The best-matching passages from your documents were shown here.'}
          </p>
          {turn.sourceMatch?.kind === 'method' && turn.id === f.leaf?.id && !f.unitShown && (
            <div className="mt-2">
              <SourceExample match={turn.sourceMatch} fileName={f.titleFor(turn.sourceMatch.documentId)} />
            </div>
          )}
        </div>
      )
    }
    if (turn.status === 'interrupted' || turn.status === 'pending') {
      return (
        <StatusBanner variant="info" inLiveRegion>
          <span className="block">
            {turn.status === 'interrupted'
              ? 'This answer was interrupted — the tab closed before it arrived.'
              : 'No answer was received for this question yet.'}
          </span>
          {actionable && askAgain}
        </StatusBanner>
      )
    }
    return null
}

/** The leaf's answered card. */
export function LeafAnswer({ f }: { f: AskFlow }) {
  if (f.leaf?.status !== 'answered') return null
  const grounded = f.grounded
  return (
          <div className="mt-4 space-y-2 rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
            {<TurnControlsFor f={f} turn={f.leaf} />}
            <TurnAnswer turn={f.leaf} text={answerFor({ groundedSession: f.groundedSession }, f.leaf)} onCite={f.citeHandler(f.leaf)} />
            {f.leaf.verify && <CheckLine verify={f.leaf.verify} />}
            <AnswerFigures state={f.figures} titleFor={f.titleFor} />
            {f.leaf.sourceMatch?.kind === 'method' && !f.unitShown && (
              <SourceExample match={f.leaf.sourceMatch} fileName={f.titleFor(f.leaf.sourceMatch.documentId)} />
            )}
            {f.leaf.docLabels.length > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {f.leaf.docLabels.map((d) => `Doc ${d.label} = ${f.titleFor(d.documentId)}`).join(' · ')}
              </p>
            )}
            {grounded?.webSources && grounded.webSources.length > 0 && <WebSources sources={grounded.webSources} />}
            {grounded?.searchEntryPointHtml && (
              // Google's Grounding ToS (ai.google.dev/gemini-api/terms#grounding-with-
              // google-search) requires displaying this "Search Suggestions" widget
              // alongside any grounded result shown to an end user. Google's docs never
              // state this HTML is safe to inject unsanitized (checked directly — see
              // SECURITY_REVIEW.md), so it's sanitized before render like any other
              // externally-sourced content reaching this origin's DOM. Kept in memory for
              // this session only (chatStore.groundedSession), never stored.
              <GroundingWidget html={grounded.searchEntryPointHtml} />
            )}
            <TurnReceipt turn={f.leaf} />
          </div>
  )
}

/** An earlier turn on the active path. */
export function PastTurn({ f, turn }: { f: AskFlow; turn: TurnRecord }) {
  return (
              <li
                key={turn.id}
                className="space-y-2 rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"
              >
                <TurnControlsFor f={f} turn={turn} />
                {turn.status === 'answered' ? (
                  <>
                    <TurnAnswer turn={turn} text={answerFor({ groundedSession: f.groundedSession }, turn)} onCite={f.citeHandler(turn)} />
                    {turn.docLabels.length > 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {turn.docLabels.map((d) => `Doc ${d.label} = ${f.titleFor(d.documentId)}`).join(' · ')}
                      </p>
                    )}
                    {f.groundedSession.get(turn.id)?.webSources?.length ? (
                      <WebSources sources={f.groundedSession.get(turn.id)!.webSources!} />
                    ) : null}
                    {f.groundedSession.get(turn.id)?.searchEntryPointHtml && (
                      <GroundingWidget html={f.groundedSession.get(turn.id)?.searchEntryPointHtml as string} />
                    )}
                  </>
                ) : (
                  <TurnOutcome f={f} turn={turn} actionable={false} />
                )}
                <TurnReceipt turn={turn} />
              </li>
  )
}

/** v1.8 verify: shown only when an independent recomputation disagrees with the book. Hedged
 * and labelled AI — the book may have a misprint, or the model may be wrong. */
export /** v1.8 verify: shown only when an independent recomputation disagrees with the book. Hedged
 * and labelled AI — the book may have a misprint, or the model may be wrong. */
function CheckLine({ verify }: { verify: { book: number; model: number } }) {
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10000) / 10000))
  return (
    <p data-check-line className="rounded border-l-4 border-violet-500 bg-violet-50 px-3 py-2 text-sm text-violet-950 dark:border-violet-400 dark:bg-violet-950 dark:text-violet-100">
      <span className="mr-2 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-violet-300 dark:ring-violet-800">AI — not from your notes</span>
      Check this: solving it again gave {fmt(verify.model)}, where your notes give {fmt(verify.book)}. Either could be wrong — worth working through
      the last step yourself.
    </p>
  )
}

/** Google's "Search Suggestions" widget for a web-grounded answer (session memory only), the
 * one raw-HTML sink for it, always through sanitizeGroundingHtml (htmlSinks.test.ts). */
function GroundingWidget({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: sanitizeGroundingHtml(html) }} />
}
