import { useEffect, useState } from 'react'
import { getUnitsForDocument } from '../lib/db'
import { statusText } from '../lib/labels'
import { trySuggestions } from '../lib/tryAsking'
import { useDocumentStore } from '../store/documentStore'
import { DropZone } from './DropZone'
import { FirstRunNotice } from './Sidebar'
import type { AskFlow } from './useAskFlow'
import { InfoTip } from './ui/InfoTip'

/** "Try asking": up to four questions from the documents' own units (lib/tryAsking.ts), for the
 * documents questions search now. Read from this browser's storage; no model, no network. */
function TryAsking({ f }: { f: AskFlow }) {
  const ids = f.scopedReady.map((d) => d.id).join(' ')
  const [found, setFound] = useState<{ ids: string; texts: string[] } | null>(null)
  useEffect(() => {
    let live = true
    Promise.all(ids.split(' ').filter(Boolean).map((id) => getUnitsForDocument(id)))
      .then((units) => live && setFound({ ids, texts: trySuggestions(units) }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [ids])
  const texts = found?.ids === ids ? found.texts : []
  return (
    <div className="pt-[8vh]">
      <h2 className="text-lg font-semibold text-fg">Ask about {f.scopedReady.length === 1 ? f.scopedReady[0].fileName : 'your documents'}</h2>
      {texts.length > 0 && (
        <>
          <p id="try-asking" className="mt-1 text-sm text-muted">
            Try asking
          </p>
          <ul aria-labelledby="try-asking" className="mt-3 grid gap-2 sm:grid-cols-2" data-try-asking>
            {texts.map((text) => (
              <li key={text} className="flex">
                <button
                  type="button"
                  disabled={!f.canQuery || f.busy}
                  onClick={() => f.askSuggestion(text)}
                  className="w-full cursor-pointer rounded-md border border-line-strong bg-surface px-3 py-2.5 text-left text-sm break-words text-fg transition-colors duration-150 hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {text}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

/** A chat with no questions: add a document, wait for it, or ask about the ones there. */
export function EmptyThread({ f }: { f: AskFlow }) {
  const restored = useDocumentStore((s) => s.restored)
  const documents = useDocumentStore((s) => s.documents)
  if (!restored) return null
  if (f.scopedReady.length > 0) return <TryAsking f={f} />
  const reading = documents.find((d) => d.status !== 'ready' && d.status !== 'error')
  if (reading)
    return (
      <div className="pt-[8vh] text-center" data-empty-reading>
        <h2 className="text-lg font-semibold break-words text-fg">Reading {reading.fileName}</h2>
        <p className="mt-1 text-sm tabular-nums text-muted">{statusText(reading)}</p>
        {reading.embedProgress && (
          <progress max={reading.embedProgress.total} value={reading.embedProgress.done} aria-label={`Indexing ${reading.fileName}`} className="mt-3 h-1 w-full max-w-sm" />
        )}
      </div>
    )
  return (
    <div className="mx-auto max-w-lg pt-[8vh] text-center" data-empty-documents>
      <h2 className="text-lg font-semibold text-fg">Add a PDF to start</h2>
      <p className="mt-1 text-sm text-muted">Ask about it and see the page each answer comes from.</p>
      <div className="mt-5">
        <DropZone large />
      </div>
      <div className="mt-2 flex items-center justify-center gap-1 text-xs text-muted">
        PDF files. For photos or scans of notes, use Add documents.
        <InfoTip label="Your files stay on this device" align="end">
          Your files stay on this device: PDFs are read and searched in this browser and never uploaded. A question sends only the few matching passages. Photos and
          scans are the exception: they are sent to be read with OCR, and you agree to each one first.
        </InfoTip>
      </div>
      <div className="mt-1 flex justify-center">
        <FirstRunNotice />
      </div>
    </div>
  )
}
