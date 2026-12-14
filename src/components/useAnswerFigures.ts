import { useSyncExternalStore } from 'react'
import { useCached } from './useCached'
import type { ChunkRecord, UnitRecord } from '../lib/db'
import { isDiagramLikely } from '../lib/diagramHeuristic'
import { citedPages } from '../lib/figures'
import type { TurnRecord } from '../lib/historyDb'
import { figuresForPage, figuresForUnit, type FigureImage, type FigureKind } from '../lib/pageView'
import { unitPageName } from '../lib/pageStructure'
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
 * them in reading order, each with its caption (pageStructure.ts). Otherwise
 * (v1.4 point 2), for each page the answer cites, in order, what figures.ts picks there. Cut
 * from the user's own PDF in this browser: no network, no model. v1.9: drawn once per turn
 * into the LRU bitmap cache (lib/bitmapCache.ts); `active` false (off-screen) releases them.
 */
export function useAnswerFigures(
  turn: Pick<TurnRecord, 'id' | 'docLabels'> | null,
  text: string | null,
  chunks: readonly { chunk: ChunkRecord }[] | null,
  topUnit: UnitRecord | null = null,
  active = true,
): (FiguresState & { released: boolean }) | null {
  const version = useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const turnId = turn?.id ?? null
  const docLabels = turn?.docLabels
  const key = `${turnId}:${version}:${topUnit?.id ?? ''}`
  // The unit's figures need no answer text ("This device only" turns show them too).
  const ready = turnId !== null && chunks !== null && docLabels !== undefined && (text !== null || (topUnit?.figures.length ?? 0) > 0)
  const { value, released } = useCached<FiguresState>(
    ready && active ? `figures:${key}:${text?.length ?? 0}:${chunks.length}` : null,
    async () => ({ key, ...(await drawFigures(text, chunks ?? [], docLabels ?? [], topUnit)) }),
    (v) => v.figures.map((f) => f.bitmap),
  )
  return value && value.key === key ? { ...value, released } : null
}

/** What useAnswerFigures shows, drawn now (the export draws its own). */
export async function drawFigures(
  text: string | null,
  chunks: readonly { chunk: ChunkRecord }[],
  docLabels: TurnRecord['docLabels'],
  topUnit: UnitRecord | null,
): Promise<Omit<FiguresState, 'key'>> {
  const made: FigureImage[] = []
  const missing = new Set<string>()
  const unitFigures = topUnit?.figures ?? []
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
    return { figures: made, missing: [...missing] }
  }
  for (const { documentId, page } of citedPages(text ?? '', docLabels)) {
    if (made.length >= MAX_FIGURES) break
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
  return { figures: made, missing: [...missing] }
}

export const figureCaption = (f: FigureImage, fileName: string) =>
  f.caption ? `${f.caption} · ${f.pageText ?? `page ${f.page}`} · ${fileName}` : `${CAPTIONS[f.kind](f.page)}${f.pageText && f.pageText !== `page ${f.page}` ? ` (${f.pageText})` : ''} · ${fileName}`

const CAPTIONS: Record<FigureKind, (page: number) => string> = {
  figure: (page) => `Figure from page ${page}`,
  'not-isolated': (page) => `Page ${page} (figure not isolated)`,
  scan: (page) => `Scanned page ${page}`,
  note: () => 'Your note',
}

