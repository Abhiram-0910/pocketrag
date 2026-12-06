import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { expect, it } from 'vitest'

// v1.7: a v1 database (documents + chunks, written by v1.6) opens as v2 with every record
// intact and an empty units store; units save, load and delete with their document.
it('upgrades v1 to v2 without touching existing documents', async () => {
  const v1 = await openDB('pocketrag', 1, {
    upgrade(db) {
      db.createObjectStore('documents', { keyPath: 'id' })
      db.createObjectStore('chunks', { keyPath: 'id' }).createIndex('documentId', 'documentId')
    },
  })
  await v1.put('documents', { id: 'old', fileName: 'old.pdf', uploadedAt: 1, chunkCount: 1, source: 'document' })
  await v1.put('chunks', { id: 'old:0', documentId: 'old', index: 0, text: 't', tokenCount: 1, page: 1, embedding: [1], hasImage: false })
  v1.close()

  const db = await import('./db')
  expect((await db.getAllDocuments()).map((d) => [d.id, d.structure])).toEqual([['old', undefined]])
  expect((await db.getChunksForDocument('old')).map((c) => c.id)).toEqual(['old:0'])
  expect(await db.getUnitsForDocument('old')).toEqual([])

  const unit = {
    id: 'new:u0',
    documentId: 'new',
    title: 'Q1.',
    kind: 'question' as const,
    startPage: 1,
    endPage: 1,
    pageLabels: [null],
    regions: [],
    parts: [{ page: 1, text: 'x' }],
    captions: [],
    figures: [],
    headings: [],
  }
  await db.saveDocument({ id: 'new', fileName: 'n.pdf', uploadedAt: 2, chunkCount: 0, source: 'document', structure: 1 }, [], [unit])
  expect((await db.getUnitsByIds(['new:u0', 'missing'])).get('new:u0')?.title).toBe('Q1.')
  await db.deleteDocument('new')
  expect(await db.getUnitsForDocument('new')).toEqual([])
  expect((await db.getAllDocuments()).map((d) => d.id)).toEqual(['old'])
})
