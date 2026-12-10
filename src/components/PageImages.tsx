import { useEffect, useRef, useState } from 'react'
import { rememberSessionFile } from '../lib/sessionFiles'
import { keepPdf } from '../lib/ingest'
import { useDocumentStore } from '../store/documentStore'
import { figureCaption, type FiguresState } from './useAnswerFigures'

// v1.9: an off-screen canvas keeps 1/32 of its pixels — same aspect, so the layout holds.
const RELEASED_SCALE = 32

/**
 * Draws an ImageBitmap (CSP img-src 'self' rules out blob:/data: images, so pages are
 * canvases). `released`: the turn is off-screen — the backing store shrinks to a sliver of the
 * same aspect (canvas width/height attributes, not a style), and redraws when it's back.
 */
export function BitmapCanvas({ bitmap, label, className = '', released = false }: { bitmap: ImageBitmap; label: string; className?: string; released?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    if (released) {
      if (canvas.width > 0) {
        const w = canvas.width
        canvas.width = Math.max(1, Math.round(w / RELEASED_SCALE))
        canvas.height = Math.max(1, Math.round((canvas.height * canvas.width) / w))
      }
      return
    }
    // A closed bitmap (evicted from the cache) has no pixels; the caller fetches it again.
    if (bitmap.width === 0) return
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
  }, [bitmap, released])
  // Unmounted: give the pixels back now rather than at garbage collection.
  useEffect(() => {
    const canvas = ref.current
    return () => {
      if (canvas) {
        canvas.width = 0
        canvas.height = 0
      }
    }
  }, [])
  return <canvas ref={ref} role="img" aria-label={label} className={`block h-auto max-w-full ${className}`} />
}

/**
 * Without a kept copy (v1.5, fileStore.ts — off, too large, or no space) a page can't be
 * drawn after a reload until the user picks the file again. It goes into this tab's memory
 * and, when keeping PDFs is on, is kept on this device like a fresh upload.
 */
export function ChooseFileAgain({ documentId, fileName, note }: { documentId: string; fileName: string; note: boolean }) {
  const [wrong, setWrong] = useState<string | null>(null)
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <label className="inline-flex min-h-8 cursor-pointer items-center rounded-sm text-accent underline underline-offset-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
        Choose {fileName} again
        <input
          type="file"
          accept={note ? 'image/*,application/pdf' : 'application/pdf'}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (!file) return
            if (file.name !== fileName) return setWrong(`That's ${file.name}, not ${fileName}.`)
            setWrong(null)
            rememberSessionFile(documentId, file)
            if (!note) void keepPdf(documentId, file)
          }}
        />
      </label>
      {wrong && (
        <span role="status" className="text-xs text-warn">
          {wrong}
        </span>
      )}
    </span>
  )
}

/** The answer card's figures and, after a reload, the way to bring the file back. */
export function AnswerFigures({ state, titleFor }: { state: (FiguresState & { released?: boolean }) | null; titleFor: (id: string) => string }) {
  if (!state || (state.figures.length === 0 && state.missing.length === 0)) return null
  const documents = useDocumentStore.getState().documents
  return (
    <div role="group" aria-label="Figures from your documents" data-answer-figures className="space-y-2">
      {state.figures.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {state.figures.map((f, i) => {
            const caption = figureCaption(f, titleFor(f.documentId))
            return (
              <figure key={i} data-figure-kind={f.kind} className="rounded border border-line bg-surface p-2">
                <BitmapCanvas bitmap={f.bitmap} released={state.released} label={`${caption}, as it appears in your file`} className="mx-auto max-h-96 w-auto" />
                <figcaption className="mt-1 text-xs text-muted">{caption}</figcaption>
              </figure>
            )
          })}
        </div>
      )}
      {state.figures.length > 0 && (
        <p className="text-xs text-muted">Cut from your own file in this browser; nothing was sent.</p>
      )}
      {state.missing.map((id) => (
        <p key={id} className="text-xs text-muted" data-figures-missing>
          This answer cites a page that may have a figure, but {titleFor(id)} isn't open in this tab and its PDF isn&apos;t
          kept on this device.{' '}
          <ChooseFileAgain documentId={id} fileName={titleFor(id)} note={documents.find((d) => d.id === id)?.source === 'note'} />
        </p>
      ))}
    </div>
  )
}
