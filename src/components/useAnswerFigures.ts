import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ChunkRecord, UnitRecord } from '../lib/db'
import { isDiagramLikely } from '../lib/diagramHeuristic'
import { citedPages } from '../lib/figures'
import type { TurnRecord } from '../lib/historyDb'
import { figuresForPage, figuresForUnit, type FigureImage, type FigureKind } from '../lib/pageView'
import { MAX_UNIT_FIGURES, unitPageName } from '../lib/pageStructure'
import { getSessionFile, sessionFilesVersion, subscribeSessionFiles } from '../lib/sessionFiles'
import { useDocumentStore } from '../store/documentStore'

// v1.4 point 2: at most this many figures per answer.
export const MAX_FIGURES = 2

export interface FiguresState {
  key: string
  figures: FigureImage[]
  // Documents with a diagram-likely cited page whose file isn't in this tab.
  missing: string[]
}

/**
 * The figures for an answered turn. v1.7: when the top match is a unit with figures, all of
 * them in reading order (at most 6), each with its caption (pageStructure.ts). Otherwise
 * (v1.4 point 2), for each page the answer cites, in order, what figures.ts picks there. Cut
 * from the user's own PDF in this browser: no network, no model. Bitmaps are closed when
 * the answer changes or the panel unmounts.
 */
export function useAnswerFigures(
  turn: Pick<TurnRecord, 'id' | 'docLabels'> | null,
  text: string | null,
  chunks: readonly { chunk: ChunkRecord }[] | null,
  topUnit: UnitRecord | null = null,
): FiguresState | null {
  const version = useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const [state, setState] = useState<FiguresState | null>(null)
  const turnId = turn?.id ?? null
  const docLabels = turn?.docLabels
  const key = `${turnId}:${version}:${topUnit?.id ?? ''}`

  useEffect(() => {
    // The unit's figures need no answer text ("This device only" turns show them too).
    if (turnId === null || !chunks || !docLabels || (text === null && !topUnit?.figures.length)) return
    let cancelled = false
    const made: FigureImage[] = []
    void (async () => {
      const missing = new Set<string>()
      const unitFigures = topUnit?.figures.slice(0, MAX_UNIT_FIGURES) ?? []
      if (topUnit && unitFigures.length > 0) {
        const file = getSessionFile(topUnit.documentId)
        if (!file) missing.add(topUnit.documentId)
        else {
          try {
            made.push(...(await figuresForUnit(file, topUnit.documentId, unitFigures, (page) => unitPageName(topUnit, page))))
          } catch {
            // An unreadable page: no figures for it.
          }
        }
        if (cancelled) made.forEach((f) => f.bitmap.close())
        else setState({ key: `${turnId}:${version}:${topUnit.id}`, figures: made, missing: [...missing] })
        return
      }
      for (const { documentId, page } of citedPages(text ?? '', docLabels)) {
        if (made.length >= MAX_FIGURES || cancelled) break
        const onPage = chunks.map((c) => c.chunk).filter((c) => c.documentId === documentId && c.page === page)
        const doc = useDocumentStore.getState().documents.find((d) => d.id === documentId)
        if (onPage.length === 0 || !doc) continue
        const diagramLikely = onPage.some(isDiagramLikely)
        const file = getSessionFile(documentId)
        if (!file) {
          if (diagramLikely) missing.add(documentId)
          continue
        }
        try {
          made.push(
            ...(await figuresForPage(file, documentId, page, {
              note: doc.source === 'note',
              passages: onPage.map((c) => ({ text: c.text, itemRange: c.itemRange })),
              diagramLikely,
              max: MAX_FIGURES - made.length,
            })),
          )
        } catch {
          // An unreadable page (or an image format the browser can't decode): nothing for it.
        }
      }
      if (cancelled) made.forEach((f) => f.bitmap.close())
      else setState({ key: `${turnId}:${version}:`, figures: made, missing: [...missing] })
    })()
    return () => {
      cancelled = true
    }
  }, [turnId, text, chunks, docLabels, version, topUnit])

  // Close a set of bitmaps once it's replaced or the panel goes away.
  useEffect(() => () => state?.figures.forEach((f) => f.bitmap.close()), [state])

  return state?.key === key ? state : null
}

export const figureCaption = (f: FigureImage, fileName: string) =>
  f.caption ? `${f.caption} · ${f.pageText ?? `page ${f.page}`} · ${fileName}` : `${CAPTIONS[f.kind](f.page)}${f.pageText && f.pageText !== `page ${f.page}` ? ` (${f.pageText})` : ''} · ${fileName}`

const CAPTIONS: Record<FigureKind, (page: number) => string> = {
  figure: (page) => `Figure from page ${page}`,
  'not-isolated': (page) => `Page ${page} (figure not isolated)`,
  scan: (page) => `Scanned page ${page}`,
  note: () => 'Your note',
}

