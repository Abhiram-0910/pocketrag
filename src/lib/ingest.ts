// A PDF's way into the library: extract (mathText.ts rebuild), chunk + embed in the worker,
// save. Used for a new upload (DropZone) and, since v1.5, to re-read a stored document whose
// text predates the rebuild once its PDF is available again (kept on this device, or chosen
// again). Resolves (never rejects) at 'ready' or 'error', so a queue can await it.
import { classifyEmbeddingError } from './errorTaxonomy'
import { embedDocument } from './embeddingClient'
import { replaceDocument, saveDocument, type ChunkRecord, type DocumentRecord, type UnitRecord } from './db'
import { getKeepPdf } from './keepPdfSetting'
import { storeFile } from './fileStore'
import { EXTRACTION_VERSION, layoutRange } from './mathText'
import { extractPdfText } from './pdf'
import { STRUCTURE_VERSION, analyzeDocument, unitsOfRange, type DocStructure } from './pageStructure'
import { EMBEDDING_MODEL_KEY } from './searchModels'
import { recheckStoredFile } from './sessionFiles'
import { useDocumentStore, type DocEntry } from '../store/documentStore'

/** Keeps the PDF on this device when the setting is on; reports the result on the row. */
export async function keepPdf(id: string, file: File): Promise<DocEntry['pdf']> {
  const { updateDocument } = useDocumentStore.getState()
  if (!getKeepPdf()) {
    updateDocument(id, { pdf: { kept: false, reason: 'off' } })
    return { kept: false, reason: 'off' }
  }
  const result = await storeFile(id, file)
  const pdf: DocEntry['pdf'] = result === 'stored' ? { kept: true, bytes: file.size } : { kept: false, reason: result }
  if (result === 'stored') recheckStoredFile(id)
  updateDocument(id, { pdf })
  return pdf
}

/**
 * Ingests `file` as document `id`. `previous` set = a re-extraction: the row shows
 * 'reextracting', the record keeps its name and date, and the chunks are replaced in one
 * transaction under new ids (`id:r<time>:<n>`), so saved chat turns that cite the old
 * chunks don't show different text (they lose their passages, as after a delete).
 */
export function ingestPdf(file: File, id: string, previous?: DocumentRecord): Promise<void> {
  const { updateDocument, selectDocument, setModelProgress, setBackend } = useDocumentStore.getState()
  const working: DocEntry['status'] = previous ? 'reextracting' : 'extracting-text'
  const fail = (err: unknown, fallback: string) =>
    updateDocument(id, { status: 'error', error: err instanceof Error ? err.message : fallback, embedProgress: null })
  const alive = () => useDocumentStore.getState().documents.some((d) => d.id === id)
  return new Promise<void>((resolve) => {
    updateDocument(id, { status: working })
    extractPdfText(file)
      .then(({ pages, labels }) => {
        if (!previous) updateDocument(id, { status: 'loading-model' })
        // Pages the user had read with OCR keep that text (no item layout: no highlight).
        const ocr = previous?.ocrPages ?? {}
        for (const p of pages) {
          const text = ocr[p.page]
          if (text !== undefined) {
            const layout = { text, item: [], offset: [] }
            Object.assign(p, { text, layout, lowConfidence: false, geometry: { ...p.geometry, layout } })
          }
        }
        // v1.7: units (pageStructure.ts). A failure here only costs the units: the document is
        // still read and searchable on its chunks, as before v1.7.
        let structure: DocStructure | null = null
        try {
          structure = analyzeDocument(
            pages.map((p) => p.geometry),
            labels,
          )
        } catch {
          structure = null
        }
        // The geometry has done its job; don't hold it while the model embeds.
        for (const p of pages) Object.assign(p, { geometry: undefined })
        const embed = () =>
          embedDocument(
            pages.map(({ page, text, hasImage }) => ({ page, text, hasImage })),
            {
              onModelProgress: (msg) => setModelProgress(msg.percent, msg.loaded, msg.total),
              onBackend: (msg) => setBackend(msg.backend, msg.detail),
              onModelReady: () => {},
              onChunked: () => {},
              onEmbedProgress: (msg) =>
                updateDocument(id, { status: previous ? 'reextracting' : 'embedding', embedProgress: { done: msg.done, total: msg.total } }),
              onResult: (msg) => {
                // Deleted while it was being read: don't write it back.
                if (!alive()) return resolve()
                // New ids on every re-read, so a saved turn never shows a different passage.
                const prefix = previous ? `${id}:r${Date.now().toString(36)}` : id
                const unitId = (n: number) => `${prefix}:u${n}`
                const units: UnitRecord[] = (structure?.units ?? []).map((u, n) => ({
                  id: unitId(n),
                  documentId: id,
                  title: u.title,
                  kind: u.kind,
                  ...(u.number ? { number: u.number } : {}),
                  ...(u.section ? { section: u.section } : {}),
                  startPage: u.startPage,
                  endPage: u.endPage,
                  pageLabels: u.pageLabels,
                  regions: u.regions,
                  parts: u.parts,
                  captions: u.captions,
                  figures: u.figures,
                  headings: u.headings,
                  ...(u.linked !== undefined ? { linkedUnitId: unitId(u.linked) } : {}),
                }))
                const chunks: ChunkRecord[] = msg.chunks.map((chunk) => ({
                  id: `${prefix}:${chunk.index}`,
                  documentId: id,
                  index: chunk.index,
                  text: chunk.text,
                  tokenCount: chunk.tokenCount,
                  page: chunk.page,
                  embedding: chunk.embedding,
                  hasImage: chunk.hasImage,
                  itemRange: (pages[chunk.page - 1] && layoutRange(pages[chunk.page - 1].layout, chunk.start, chunk.end)) ?? undefined,
                  ...unitFor(structure, chunk.page, chunk.start, chunk.end, unitId),
                }))
                const record: DocumentRecord = {
                  id,
                  fileName: previous?.fileName ?? file.name,
                  uploadedAt: previous?.uploadedAt ?? Date.now(),
                  chunkCount: chunks.length,
                  source: 'document',
                  embeddingModel: EMBEDDING_MODEL_KEY,
                  extraction: EXTRACTION_VERSION,
                  lowConfidencePages: pages.filter((p) => p.lowConfidence).map((p) => p.page),
                  ...(previous?.ocrPages ? { ocrPages: previous.ocrPages } : {}),
                  ...(structure ? { structure: STRUCTURE_VERSION, pageLabels: structure.pageLabels } : {}),
                }
                ;(previous ? replaceDocument(record, chunks, units) : saveDocument(record, chunks, units))
                  .then(async () => {
                    updateDocument(id, {
                      status: 'ready',
                      chunkCount: chunks.length,
                      embedProgress: null,
                      lowConfidencePages: record.lowConfidencePages,
                      structure: record.structure,
                      pageLabels: record.pageLabels,
                    })
                    // Auto-select the first ready upload so a single upload is queryable at once.
                    if (!previous && useDocumentStore.getState().selectedId == null) selectDocument(id)
                    if (!previous) await keepPdf(id, file)
                  })
                  .catch((err: unknown) => fail(err, 'Failed to save document.'))
                  .finally(resolve)
              },
              onError: (msg) => {
                const { type, message } = classifyEmbeddingError(msg)
                const retry =
                  type === 'model-download'
                    ? () => {
                        updateDocument(id, { status: previous ? 'reextracting' : 'loading-model', error: null, retry: null })
                        embed()
                      }
                    : null
                updateDocument(id, { status: 'error', error: message, retry, embedProgress: null })
                resolve()
              },
            },
          )
        embed()
      })
      .catch((err: unknown) => {
        fail(err, 'Failed to process PDF.')
        resolve()
      })
  })
}

/** A chunk's unit (the one owning most of its characters on its page), and every unit it overlaps. */
function unitFor(structure: DocStructure | null, page: number, start: number, end: number, unitId: (n: number) => string): { unitId?: string; unitIds?: string[] } {
  const all = unitsOfRange(structure?.charUnit[page - 1], start, end)
  if (all.length === 0) return {}
  return all.length === 1 ? { unitId: unitId(all[0]) } : { unitId: unitId(all[0]), unitIds: all.map(unitId) }
}
