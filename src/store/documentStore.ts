import { create } from 'zustand'
import type { BackendState } from '../workers/embedding.types'

// Per-document lifecycle. `queued` covers a bulk-upload file waiting its turn in
// the sequential embed queue (the embedding worker processes one document at a time).
export type DocStatus =
  | 'queued'
  | 'extracting-text'
  // Milestone 9 Phase A: Notes-tab-only phases, distinct from 'extracting-text' (which
  // stays exclusive to the Documents tab's local pdf.js extraction). 'ocr-uploading' is
  // the client-side FileReader->base64 encode step; 'ocr-processing' is the /ocr fetch
  // in flight, i.e. Gemini actually transcribing — the genuinely slow one.
  | 'ocr-uploading'
  | 'ocr-processing'
  | 'loading-model'
  | 'embedding'
  // v1.1: a stored document whose vectors came from an older model, being re-embedded from
  // its saved text (reindex.ts). Not searchable until it's back to 'ready'.
  | 'reindexing'
  // v1.5: a stored document whose text predates the maths rebuild (mathText.ts), being
  // re-read from its PDF (kept or chosen again). Not searchable until it's 'ready' again.
  | 'reextracting'
  | 'ready'
  | 'error'

export interface DocEntry {
  id: string
  fileName: string
  status: DocStatus
  error: string | null
  embedProgress: { done: number; total: number } | null
  chunkCount: number | null
  // Milestone 9: which tab/pipeline this document came from — see db.ts's
  // DocumentRecord.source for the persisted counterpart.
  source: 'document' | 'note'
  // Set when the search model failed to download: re-runs the embedding step for this
  // document (the text is already extracted, so OCR is never re-sent).
  retry?: (() => void) | null
  // v1.5: whether the original PDF is kept on this device (fileStore.ts). Documents tab only.
  // v1.5: pages that read poorly (little text, lost glyphs) and weren't OCR'd yet.
  lowConfidencePages?: number[]
  pdf?: { kept: true; bytes: number } | { kept: false; reason: 'off' | 'too-large' | 'quota' | 'error' | 'removed' }
  // v1.7: the structure pass that made its units (missing: read before v1.7 → "Re-read").
  structure?: number
  // v1.7: printed page labels by PDF page index.
  pageLabels?: (string | null)[]
}

interface DocumentState {
  documents: DocEntry[]
  // v2.0: the stored documents have been read (or couldn't be), so an empty list is empty.
  restored: boolean
  // v1.9: the documents questions search (the composer's scope chip). Empty = all documents.
  scopeIds: string[]
  // Global/session state — the model loads once, and the backend is a property of
  // the environment, not of any single document.
  backend: BackendState | null
  backendDetail: string | null
  modelProgress: number | null
  // Bytes of the model's files so far / in total (v1.3), when the download reports them.
  modelBytes: { loaded: number; total: number } | null
  addDocument: (id: string, fileName: string, source: DocEntry['source']) => void
  updateDocument: (id: string, patch: Partial<Omit<DocEntry, 'id'>>) => void
  removeDocument: (id: string) => void
  restoreDocuments: (entries: DocEntry[]) => void
  setScopeIds: (ids: string[]) => void
  setBackend: (backend: BackendState, detail: string) => void
  setModelProgress: (percent: number, loaded?: number, total?: number) => void
}

export const useDocumentStore = create<DocumentState>((set) => ({
  documents: [],
  restored: false,
  scopeIds: [],
  backend: null,
  backendDetail: null,
  modelProgress: null,
  modelBytes: null,
  addDocument: (id, fileName, source) =>
    set((s) => ({
      documents: [
        ...s.documents,
        { id, fileName, status: 'queued', error: null, embedProgress: null, chunkCount: null, source },
      ],
    })),
  updateDocument: (id, patch) =>
    set((s) => ({ documents: s.documents.map((doc) => (doc.id === id ? { ...doc, ...patch } : doc)) })),
  removeDocument: (id) =>
    set((s) => ({
      documents: s.documents.filter((doc) => doc.id !== id),
      scopeIds: s.scopeIds.filter((scoped) => scoped !== id),
    })),
  // Merge by id (append only ids not already present) rather than replace, so a restore on
  // mount can't clobber a document a user dropped in the same instant, and it's idempotent
  // under StrictMode's double-invoke. Restored/dropped ids are disjoint UUID spaces anyway.
  restoreDocuments: (entries) =>
    set((s) => {
      const have = new Set(s.documents.map((doc) => doc.id))
      return { documents: [...s.documents, ...entries.filter((entry) => !have.has(entry.id))] }
    }),
  setScopeIds: (scopeIds) => set({ scopeIds }),
  setBackend: (backend, backendDetail) => set({ backend, backendDetail }),
  setModelProgress: (percent, loaded, total) =>
    set({ modelProgress: percent, modelBytes: loaded !== undefined && total ? { loaded, total } : null }),
}))
