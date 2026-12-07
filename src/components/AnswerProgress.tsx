import type { ReactNode } from 'react'

export type AnswerStage = 'searching' | 'asking' | 'writing'

interface AnswerProgressProps {
  stage: AnswerStage
  provider: string
  // False for providers the Worker can't stream yet (Grok, OpenRouter) and web search.
  streams: boolean
  // Shown only while it's not available to stream.
  nonStreamingNote: boolean
  text: string
  // v1.8: how the arriving text is shown (provenance labels, Markdown); plain text without it.
  renderText?: (text: string) => ReactNode
  imageIncluded: boolean
}

const STEPS: { stage: AnswerStage; label: (provider: string) => string }[] = [
  { stage: 'searching', label: () => 'Searching your documents' },
  { stage: 'asking', label: (provider) => `Asking ${provider}` },
  { stage: 'writing', label: () => 'Writing' },
]

/**
 * v1.3 loading experience for this session's live question: the stage ("Searching your
 * documents → Asking Gemini → Writing", the current step marked aria-current), a skeleton
 * until text arrives, then the streamed text. Nothing here is a live region — the thread
 * announces only the start and the end. Stop is in the composer (v1.9). Pulses honour
 * reduced motion (motion-safe only).
 */
export function AnswerProgress({ stage, provider, streams, nonStreamingNote, text, renderText, imageIncluded }: AnswerProgressProps) {
  const current = STEPS.findIndex((s) => s.stage === stage)
  const steps = streams ? STEPS : STEPS.slice(0, 2)
  return (
    <div className="space-y-3" data-answer-progress={stage}>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label="Progress">
        {steps.map((step, i) => (
          <li key={step.stage} aria-current={i === current ? 'step' : undefined} className={i === current ? 'font-medium text-fg' : 'text-muted'}>
            {i > 0 && (
              <span aria-hidden="true" className="mr-2 text-muted">
                →
              </span>
            )}
            {step.label(provider)}
          </li>
        ))}
      </ol>
      {nonStreamingNote && stage !== 'searching' && (
        <p className="text-xs text-muted">Streaming isn&apos;t available for this provider yet; your answer will appear when it is complete.</p>
      )}
      {imageIncluded && stage === 'asking' && <p className="text-xs text-muted">A page image was included, which can take a bit longer.</p>}
      {stage !== 'searching' &&
        (text ? (
          <div className="break-words" data-streamed-answer>
            {renderText ? renderText(text) : <p className="whitespace-pre-wrap">{text}</p>}
          </div>
        ) : (
          // Skeleton: three bars, static under reduced motion.
          <div aria-hidden="true" className="max-w-[72ch] space-y-2.5">
            <div className="h-3 w-11/12 rounded-sm bg-subtle motion-safe:animate-pulse" />
            <div className="h-3 w-4/5 rounded-sm bg-subtle motion-safe:animate-pulse" />
            <div className="h-3 w-2/3 rounded-sm bg-subtle motion-safe:animate-pulse" />
          </div>
        ))}
    </div>
  )
}
