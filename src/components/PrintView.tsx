import { useEffect, useRef } from 'react'
import type { ExportData, ExportFigure } from '../lib/exportConversation'
import type { TurnRecord } from '../lib/historyDb'
import { splitAnswer } from '../lib/provenance'
import { BitmapCanvas } from './PageImages'
import { AnswerParagraphs } from './TurnAnswer'

const NO_CITES = { labels: new Set<number>() }

function Figure({ figure }: { figure: ExportFigure }) {
  if (!figure.bitmap)
    return (
      <p className="rounded border border-line-strong px-3 py-2 text-xs" data-print-missing>
        {figure.caption}: not included, because {figure.why}.
      </p>
    )
  return (
    <figure className="break-inside-avoid" data-print-figure>
      {/* Never taller than a page with its caption, so the two stay together. */}
      <BitmapCanvas bitmap={figure.bitmap} label={figure.caption} className="max-h-[210mm] border border-line" />
      <figcaption className="mt-1 text-xs text-muted">{figure.caption}</figcaption>
    </figure>
  )
}

function Answer({ turn, text }: { turn: TurnRecord; text: string }) {
  const paragraphs = splitAnswer(text, turn.status === 'answered')
  return <AnswerParagraphs paragraphs={paragraphs} infos={paragraphs.map((_, i) => turn.provenance?.[i] ?? null)} cite={NO_CITES} />
}

/**
 * The conversation on paper (v2.0): only printed, never on screen. Everything it needs is
 * already gathered and drawn (lib/exportConversation.ts); once it has painted it opens the
 * browser's print dialog, and `onDone` takes it away again. The browser sets the type, so
 * maths (MathML) and every script print as they read on screen.
 */
export function PrintView({ data, onDone }: { data: ExportData; onDone: () => void }) {
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })
  useEffect(() => {
    const title = document.title
    let cancelled = false
    const finish = () => done.current()
    // The dialog offers the document's title as the file name.
    document.title = data.title
    void document.fonts.ready.then(() =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (cancelled) return
          window.addEventListener('afterprint', finish, { once: true })
          window.print()
        }),
      ),
    )
    return () => {
      cancelled = true
      window.removeEventListener('afterprint', finish)
      document.title = title
    }
  }, [data])

  return (
    <div className="hidden bg-white text-fg print:block" data-print-view>
      <header className="mb-6 border-b border-line-strong pb-3">
        <h1 className="text-xl font-semibold">{data.title}</h1>
        <p className="mt-1 text-xs text-muted">Exported {data.date.toLocaleString()} from PocketRAG</p>
        {data.documents.length > 0 && <p className="text-xs text-muted">Documents: {data.documents.join(', ')}</p>}
      </header>
      {data.turns.map((t, i) => (
        <section key={t.turn.id} className="mb-8 space-y-3" data-print-turn>
          <div className="break-inside-avoid break-after-avoid space-y-1">
            <h2 className="text-base font-semibold break-words whitespace-pre-wrap">
              {i + 1}. {t.turn.question}
            </h2>
            <p className="text-xs text-muted">{t.status}</p>
          </div>
          {t.figures.map((f, k) => (
            <Figure key={k} figure={f} />
          ))}
          {t.answer && <Answer turn={t.turn} text={t.answer} />}
          {(t.answer || t.sources.length > 0) && (
            <div className="break-inside-avoid">
              <h3 className="break-after-avoid text-xs font-semibold text-muted">Sources</h3>
              {t.sources.length > 0 ? (
                <ul className="text-xs">
                  {t.sources.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs">None of your pages backs this answer.</p>
              )}
            </div>
          )}
        </section>
      ))}
      <section className="border-t border-line-strong pt-3">
        <h2 className="break-after-avoid text-sm font-semibold">What was sent to the AI</h2>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs">
          {data.turns.map((t) => (
            <li key={t.turn.id} className="break-inside-avoid">
              {t.sent.length > 0 ? t.sent.join('; then ') : 'Nothing was sent.'}
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
