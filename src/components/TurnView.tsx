import { useContext, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { ArrowsClockwise, BookOpen, CaretLeft, CaretRight, Check, Copy, PencilSimple } from '@phosphor-icons/react'
import { siblingPosition } from '../lib/conversation'
import type { TurnRecord } from '../lib/historyDb'
import { splitAnswer } from '../lib/provenance'
import { sanitizeGroundingHtml } from '../lib/sanitizeHtml'
import type { FailureAction } from '../lib/apiError'
import { answerFor } from '../store/chatStore'
import { useUiStore } from '../store/uiStore'
import { AnswerParagraphs, TurnAnswer } from './TurnAnswer'
import { plainAnswer, turnStatus } from '../lib/turnStatus'
import { AnswerStatus } from './AnswerStatus'
import { AnswerFigures } from './PageImages'
import { TurnReceipt } from './Receipts'
import { SourceExample } from './SourceExample'
import { MatchedUnit } from './UnitView'
import { WebSources } from './WebSources'
import { useAnswerFigures } from './useAnswerFigures'
import { useTurnSources } from './turnSources'
import { ScrollRootContext } from './scrollRoot'
import { FAILURE_ACTION_LABELS, storedFailureBanner, type AskFlow } from './useAskFlow'
import { StatusBanner } from './ui/StatusBanner'
import { Button, IconButton } from './ui/Button'

/** True while the element is within about a screen of the thread's visible part. */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const root = useContext(ScrollRootContext)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return setNear(true)
    const io = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root: root?.current ?? null, rootMargin: '900px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [ref, root])
  return near
}

/** The question, right-aligned, with Edit on hover or focus (v1.2: an edit asks it again as a
 * new version under the same parent). */
function QuestionBubble({ turn, canAsk, onEdit }: { turn: TurnRecord; canAsk: boolean; onEdit: (question: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const editRef = useRef<HTMLButtonElement>(null)
  const editing = draft !== null
  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])
  const cancel = () => {
    setDraft(null)
    requestAnimationFrame(() => editRef.current?.focus())
  }
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    const question = draft?.trim()
    if (!question || !canAsk) return
    setDraft(null)
    onEdit(question)
  }
  if (editing) {
    return (
      <form onSubmit={submit} className="ml-auto w-full max-w-[85%] space-y-2 rounded-md border border-line-strong bg-surface p-2">
        <div className="grow-wrap" data-value={draft}>
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                cancel()
              } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            aria-label="Edit question"
            className="w-full rounded-sm bg-transparent text-base text-fg focus-visible:outline-none sm:text-[15px]"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canAsk || !draft.trim()}>
            Send edited question
          </Button>
        </div>
      </form>
    )
  }
  return (
    <div className="group/q flex items-start justify-end gap-1">
      <IconButton
        ref={editRef}
        label="Edit question"
        disabled={!canAsk}
        onClick={() => setDraft(turn.question)}
        className="mt-1 opacity-0 group-hover/q:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
      >
        <PencilSimple className="size-4" aria-hidden="true" />
      </IconButton>
      <p className="max-w-[85%] rounded-md bg-subtle px-3.5 py-2 text-base leading-[1.6] break-words whitespace-pre-wrap text-fg sm:text-[15px]" data-question>
        {turn.question}
      </p>
    </div>
  )
}

/** "‹ 2/3 ›" between the versions of a question (v1.2). aria-disabled keeps focus at either end. */
function VersionNav({ f, turn }: { f: AskFlow; turn: TurnRecord }) {
  const { index, count, prev, next } = siblingPosition(f.turns, turn)
  if (count < 2) return null
  const atStart = index <= 0
  const atEnd = index >= count - 1
  const canNavigate = !f.busy
  return (
    <div role="group" aria-label="Versions of this question" className="inline-flex items-center">
      <IconButton
        label="Previous version"
        aria-disabled={atStart || !canNavigate ? true : undefined}
        onClick={() => !atStart && canNavigate && prev && f.handleNavigate(prev, index, count, 'Previous version')}
      >
        <CaretLeft className="size-4" aria-hidden="true" />
      </IconButton>
      <span className="min-w-8 text-center text-xs tabular-nums text-muted">
        {index + 1}/{count}
      </span>
      <IconButton
        label="Next version"
        aria-disabled={atEnd || !canNavigate ? true : undefined}
        onClick={() => !atEnd && canNavigate && next && f.handleNavigate(next, index + 2, count, 'Next version')}
      >
        <CaretRight className="size-4" aria-hidden="true" />
      </IconButton>
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <IconButton
      label={copied ? 'Copied' : 'Copy answer'}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(plainAnswer(text))
          .then(() => setCopied(true))
          .catch(() => {})
      }}
    >
      {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
    </IconButton>
  )
}

/** v1.8 verify: shown only when an independent recomputation disagrees with the book. Hedged
 * and labelled AI — the book may have a misprint, or the model may be wrong. */
export function CheckLine({ verify }: { verify: { book: number; model: number } }) {
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10000) / 10000))
  return (
    <p data-check-line className="max-w-[72ch] border-l-2 border-dashed border-line-strong pl-3 text-sm text-fg">
      <span className="mr-2 inline-block rounded-sm border border-dashed border-line-strong px-1.5 py-px text-xs font-medium text-muted">
        AI — not from your notes
      </span>
      Check this: solving it again gave {fmt(verify.model)}, where your notes give {fmt(verify.book)}. Either could be wrong — worth working through the
      last step yourself.
    </p>
  )
}

/** Google's "Search Suggestions" widget for a web-grounded answer (session memory only), the
 * one raw-HTML sink for it, always through sanitizeGroundingHtml (htmlSinks.test.ts). */
function GroundingWidget({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: sanitizeGroundingHtml(html) }} />
}

/**
 * A stored failure / timeout / interruption / passages-only turn. For a turn that isn't this
 * session's live one it renders outside the live region (inLiveRegion drops the banner's own
 * role), so opening an old conversation announces nothing.
 */
export function TurnOutcome({
  f,
  turn,
  actionable,
  canRebuild,
  onFailureAction,
}: {
  f: AskFlow
  turn: TurnRecord
  actionable: boolean
  canRebuild: boolean
  onFailureAction?: (action: FailureAction) => void
}) {
  const askAgain = (
    <Button variant="secondary" className="mt-2" onClick={() => f.handleAskAgain(turn.question)}>
      Ask again
    </Button>
  )
  const retry = (
    <Button variant="secondary" className="mt-2" onClick={() => void f.handleRetry()}>
      {FAILURE_ACTION_LABELS.retry}
    </Button>
  )
  if (turn.status === 'failed') {
    const banner = storedFailureBanner(turn, true)
    const action = banner.action
    return (
      <StatusBanner variant={banner.severity} inLiveRegion>
        <span className="block">{banner.message}</span>
        {canRebuild && <span className="block text-muted">The matched passages are under Sources.</span>}
        {actionable &&
          action &&
          (action !== 'retry' ? (
            <Button variant="secondary" className="mt-2" onClick={() => onFailureAction?.(action)}>
              {FAILURE_ACTION_LABELS[action]}
            </Button>
          ) : canRebuild ? (
            retry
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
        {actionable && (canRebuild ? retry : askAgain)}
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
          <div>
            <p className="mb-1 text-xs font-medium text-warn">Stopped</p>
            <AnswerParagraphs paragraphs={splitAnswer(turn.answer, false)} infos={[]} cite={{ labels: new Set() }} />
          </div>
        ) : (
          <p className="text-sm text-muted">Stopped before any of the answer arrived.</p>
        )}
        {actionable && (canRebuild ? retry : askAgain)}
      </div>
    )
  }
  if (turn.status === 'local' && turn.instantUnitId) {
    return (
      <div data-instant-turn className="space-y-2">
        <p className="text-sm text-muted">This question matches a part of your notes, shown above as it appears on the page. No model was asked.</p>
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
      <div data-local-turn className="space-y-2 text-sm text-muted">
        <p>{turn.citations.length > 0 ? `The ${turn.citations.length} best-matching passages are under Sources. This device only was on: nothing was sent.` : 'No passages matched.'}</p>
        {turn.sourceMatch?.kind === 'method' && <SourceExample match={turn.sourceMatch} fileName={f.titleFor(turn.sourceMatch.documentId)} />}
      </div>
    )
  }
  if (turn.status === 'interrupted' || turn.status === 'pending') {
    return (
      <StatusBanner variant="info" inLiveRegion>
        <span className="block">
          {turn.status === 'interrupted' ? 'This answer was interrupted — the tab closed before it arrived.' : 'No answer was received for this question yet.'}
        </span>
        {actionable && askAgain}
      </StatusBanner>
    )
  }
  return null
}

/**
 * One turn of the thread: the question, then the answer — the matching unit ("From your notes",
 * crops and figures), the provenance runs, a one-line status, and actions (Copy, Regenerate,
 * versions, Sources, Receipt). Its passages, crops and figures load only near the screen and
 * are released when it scrolls away (v1.9). The leaf's live parts come in as `live`.
 */
export function TurnView({
  f,
  turn,
  isLeaf,
  live,
  onFailureAction,
}: {
  f: AskFlow
  turn: TurnRecord
  isLeaf: boolean
  live?: ReactNode
  onFailureAction?: (action: FailureAction) => void
}) {
  const ref = useRef<HTMLElement>(null)
  const near = useNear(ref)
  const sourceOpen = useUiStore((s) => s.source?.turnId === turn.id)
  const openSource = useUiStore((s) => s.openSource)
  const given = isLeaf && f.leafSources ? { chunks: f.leafSources.chunks, complete: f.leafSources.complete, units: f.leafUnits } : null
  const sources = useTurnSources(turn, near || sourceOpen, given)
  const text = turn.status === 'answered' ? answerFor({ groundedSession: f.groundedSession }, turn) : null
  const units = sources?.units ?? null
  const topUnit = units?.hits[0]?.unit ?? null
  const unitShown = topUnit !== null && topUnit.kind !== 'toc'
  const figures = useAnswerFigures(
    turn.status === 'answered' || turn.status === 'local' ? turn : null,
    text,
    sources?.chunks ?? null,
    unitShown ? topUnit : null,
    near,
  )
  const grounded = f.groundedSession.get(turn.id)
  const settledOrShown = turn.status === 'answered' || turn.status === 'local'
  const liveAwaiting = isLeaf && f.isLive && f.awaitingAnswer && !settledOrShown
  const canRebuild = isLeaf && f.leafSources !== null && f.leafSources.complete && f.leafSources.chunks.length > 0

  const status =
    turn.status === 'answered'
      ? text === null
        ? null
        : (turnStatus(turn, text) ?? 'unchecked')
      : turn.status === 'local'
        ? turn.instantUnitId
          ? 'notes'
          : 'device'
        : null

  const answer = (
    <>
      {/* The source's own solution needs no model call, so it shows whatever the answer's fate. */}
      {turn.sourceMatch?.kind === 'verbatim' && !unitShown && (
        <SourceExample match={turn.sourceMatch} fileName={f.titleFor(turn.sourceMatch.documentId)} />
      )}
      {units && settledOrShown && (
        <MatchedUnit
          ctx={units}
          titleFor={f.titleFor}
          isNote={(id) => f.sourceFor(id) === 'note'}
          onOpenPage={f.openUnitPage(turn)}
          active={near}
        />
      )}
      {turn.status === 'answered' && (
        <div className="space-y-3">
          <TurnAnswer turn={turn} text={text} onCite={f.citeHandler(turn)} />
          {turn.verify && <CheckLine verify={turn.verify} />}
          <AnswerFigures state={figures} titleFor={f.titleFor} />
          {turn.sourceMatch?.kind === 'method' && !unitShown && (
            <SourceExample match={turn.sourceMatch} fileName={f.titleFor(turn.sourceMatch.documentId)} />
          )}
          {grounded?.webSources && grounded.webSources.length > 0 && <WebSources sources={grounded.webSources} />}
          {grounded?.searchEntryPointHtml && <GroundingWidget html={grounded.searchEntryPointHtml} />}
        </div>
      )}
      {turn.status === 'local' && <AnswerFigures state={figures} titleFor={f.titleFor} />}
      {turn.status !== 'answered' && (!isLeaf || !f.isLive || turn.status === 'local') && (
        <TurnOutcome f={f} turn={turn} actionable={isLeaf} canRebuild={canRebuild} onFailureAction={onFailureAction} />
      )}
      {isLeaf && f.isLive && turn.status === 'interrupted' && (
        <TurnOutcome f={f} turn={turn} actionable canRebuild={canRebuild} onFailureAction={onFailureAction} />
      )}
      {live}
      {!liveAwaiting && (
        <div className="space-y-1.5">
          {status && <AnswerStatus status={status} />}
          {turn.docLabels.length > 0 && turn.status === 'answered' && (
            <p className="text-xs text-muted">{turn.docLabels.map((d) => `Doc ${d.label} = ${f.titleFor(d.documentId)}`).join(' · ')}</p>
          )}
          <div className="-ml-2 flex flex-wrap items-center gap-0.5">
            {text !== null && <CopyButton text={text} />}
            {turn.status === 'answered' && (
              <IconButton label="Regenerate answer" disabled={!f.canQuery || f.busy} onClick={() => f.handleRegenerate(turn)}>
                <ArrowsClockwise className="size-4" aria-hidden="true" />
              </IconButton>
            )}
            <VersionNav f={f} turn={turn} />
            {turn.citations.length > 0 && (
              <button
                type="button"
                onClick={() => openSource({ turnId: turn.id, tab: 'sources', target: null })}
                aria-expanded={sourceOpen}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-xs text-muted hover:bg-subtle hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-expanded:bg-subtle aria-expanded:text-fg pointer-coarse:h-10"
              >
                <BookOpen className="size-4" aria-hidden="true" />
                Sources
                <span className="tabular-nums">{turn.citations.length}</span>
              </button>
            )}
            {(turn.egress.length > 0 || settledOrShown || !isLeaf || !f.isLive) && <TurnReceipt turn={turn} compact />}
          </div>
          {isLeaf && sources && !sources.complete && (
            <p className="text-xs text-muted">Some sources for this answer came from a document that has since been deleted.</p>
          )}
        </div>
      )}
    </>
  )

  return (
    <article ref={ref} data-turn={turn.id} data-turn-controls={turn.id} aria-label={`Question: ${turn.question.slice(0, 80)}`} className="space-y-4">
      <QuestionBubble turn={turn} canAsk={f.canQuery && !f.busy} onEdit={(q) => f.handleEdit(turn, q)} />
      {isLeaf ? (
        <div id="answer-area" ref={f.answerAreaRef} tabIndex={-1} className="space-y-4 focus:outline-none">
          {answer}
        </div>
      ) : (
        <div className="space-y-4">{answer}</div>
      )}
    </article>
  )
}
