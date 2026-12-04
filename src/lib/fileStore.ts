// v1.5: the original PDF, kept in this browser so figures, click-to-verify and the region
// image work after a reload without choosing the file again. Its own database (the
// documents DB `pocketrag` stays at version 1 — see AGENTS.md). Nothing here touches the
// network. On by default with a global and a per-document off switch (keepPdfSetting.ts,
// DocumentList); Delete document / Delete everything remove the copy.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

/** Bigger files aren't kept (the user picks the file again after a reload, as before v1.5). */
export const MAX_STORED_BYTES = 50 * 1024 * 1024

interface StoredFile {
  documentId: string
  name: string
  type: string
  size: number
  blob: Blob
  storedAt: number
}

interface FilesDB extends DBSchema {
  files: { key: string; value: StoredFile }
}

let dbPromise: Promise<IDBPDatabase<FilesDB>> | null = null

function getDB(): Promise<IDBPDatabase<FilesDB>> {
  dbPromise ??= openDB<FilesDB>('pocketrag-files', 1, {
    upgrade(db) {
      db.createObjectStore('files', { keyPath: 'documentId' })
    },
  }).catch((err: unknown) => {
    dbPromise = null
    throw err
  })
  return dbPromise
}

export type StoreResult = 'stored' | 'too-large' | 'quota' | 'error'

const isQuota = (err: unknown) => err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')

/** Keeps the file; never throws. 'quota' when the browser refused the space. */
export async function storeFile(documentId: string, file: File): Promise<StoreResult> {
  if (file.size > MAX_STORED_BYTES) return 'too-large'
  try {
    const db = await getDB()
    await db.put('files', { documentId, name: file.name, type: file.type, size: file.size, blob: file, storedAt: Date.now() })
    return 'stored'
  } catch (err) {
    return isQuota(err) || (err instanceof Error && isQuota((err as { cause?: unknown }).cause)) ? 'quota' : 'error'
  }
}

/** The kept file, or undefined (not kept, or storage unavailable). */
export async function loadStoredFile(documentId: string): Promise<File | undefined> {
  const rec = await (await getDB()).get('files', documentId)
  return rec ? new File([rec.blob], rec.name, { type: rec.type }) : undefined
}

/** Kept files' sizes by document id, for the document list. */
export async function storedFileSizes(): Promise<Map<string, number>> {
  const all = await (await getDB()).getAll('files')
  return new Map(all.map((f) => [f.documentId, f.size]))
}

export async function deleteStoredFile(documentId: string): Promise<void> {
  await (await getDB()).delete('files', documentId)
}

export async function deleteAllStoredFiles(): Promise<void> {
  await (await getDB()).clear('files')
}
