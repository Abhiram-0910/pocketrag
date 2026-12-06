import type { AskFlow } from './useAskFlow'
import { Button } from './ui/Button'

// ConversationList's "New conversation" focuses the question input through this id.
export const QUESTION_INPUT_ID = 'question-input'

/** The question box and its send button. */
export function Composer({ f }: { f: AskFlow }) {
  return (
    <form onSubmit={f.handleSubmit} className="flex flex-col gap-2 sm:flex-row">
      <input
        ref={f.queryInputRef}
        id={QUESTION_INPUT_ID}
        type="text"
        value={f.query}
        onChange={(e) => f.setQuery(e.target.value)}
        disabled={!f.canQuery || f.busy}
        placeholder={f.placeholder}
        aria-label="Question"
        className="min-h-11 flex-1 rounded border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-950 dark:disabled:text-slate-600"
      />
      <Button type="submit" loading={f.busy} disabled={!f.canQuery || f.busy || !f.query.trim()}>
        {f.busy ? 'Searching…' : 'Search'}
      </Button>
    </form>
  )
}
