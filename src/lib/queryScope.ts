import type { DocEntry } from '../store/documentStore'

/** v1.9: the ready documents a question searches. `scopeIds` empty = every ready document;
 * otherwise the chosen ones that are ready (ids since removed or still indexing drop out). */
export function readyInScope(documents: readonly DocEntry[], scopeIds: readonly string[]): DocEntry[] {
  const ready = documents.filter((doc) => doc.status === 'ready')
  return scopeIds.length === 0 ? ready : ready.filter((doc) => scopeIds.includes(doc.id))
}

/** Whether a query can run: at least one ready document in scope. */
export function canRunQuery(documents: readonly DocEntry[], scopeIds: readonly string[]): boolean {
  return readyInScope(documents, scopeIds).length > 0
}
