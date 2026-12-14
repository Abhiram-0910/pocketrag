import { useEffect, useRef, type ReactNode } from 'react'
import { canStream } from '../lib/answerRequest'
import { analyseAnswer } from '../lib/provenance'
import type { FailureAction } from '../lib/apiError'
import { WEB_SEARCH_UI } from '../lib/featureFlags'
import { formatClock } from '../lib/retryTiming'
import { PROVIDER_LABELS } from '../lib/models'
import { formatBytes } from '../lib/receipts'
import { useChatStore } from '../store/chatStore'
import { AnswerParagraphs } from './TurnAnswer'
import { AnswerProgress } from './AnswerProgress'
import { TurnView } from './TurnView'
import { ScrollRootContext } from './scrollRoot'
import { FAILURE_ACTION_LABELS, STORAGE_COPY, type AskFlow } from './useAskFlow'
import { StatusBanner } from './ui/StatusBanner'
import { Button } from './ui/Button'

/**
 * The thread's scroll container. Follows the newest turn and the streaming answer while the
 * reader is at the bottom; leaves them alone once they scroll up. Opening a conversation
 * starts at its end, and asking always goes to the new question.
 */
export function ThreadScroller({ f, children }: { f: AskFlow; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const lastTop = useRef(0)
  const asking = f.stage !== null
  const conversationId = useChatStore((s) => s.activeConversationId)
  const streamLength = f.streamText?.text.length ?? 0
  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = el.scrollHeight
    atBottom.current = true
  }, [conversationId])
  // Before the follow effect below, so a question asked while scrolled up is followed too.
  useEffect(() => {
    if (asking) atBottom.current = true
  }, [asking])
  useEffect(() => {
    const el = ref.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [f.path.length, streamLength, f.stage, f.leaf?.status])
  // Crops and figures arrive after the text: keep following while the reader is at the bottom.
  const innerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    const inner = innerRef.current
    if (!el || !inner || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(inner)
    return () => ro.disconnect()
  }, [])
  return (
    <ScrollRootContext.Provider value={ref}>
      <div
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget
          // The event arrives after the scroll: a crop drawn in between leaves a gap the reader
          // didn't make, so only moving up stops the following.
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) atBottom.current = true
          else if (el.scrollTop < lastTop.current) atBottom.current = false
          lastTop.current = el.scrollTop
        }}
        className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:auto]"
      >
        <div ref={innerRef} className="mx-auto w-full max-w-[720px] px-4 pt-6 pb-8 sm:px-6">
          {children}
        </div>
      </div>
    </ScrollRootContext.Provider>
  )
}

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
          <StatusBanner variant={STORAGE_COPY[f.storage].variant} className="mb-4" inLiveRegion>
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

function Progress({ f }: { f: AskFlow }) {
  if (f.stage === null || f.keyConfig === null) return null
  return (
    <AnswerProgress
      stage={f.stage}
      provider={f.keyConfig.keySource === 'shared' ? 'Gemini' : PROVIDER_LABELS[f.keyConfig.provider]}
      streams={canStream(f.keyConfig, WEB_SEARCH_UI && f.isGeminiEffective && f.webSearchEnabled)}
      nonStreamingNote={f.keyConfig.keySource === 'own' && !canStream(f.keyConfig, false)}
      text={f.streamText !== null && f.streamText.turnId === f.leaf?.id ? f.streamText.text : ''}
      renderText={(t: string) => {
        // v1.8: labels appear as each paragraph completes; raw tags never show.
        const analysed = analyseAnswer(t, false, f.liveProv !== null && f.liveProv.turnId === f.leaf?.id ? f.liveProv.ctx : { sent: [], idf: () => 1 })
        return <AnswerParagraphs paragraphs={analysed.paragraphs} infos={analysed.infos} cite={{ labels: new Set() }} />
      }}
      imageIncluded={f.pendingImage?.turnId === f.leaf?.id}
    />
  )
}

/** The leaf's live parts: the streaming answer and the slow-answer prompt. */
function LiveParts({ f }: { f: AskFlow }) {
  return (
    <>
      {f.stage !== null && f.stage !== 'searching' && f.awaitingAnswer && !f.leafTimedOut && f.isLive && <Progress f={f} />}
      {f.leafTimedOut && f.isLive && f.leaf?.status === 'timed-out' && (
        <StatusBanner variant="warning">
          <span className="flex flex-wrap items-center gap-2">
            This is taking longer than expected.
            <Button variant="secondary" onClick={() => void f.handleRetry()}>
              Try again
            </Button>
          </span>
        </StatusBanner>
      )}
    </>
  )
}

/**
 * This session's live failure, in an always-mounted polite region after the leaf (mounted
 * before any answer can fail, so the failure is announced once; a restored one renders in
 * its turn, outside every live region).
 */
function LiveFailure({ f, onFailureAction }: { f: AskFlow; onFailureAction?: (action: FailureAction) => void }) {
  const answerAction = f.answerAction
  return (
    <div aria-live="polite" aria-atomic="true">
        {f.liveError && (
          <StatusBanner variant={f.liveError.severity} inLiveRegion>
            <span className="block">{f.liveCopy?.message ?? f.liveError.message}</span>
            {f.liveCopy?.lines.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
            {/* The live region's only change after it appears: once, at zero. */}
            {f.liveTiming && f.retryReady && <span className="block">You can try again now.</span>}
            <span className="block text-muted">The matched passages are under Sources.</span>
            {f.liveTiming ? (
              <span className="mt-2 flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  aria-disabled={f.retryReady ? undefined : true}
                  className="aria-disabled:cursor-not-allowed aria-disabled:text-muted"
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
  )
}

/** Every turn on the active branch, in order, then what's in flight. */
export function ChatThread({ f, onFailureAction }: { f: AskFlow; onFailureAction?: (action: FailureAction) => void }) {
  return (
    <div className="space-y-10">
      {f.pastTurns.map((turn) => (
        <TurnView key={turn.id} f={f} turn={turn} isLeaf={false} onFailureAction={onFailureAction} />
      ))}
      {f.leaf ? (
        <TurnView key={f.leaf.id} f={f} turn={f.leaf} isLeaf live={<LiveParts f={f} />} onFailureAction={onFailureAction} />
      ) : (
        // Focus fallback target when there's no turn yet (see useAskFlow's handleRetry / Stop).
        <div id="answer-area" ref={f.answerAreaRef} tabIndex={-1} className="focus:outline-none" />
      )}
      <LiveFailure f={f} onFailureAction={onFailureAction} />
      {f.stage === 'searching' && (
        <div className="space-y-4" data-pending-question>
          {f.pendingQuestion && (
            <div className="flex justify-end">
              <p className="max-w-[85%] rounded-md bg-subtle px-3.5 py-2 text-base leading-[1.6] break-words whitespace-pre-wrap text-fg sm:text-[15px]">
                {f.pendingQuestion}
              </p>
            </div>
          )}
          <Progress f={f} />
        </div>
      )}
      {(f.error || f.diagramFallbackNote || f.rerankModelProgress != null) && (
        <div className="space-y-2">
          {f.error && <StatusBanner variant="error">{f.error}</StatusBanner>}
          {f.diagramFallbackNote && <StatusBanner variant="warning">{f.diagramFallbackNote}</StatusBanner>}
          {f.rerankModelProgress != null && (
            <p className="text-xs tabular-nums text-muted">
              Downloading the reranking model (one time, cached after this) —{' '}
              {f.rerankModelProgress.loaded !== undefined && f.rerankModelProgress.total
                ? `${formatBytes(f.rerankModelProgress.loaded)} of ${formatBytes(f.rerankModelProgress.total)} (${f.rerankModelProgress.percent}%)`
                : `${f.rerankModelProgress.percent}%`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
