import { ArrowUp, CaretDown, Files, ShieldCheck, Stop } from '@phosphor-icons/react'
import { formatRemaining } from '../lib/retryTiming'
import { useDocumentStore } from '../store/documentStore'
import type { AskFlow } from './useAskFlow'
import { Popover } from './ui/Popover'

// ConversationList's "New chat" focuses the question box through this id.
export const QUESTION_INPUT_ID = 'question-input'

const CHIP =
  'inline-flex h-7 max-w-[14rem] cursor-pointer items-center gap-1.5 rounded-sm border px-2 text-xs transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:h-9'

/** Which documents questions search: all (default) or the ones ticked here. */
function ScopeChip({ f }: { f: AskFlow }) {
  const documents = useDocumentStore((s) => s.documents)
  const scopeIds = useDocumentStore((s) => s.scopeIds)
  const setScopeIds = useDocumentStore((s) => s.setScopeIds)
  const chosen = documents.filter((d) => scopeIds.includes(d.id))
  const label = scopeIds.length === 0 ? 'All documents' : chosen.length === 1 ? chosen[0].fileName : `${chosen.length} documents`
  return (
    <Popover
      label="Documents to search"
      side="top"
      panelClassName="w-72 p-2"
      trigger={(props) => (
        <button {...props} type="button" aria-label={`Search in: ${label}`} className={`${CHIP} border-line text-fg hover:bg-subtle`} data-scope-chip>
          <Files className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
          <span className="truncate">{label}</span>
          <CaretDown className="size-3 shrink-0 text-muted" aria-hidden="true" />
        </button>
      )}
    >
      {() => (
        <fieldset>
          <legend className="px-1 pb-1 text-xs font-medium text-muted">Search in</legend>
          <label className="flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1.5 text-sm hover:bg-subtle">
            <input type="checkbox" checked={scopeIds.length === 0} onChange={() => setScopeIds([])} className="size-4 accent-accent" />
            All documents
          </label>
          {documents.length === 0 && <p className="px-1 py-1 text-xs text-muted">No documents yet.</p>}
          <div className="max-h-60 overflow-y-auto">
            {documents.map((d) => (
              <label key={d.id} className="flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1.5 text-sm hover:bg-subtle">
                <input
                  type="checkbox"
                  checked={scopeIds.includes(d.id)}
                  onChange={(e) => setScopeIds(e.target.checked ? [...scopeIds, d.id] : scopeIds.filter((id) => id !== d.id))}
                  className="size-4 accent-accent"
                />
                <span className="min-w-0 flex-1 truncate">{d.fileName}</span>
                {d.status !== 'ready' && <span className="shrink-0 text-xs text-muted">{d.status === 'error' ? 'failed' : 'reading…'}</span>}
              </label>
            ))}
          </div>
          {!f.canQuery && scopeIds.length > 0 && <p className="px-1 pt-1 text-xs text-muted">None of these is ready yet.</p>}
        </fieldset>
      )}
    </Popover>
  )
}

/**
 * The question box: grows with its text (CSS only: .grow-wrap mirrors the value), Enter sends,
 * Shift+Enter adds a line, Stop while an answer streams. Under it, the scope and This device only.
 */
export function Composer({ f }: { f: AskFlow }) {
  const streaming = f.isLive && f.awaitingAnswer && (f.stage === 'asking' || f.stage === 'writing')
  const canSend = f.canQuery && !f.busy && f.query.trim().length > 0
  return (
    <div>
      {/* Outside every live region and aria-hidden: a per-second change is never announced; the
          failure banner in the thread carries the absolute time assistive tech reads. */}
      {f.liveTiming?.tick && f.countdown && !f.countdown.ready && (
        <p aria-hidden="true" className="mb-1.5 px-1 text-xs tabular-nums text-muted" data-retry-countdown>
          Shared tier busy · try again in {formatRemaining(f.countdown.remainingMs)}
        </p>
      )}
      <form
        onSubmit={f.handleSubmit}
        className="rounded-md border border-line-strong bg-surface transition-colors duration-150 focus-within:border-accent"
      >
        <div className="grow-wrap text-base sm:text-[15px]" data-value={f.query}>
          <textarea
            ref={f.queryInputRef}
            id={QUESTION_INPUT_ID}
            rows={1}
            value={f.query}
            onChange={(e) => f.setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (canSend) f.handleSubmit()
              }
            }}
            disabled={!f.canQuery}
            placeholder={f.placeholder}
            aria-label="Question"
            className="w-full rounded-md bg-transparent text-fg placeholder:text-muted focus-visible:outline-none disabled:cursor-not-allowed"
          />
        </div>
        <div className="flex items-center gap-1.5 px-2 pb-2">
          <ScopeChip f={f} />
          <button
            type="button"
            role="switch"
            aria-checked={f.deviceOnly}
            onClick={() => f.toggleDeviceOnly(!f.deviceOnly)}
            title={f.deviceOnly ? 'On: no model is asked and nothing is sent' : 'Off: answers are written by the model'}
            className={`${CHIP} ${f.deviceOnly ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:bg-subtle hover:text-fg'}`}
            data-device-only-chip
          >
            <ShieldCheck className="size-3.5 shrink-0" weight={f.deviceOnly ? 'fill' : 'regular'} aria-hidden="true" />
            This device only
          </button>
          <span className="flex-1" />
          {streaming ? (
            <button
              type="button"
              aria-label="Stop"
              title="Stop"
              onClick={() => {
                // The answer area takes focus first, so it never drops to <body>.
                f.answerAreaRef.current?.focus()
                f.stopRef.current?.abort()
              }}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-line-strong bg-surface text-fg hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent pointer-coarse:size-10"
            >
              <Stop className="size-4" weight="fill" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Ask"
              title="Ask (Enter)"
              disabled={!canSend}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm bg-accent text-on-accent transition-colors duration-150 hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-subtle disabled:text-muted pointer-coarse:size-10"
            >
              <ArrowUp className="size-4" weight="bold" aria-hidden="true" />
            </button>
          )}
        </div>
      </form>
    </div>
  )
}
