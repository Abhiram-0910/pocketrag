import { useEffect, useState, useSyncExternalStore } from 'react'
import { getChunksForDocument, type ChunkRecord } from '../lib/db'
import { renderPassageRegion } from '../lib/pageView'
import { getSessionFile, sessionFilesVersion, subscribeSessionFiles } from '../lib/sessionFiles'
import { expandToPage, type SourceMatch } from '../lib/sourceMatch'
import { BitmapCanvas } from './PageImages'

/**
 * The source's own text for a worked-example match (v1.1): for 'verbatim', the solution as
 * written in the user's notes; for 'method', the example the answer was asked to follow,
 * with a warning about the arithmetic. Quoted exactly as stored, in its own language; the
 * whole page, so a solution is never cut off. Renders nothing if the document is gone.
 */
export function SourceExample({ match, fileName }: { match: SourceMatch; fileName: string }) {
  const [passage, setPassage] = useState<{ key: string; text: string; pages: number[]; onPage: ChunkRecord[] } | null>(null)
  const key = `${match.documentId}/${match.chunkId}`
  // v1.5: the page region beside the verbatim block, drawn locally when the PDF is available
  // (kept on this device, or open in this tab). Nothing is sent.
  const version = useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const file = match.kind === 'verbatim' ? getSessionFile(match.documentId) : undefined
  const [region, setRegion] = useState<{ key: string; bitmap: ImageBitmap } | null>(null)

  useEffect(() => {
    let cancelled = false
    getChunksForDocument(match.documentId)
      .then((chunks) => {
        const expanded = expandToPage(match.chunkId, chunks)
        const page = expanded?.pages[0]
        if (!cancelled && expanded) setPassage({ key: `${match.documentId}/${match.chunkId}`, ...expanded, onPage: chunks.filter((c) => c.page === page) })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [match.documentId, match.chunkId])

  const onPage = passage?.key === key ? passage.onPage : null
  const page = passage?.key === key ? passage.pages[0] : null
  useEffect(() => {
    if (!file || !onPage || page === null) return
    let cancelled = false
    let made: ImageBitmap | null = null
    renderPassageRegion(file, page, onPage.map((c) => ({ text: c.text, itemRange: c.itemRange })))
      .then((bitmap) => {
        made = bitmap
        if (cancelled) bitmap?.close()
        else if (bitmap) setRegion({ key, bitmap })
      })
      .catch(() => {})
    return () => {
      cancelled = true
      made?.close()
    }
  }, [file, onPage, page, key, version])

  if (passage?.key !== key) return null
  const where = passage.pages.length > 1 ? `pages ${passage.pages[0]}–${passage.pages.at(-1)}` : `page ${passage.pages[0]}`
  return (
    <section
      data-source-match={match.kind}
      className="rounded border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-950"
    >
      <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
        {match.kind === 'verbatim' ? `From your notes (${where})` : `Method from your notes (${where})`}
        <span className="font-normal text-slate-500 dark:text-slate-400"> · {fileName}</span>
      </p>
      <div className={region?.key === key ? 'mt-2 grid gap-3 sm:grid-cols-2' : ''}>
        <blockquote className="mt-2 whitespace-pre-wrap text-slate-800 dark:text-slate-200 sm:mt-0">{passage.text}</blockquote>
        {region?.key === key && (
          <figure data-source-region className="rounded border border-slate-200 bg-white p-1 dark:border-slate-700">
            <BitmapCanvas bitmap={region.bitmap} label={`Page ${passage.pages[0]} of ${fileName}, the region this passage comes from`} className="mx-auto" />
            <figcaption className="mt-1 text-xs text-slate-600 dark:text-slate-400">As it appears on page {passage.pages[0]} of your file.</figcaption>
          </figure>
        )}
      </div>
      {match.kind === 'method' && (
        <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
          Check the arithmetic: the model can make calculation mistakes.
        </p>
      )}
    </section>
  )
}
