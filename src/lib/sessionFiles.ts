// Milestone 10 Phase B: keeps the raw File for a document in this tab's memory, so a page
// can be re-rendered on demand (diagram-aware Q&A, v1.4's figure crop and click-to-verify,
// v1.5's region image and re-extraction). Since v1.5 the PDF can also be kept on this
// device (fileStore.ts, on by default): the first read of a missing entry loads the kept
// copy, and subscribers re-render when it lands. Without a kept copy a restored document
// has no entry until the user chooses the file again — callers must treat a missing entry
// as "the page can't be shown right now," not an error.
import { loadStoredFile } from './fileStore'

const sessionFiles = new Map<string, File>()
// Ids whose kept copy was looked up already (found or not), so a read starts one lookup.
const looked = new Set<string>()
// v1.4: a version number that changes on every add/remove, so React can re-read.
let version = 0
const listeners = new Set<() => void>()
const changed = () => {
  version++
  for (const listener of listeners) listener()
}

export function rememberSessionFile(documentId: string, file: File): void {
  sessionFiles.set(documentId, file)
  changed()
}

// ponytail: the lookup starts from a getter (it's idempotent and async, so safe from a render);
// a missing entry re-checks only after forgetSessionFile or recheckStoredFile.
export function getSessionFile(documentId: string): File | undefined {
  const file = sessionFiles.get(documentId)
  if (!file && !looked.has(documentId)) {
    looked.add(documentId)
    loadStoredFile(documentId)
      .then((kept) => {
        if (kept && !sessionFiles.has(documentId) && looked.has(documentId)) rememberSessionFile(documentId, kept)
      })
      .catch(() => {})
  }
  return file
}

/** Look for a kept copy again on the next read (after keeping one). */
export function recheckStoredFile(documentId: string): void {
  looked.delete(documentId)
}

export function forgetSessionFile(documentId: string): void {
  looked.delete(documentId)
  if (sessionFiles.delete(documentId)) changed()
}

/** For useSyncExternalStore: re-render when a file is added or removed. */
export function subscribeSessionFiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function sessionFilesVersion(): number {
  return version
}
