import { canStream } from '../lib/answerRequest'
import { analyseAnswer } from '../lib/provenance'
import type { FailureAction } from '../lib/apiError'
import { formatClock, formatRemaining } from '../lib/retryTiming'
import { PROVIDER_LABELS } from '../lib/models'
import { formatBytes } from '../lib/receipts'
import { MatchedUnit } from './UnitView'
import { SourceExample } from './SourceExample'
import { AnswerParagraphs } from './TurnAnswer'
import { AnswerFigures } from './PageImages'
import { TurnReceipt } from './Receipts'
import { AnswerProgress } from './AnswerProgress'
import { LeafAnswer, PastTurn, TurnControlsFor, TurnOutcome } from './TurnView'
import { FAILURE_ACTION_LABELS, STORAGE_COPY, type AskFlow } from './useAskFlow'
import { StatusBanner } from './ui/StatusBanner'
import { Button } from './ui/Button'

/** The polite live regions: answer start/end, version changes, history storage. */
export function ThreadLiveRegions({ f }: { f: AskFlow }) {
  return (
    <>
        {/* v1.3: a streamed answer's start and end, announced politely (never per token). */}
        <p aria-live="polite" aria-atomic="true" className="sr-only" data-answer-announcement>
          {f.answerNote}
        </p>
        {/* v1.2: version changes (edit, regenerate, ‹ › navigation), announced politely. */}
        <p aria-live="polite" aria-atomic="true" className="sr-only" data-branch-announcement>
          {f.branchNote}
        </p>
        <div aria-live="polite" aria-atomic="true">
          {f.storage !== 'ok' && (
            <StatusBanner variant={STORAGE_COPY[f.storage].variant} className="mb-2" inLiveRegion>
              <span className="block">{STORAGE_COPY[f.storage].text}</span>
              {f.storage === 'outdated' && (
                <Button variant="secondary" className="mt-2" onClick={() => window.location.reload()}>
                  Reload
                </Button>
              )}
            </StatusBanner>
          )}
        </div>
    </>
  )
}

/** Everything under the question box: progress, the leaf's answer and outcome, the live
 * failure region, the matched unit, and the earlier turns. */
export function ChatThread({ f, onFailureAction }: { f: AskFlow; onFailureAction?: (action: FailureAction) => void }) {
  const answerAction = f.answerAction
  return (
    <>
        {f.error && (
          <StatusBanner variant="error" className="mt-2">
            {f.error}
          </StatusBanner>
        )}

        {f.diagramFallbackNote && (
          <StatusBanner variant="warning" className="mt-2">
            {f.diagramFallbackNote}
          </StatusBanner>
        )}

        {f.rerankModelProgress != null && (
          <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
            Downloading the reranking model (one time, cached after this) —{' '}
            {f.rerankModelProgress.loaded !== undefined && f.rerankModelProgress.total
              ? `${formatBytes(f.rerankModelProgress.loaded)} of ${formatBytes(f.rerankModelProgress.total)} (${f.rerankModelProgress.percent}%)`
              : `${f.rerankModelProgress.percent}%`}
          </p>
        )}

        {/* v1.3: f.stage, skeleton / streamed text, Stop. Searching happens before the turn exists. */}
        {f.stage !== null && (f.stage === 'searching' || (f.awaitingAnswer && !f.leafTimedOut && f.isLive)) && f.keyConfig !== null && (
          <AnswerProgress
            stage={f.stage}
            provider={f.keyConfig.keySource === 'shared' ? 'Gemini' : PROVIDER_LABELS[f.keyConfig.provider]}
            streams={canStream(f.keyConfig, f.isGeminiEffective && f.webSearchEnabled)}
            nonStreamingNote={f.keyConfig.keySource === 'own' && !canStream(f.keyConfig, false)}
            text={f.streamText !== null && f.streamText.turnId === f.leaf?.id ? f.streamText.text : ''}
            renderText={(t: string) => {
              // v1.8: labels appear as each paragraph completes; raw tags never show.
              const analysed = analyseAnswer(t, false, f.liveProv !== null && f.liveProv.turnId === f.leaf?.id ? f.liveProv.ctx : { sent: [], idf: () => 1 })
              return <AnswerParagraphs paragraphs={analysed.paragraphs} infos={analysed.infos} cite={{ labels: new Set() }} />
            }}
            imageIncluded={f.pendingImage?.turnId === f.leaf?.id}
            onStop={
              f.stage === 'searching'
                ? undefined
                : () => {
                    // Stop unmounts with this panel: move focus first, so it never drops to <body>.
                    f.answerAreaRef.current?.focus()
                    f.stopRef.current?.abort()
                  }
            }
          />
        )}

        {f.leafTimedOut && f.isLive && f.leaf?.status === 'timed-out' && (
          <StatusBanner variant="warning" className="mt-4 items-center">
            <span className="flex flex-wrap items-center gap-2">
              This is taking longer than expected.
              <Button variant="secondary" onClick={() => void f.handleRetry()}>
                Try again
              </Button>
            </span>
          </StatusBanner>
        )}

        {/* The current answer, a restored turn's outcome, and this session's live failure
            region. tabIndex -1: focusable by script only (see handleRetry). */}
        <div id="answer-area" ref={f.answerAreaRef} tabIndex={-1} className="focus:outline-none">
          {/* The source's own solution needs no model call, so it shows whatever the answer's fate. */}
          {f.leaf?.sourceMatch?.kind === 'verbatim' && !f.unitShown && (
            <div className="mt-4">
              <SourceExample match={f.leaf.sourceMatch} fileName={f.titleFor(f.leaf.sourceMatch.documentId)} />
            </div>
          )}
          <LeafAnswer f={f} />

          {f.leaf !== null && f.leaf.status !== 'answered' && (!f.isLive || f.leaf.status === 'local') && (
            <div className="mt-4 space-y-2">
              <TurnControlsFor f={f} turn={f.leaf} />
              <TurnOutcome f={f} turn={f.leaf} actionable onFailureAction={onFailureAction} />
              <TurnReceipt turn={f.leaf} />
            </div>
          )}

          {/* This session's pending or failed leaf: Edit stays available ("Try again" below
              re-sends the same turn; Regenerate is for answers only). */}
          {f.leaf !== null && f.leaf.status !== 'answered' && f.leaf.status !== 'local' && f.isLive && <div className="mt-4"><TurnControlsFor f={f} turn={f.leaf} /></div>}
          {f.leaf !== null && f.leaf.status === 'interrupted' && f.isLive && <div className="mt-2"><TurnOutcome f={f} turn={f.leaf} actionable onFailureAction={onFailureAction} /></div>}

          <div aria-live="polite" aria-atomic="true">
            {f.liveError && (
              <StatusBanner variant={f.liveError.severity} className="mt-4" inLiveRegion>
                <span className="block">{f.liveCopy?.message ?? f.liveError.message}</span>
                {f.liveCopy?.lines.map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))}
                {/* The live region's only change after it appears: once, at zero. */}
                {f.liveTiming && f.retryReady && <span className="block">You can try again now.</span>}
                <span className="block">Showing raw matched passages below.</span>
                {f.liveTiming ? (
                  <span className="mt-2 flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      aria-disabled={f.retryReady ? undefined : true}
                      className="aria-disabled:cursor-not-allowed aria-disabled:text-slate-400"
                      onClick={() => {
                        if (f.retryReady) void f.handleRetry()
                      }}
                    >
                      {f.retryReady ? FAILURE_ACTION_LABELS.retry : `${FAILURE_ACTION_LABELS.retry} at ${formatClock(f.liveTiming.retryAt)}`}
                    </Button>
                    {f.offerOwnKey && (
                      <Button variant="secondary" onClick={() => onFailureAction?.('use-own-key')}>
                        {FAILURE_ACTION_LABELS['use-own-key']}
                      </Button>
                    )}
                  </span>
                ) : (
                  answerAction && (
                    <Button
                      variant="secondary"
                      className="mt-2"
                      onClick={() => (answerAction === 'retry' ? void f.handleRetry() : onFailureAction?.(answerAction))}
                    >
                      {FAILURE_ACTION_LABELS[answerAction]}
                    </Button>
                  )
                )}
              </StatusBanner>
            )}
          </div>
          {/* Outside the live region and aria-hidden: a per-second change must never be
              announced. The absolute time above is what assistive tech reads. */}
          {f.liveTiming?.tick && f.countdown && !f.countdown.ready && (
            <p aria-hidden="true" className="mt-1 text-xs tabular-nums text-slate-600 dark:text-slate-400">
              Try again in {formatRemaining(f.countdown.remainingMs)}
            </p>
          )}

          {/* This session's own failed, timed-out or in-flight answer: its receipt sits under
              the live region (the banner above it is what gets announced). */}
          {f.leaf !== null && f.leaf.status !== 'answered' && f.leaf.status !== 'local' && f.isLive && f.leaf.egress.length > 0 && <TurnReceipt turn={f.leaf} />}
        </div>

        {f.leafUnits && (f.leaf?.status === 'answered' || f.leaf?.status === 'local') && (
          <MatchedUnit ctx={f.leafUnits} titleFor={f.titleFor} isNote={(id) => f.sourceFor(id) === 'note'} onOpenPage={f.openUnitPage} />
        )}
        {f.leaf?.status === 'local' && (
          <div className="mt-3">
            <AnswerFigures state={f.figures} titleFor={f.titleFor} />
          </div>
        )}

        {f.pastTurns.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-300">
              Conversation ({f.pastTurns.length})
            </summary>
            <ul className="mt-3 space-y-3">
              {f.pastTurns.map((turn) => (
                <PastTurn key={turn.id} f={f} turn={turn} />
              ))}
            </ul>
          </details>
        )}
    </>
  )
}
