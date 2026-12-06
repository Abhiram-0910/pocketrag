import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { ItemRange } from './textLayout'
import type { Box } from './figures'
import type { UnitFigure, UnitKind } from './pageStructure'

export interface DocumentRecord {
  id: string
  fileName: string
  uploadedAt: number
  chunkCount: number
  // Milestone 9: 'document' (local-only PDF pipeline) or 'note' (OCR'd via the Notes
  // tab's explicit per-file consent flow). IndexedDB is schemaless, so a record saved
  // before this field existed simply won't have it — App.tsx's restore path defaults
  // a missing value to 'document', never assume it's present.
  source: 'document' | 'note'
  // Which embedding model made this document's vectors (searchModels.ts's
  // EMBEDDING_MODEL_KEY). Missing on documents saved before v1.1 (all-MiniLM-L6-v2): those
  // are re-embedded from their stored passage text on load (reindex.ts) and aren't
  // searchable until then — vectors from two models must never be compared.
  embeddingModel?: string
  // v1.5: which text extraction made the chunks (mathText.ts EXTRACTION_VERSION). Missing =
  // before v1.5 (one-space join): re-read from the PDF when it's available (reextract.ts).
  extraction?: number
  // v1.5: 1-indexed pages with almost no text or lost glyphs (mathText.ts isLowConfidence),
  // which offer per-page OCR. Missing on older documents.
  lowConfidencePages?: number[]
  // v1.5: pages the user had read with OCR (their consent, one page image each): page →
  // text. Re-extraction keeps them in place of pdf.js's text for those pages.
  ocrPages?: Record<number, string>
  // v1.7: which structure pass made its units (pageStructure.ts STRUCTURE_VERSION). Missing =
  // read before v1.7: it keeps working on its chunks and offers "Re-read for better results".
  structure?: number
  // v1.7: printed page labels by PDF page index ("20" for PDF page 26), null where unknown.
  pageLabels?: (string | null)[]
}

// v1.7: a structured unit of a document (a "Q1." answer, a numbered problem, a section),
// across pages — what retrieval returns and the answer is composed from. pageStructure.ts.
export interface UnitRecord {
  id: string
  documentId: string
  title: string
  kind: UnitKind
  number?: string
  section?: string
  startPage: number
  endPage: number
  pageLabels: (string | null)[]
  /** Page-space boxes of the unit, per page (one per column it occupies), for the crops. */
  regions: { page: number; box: Box }[]
  /** The unit's text per page (the maths rebuild's), for search context and the model. */
  parts: { page: number; text: string }[]
  captions: string[]
  figures: UnitFigure[]
  headings: string[]
  /** A problem's linked solution (or a solution's problem), only when certain. */
  linkedUnitId?: string
}

export interface ChunkRecord {
  id: string
  documentId: string
  index: number
  text: string
  tokenCount: number
  page: number
  embedding: number[]
  // Whether this chunk's page paints a raster image (Milestone 10's structural
  // diagram-likely signal — see diagramHeuristic.ts). IndexedDB stores are
  // schemaless, so a chunk saved before this field existed simply won't have it —
  // callers must treat a missing value as `false`, never assume it's present.
  hasImage: boolean
  // v1.4: which pdf.js text items on its page this chunk covers (textLayout.ts), for the
  // click-to-verify highlight. Missing on chunks saved before v1.4 and on notes (OCR text):
  // the highlight then finds the passage by text search, or isn't shown.
  itemRange?: ItemRange
  // v1.7: the unit this window belongs to (most of its characters). Missing on documents read
  // before v1.7 and on notes: those chunks are retrieved as they are.
  unitId?: string
  // v1.7: every unit the window overlaps, when more than one (short numbered problems share a
  // 200-token window): all of them become candidates, and the reranker picks among them.
  unitIds?: string[]
}

interface PocketRagDB extends DBSchema {
  documents: { key: string; value: DocumentRecord }
  chunks: { key: string; value: ChunkRecord; indexes: { documentId: string } }
  units: { key: string; value: UnitRecord; indexes: { documentId: string } }
}

const DB_NAME = 'pocketrag'
// v2 (v1.7): adds the units store. Existing documents and chunks are untouched.
const DB_VERSION = 2

let dbPromise: Promise<IDBPDatabase<PocketRagDB>> | null = null

// v1.8: an upgrade (v1 → v2 added `units`) waits while another tab holds the old version
// open. 'blocked' when that happens, 'ready' once the upgrade has gone through, so the UI can
// say "Close other PocketRAG tabs to finish updating" and clear it after.
let onUpgradeEvent: (event: 'blocked' | 'ready') => void = () => {}
export function onDocumentsDbUpgrade(listener: (event: 'blocked' | 'ready') => void): void {
  onUpgradeEvent = listener
}
let wasBlocked = false

function getDB(): Promise<IDBPDatabase<PocketRagDB>> {
  dbPromise ??= openDB<PocketRagDB>(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('documents', { keyPath: 'id' })
        db.createObjectStore('chunks', { keyPath: 'id' }).createIndex('documentId', 'documentId')
      }
      if (oldVersion < 2) db.createObjectStore('units', { keyPath: 'id' }).createIndex('documentId', 'documentId')
    },
    blocked() {
      wasBlocked = true
      onUpgradeEvent('blocked')
    },
    // A newer version opened in another tab: let it upgrade; the next call here reopens.
    blocking(_current, _next, event) {
      ;(event.target as IDBDatabase).close()
      dbPromise = null
    },
  })
    .then((db) => {
      if (wasBlocked) {
        wasBlocked = false
        onUpgradeEvent('ready')
      }
      return db
    })
    .catch((err: unknown) => {
    // Don't cache a failed open (e.g. a VersionError, or storage blocked): the next call
    // retries instead of every DB call failing for the rest of the session.
    dbPromise = null
    throw err
  })
  return dbPromise
}

let persistRequested = false

/**
 * Ask the browser to exempt this origin from storage eviction — once per session, on the
 * first successful save (of a document here, or of a chat turn in historyDb.ts). Best-effort: guarded and fire-and-forget so it never throws or
 * blocks a save (and stays inert in the Node test env, where navigator.storage is absent).
 * See ARCHITECTURE.md for why (Safari's 7-day proactive eviction, not raw quota).
 */
export function requestPersistOnce(): void {
  if (persistRequested) return
  persistRequested = true
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    void navigator.storage.persist().catch(() => {})
  }
}

export async function saveDocument(document: DocumentRecord, chunks: ChunkRecord[], units: UnitRecord[] = []): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['documents', 'chunks', 'units'], 'readwrite')
  await Promise.all([
    tx.objectStore('documents').put(document),
    ...chunks.map((chunk) => tx.objectStore('chunks').put(chunk)),
    ...units.map((unit) => tx.objectStore('units').put(unit)),
  ])
  await tx.done
  requestPersistOnce()
}

export function getChunksForDocument(documentId: string): Promise<ChunkRecord[]> {
  return getDB().then((db) => db.getAllFromIndex('chunks', 'documentId', documentId))
}

/** All chunks across every stored document — the pool for "all documents" retrieval scope. */
export function getAllChunks(): Promise<ChunkRecord[]> {
  return getDB().then((db) => db.getAll('chunks'))
}

/** One stored document record, or undefined. */
export function getDocumentRecord(id: string): Promise<DocumentRecord | undefined> {
  return getDB().then((db) => db.get('documents', id))
}

/** All stored document records — used to restore the document list on reload. */
export function getAllDocuments(): Promise<DocumentRecord[]> {
  return getDB().then((db) => db.getAll('documents'))
}

/** Replaces a document's record, chunks and units in one transaction (v1.5 re-extraction). */
export async function replaceDocument(document: DocumentRecord, chunks: ChunkRecord[], units: UnitRecord[] = []): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['documents', 'chunks', 'units'], 'readwrite')
  const oldKeys = await tx.objectStore('chunks').index('documentId').getAllKeys(document.id)
  const oldUnits = await tx.objectStore('units').index('documentId').getAllKeys(document.id)
  await Promise.all([
    ...oldKeys.map((key) => tx.objectStore('chunks').delete(key)),
    ...oldUnits.map((key) => tx.objectStore('units').delete(key)),
    tx.objectStore('documents').put(document),
    ...chunks.map((chunk) => tx.objectStore('chunks').put(chunk)),
    ...units.map((unit) => tx.objectStore('units').put(unit)),
  ])
  await tx.done
}

/** Deletes a document and every one of its chunks in a single atomic transaction. */
export async function deleteDocument(documentId: string): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['documents', 'chunks', 'units'], 'readwrite')
  const chunkKeys = await tx.objectStore('chunks').index('documentId').getAllKeys(documentId)
  const unitKeys = await tx.objectStore('units').index('documentId').getAllKeys(documentId)
  await Promise.all([
    tx.objectStore('documents').delete(documentId),
    ...chunkKeys.map((key) => tx.objectStore('chunks').delete(key)),
    ...unitKeys.map((key) => tx.objectStore('units').delete(key)),
  ])
  await tx.done
}

/** The chunks with these ids, in the same order; ids no longer stored (document deleted) are skipped. */
export async function getChunksByIds(ids: string[]): Promise<ChunkRecord[]> {
  const db = await getDB()
  const tx = db.transaction('chunks')
  const chunks = await Promise.all(ids.map((id) => tx.store.get(id)))
  await tx.done
  return chunks.filter((chunk): chunk is ChunkRecord => chunk !== undefined)
}

/** Clears every document and chunk in one transaction ("Delete everything"). Chat history
 * is a separate database (historyDb.ts) — the caller clears it too. */
export async function deleteAllDocuments(): Promise<void> {
  const db = await getDB()
  const tx = db.transaction(['documents', 'chunks', 'units'], 'readwrite')
  await Promise.all([tx.objectStore('documents').clear(), tx.objectStore('chunks').clear(), tx.objectStore('units').clear(), tx.done])
}

/** The units with these ids (missing ones skipped), keyed by id. */
export async function getUnitsByIds(ids: readonly string[]): Promise<Map<string, UnitRecord>> {
  const db = await getDB()
  const tx = db.transaction('units')
  const units = await Promise.all([...new Set(ids)].map((id) => tx.store.get(id)))
  await tx.done
  return new Map(units.filter((u): u is UnitRecord => u !== undefined).map((u) => [u.id, u]))
}

/** Every unit of one document, in reading order. */
export async function getUnitsForDocument(documentId: string): Promise<UnitRecord[]> {
  const db = await getDB()
  const units = await db.getAllFromIndex('units', 'documentId', documentId)
  return units.sort((a, b) => a.startPage - b.startPage || unitIndex(a.id) - unitIndex(b.id))
}

const unitIndex = (id: string) => Number(/:u(\d+)$/.exec(id)?.[1] ?? 0)
