// v1.5: lazy re-extraction. A stored document whose text predates the maths rebuild
// (mathText.ts EXTRACTION_VERSION) is re-read from its PDF the first time the PDF is
// available — a kept copy (fileStore.ts) or the file chosen again — with a one-time
// 'reextracting' row state (ingest.ts). Without the PDF it keeps its current text.
import type { DocumentRecord } from './db'
import { ingestPdf } from './ingest'
import { EXTRACTION_VERSION } from './mathText'
import { getSessionFile, subscribeSessionFiles } from './sessionFiles'
import { useDocumentStore } from '../store/documentStore'

export function needsReextract(doc: DocumentRecord): boolean {
  return (doc.source ?? 'document') === 'document' && (doc.extraction ?? 1) < EXTRACTION_VERSION
}

const stale = new Map<string, DocumentRecord>()
let queue: Promise<void> = Promise.resolve()
let unsubscribe: (() => void) | null = null

function check(): void {
  for (const [id, doc] of stale) {
    const row = useDocumentStore.getState().documents.find((d) => d.id === id)
    if (!row) {
      stale.delete(id) // deleted
      continue
    }
    if (row.status !== 'ready') continue
    const file = getSessionFile(id) // also starts loading a kept copy
    if (!file) continue
    stale.delete(id)
    queue = queue.then(() => ingestPdf(file, id, doc))
  }
}

/** Watches for the PDFs of stale documents; call once after restore (and its re-index). */
export function startReextraction(docs: DocumentRecord[]): void {
  for (const doc of docs.filter(needsReextract)) stale.set(doc.id, doc)
  unsubscribe ??= subscribeSessionFiles(check)
  // Row statuses change too (a re-index finishing): re-check then.
  useDocumentStore.subscribe(check)
  check()
}
