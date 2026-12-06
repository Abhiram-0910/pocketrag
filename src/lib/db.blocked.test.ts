import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { expect, it } from 'vitest'

// v1.8: an old-version tab that keeps the documents DB open blocks the v2 upgrade. The app
// hears 'blocked' ("Close other PocketRAG tabs to finish updating"), then 'ready' once it closes.
it('reports a blocked upgrade, then ready when the other tab lets go', async () => {
  const other = await openDB('pocketrag', 1, {
    upgrade(db) {
      db.createObjectStore('documents', { keyPath: 'id' })
      db.createObjectStore('chunks', { keyPath: 'id' }).createIndex('documentId', 'documentId')
    },
  })
  const events: string[] = []
  const db = await import('./db')
  db.onDocumentsDbUpgrade((e) => {
    events.push(e)
    if (e === 'blocked') other.close()
  })
  await db.getAllDocuments()
  expect(events).toEqual(['blocked', 'ready'])
})
