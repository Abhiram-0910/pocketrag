import { describe, expect, it } from 'vitest'
import type { DocEntry } from '../store/documentStore'
import { canRunQuery, readyInScope } from './queryScope'

function doc(id: string, status: DocEntry['status']): DocEntry {
  return { id, fileName: `${id}.pdf`, status, error: null, embedProgress: null, chunkCount: 1, source: 'document' }
}

describe('canRunQuery / readyInScope', () => {
  it('is false with no documents, whatever the scope', () => {
    expect(canRunQuery([], [])).toBe(false)
    expect(canRunQuery([], ['a'])).toBe(false)
  })

  it('all documents (empty scope): any ready document', () => {
    const documents = [doc('a', 'ready'), doc('b', 'embedding')]
    expect(canRunQuery(documents, [])).toBe(true)
    expect(readyInScope(documents, []).map((d) => d.id)).toEqual(['a'])
  })

  it('chosen documents: only the chosen ones that are ready', () => {
    const documents = [doc('a', 'ready'), doc('b', 'embedding'), doc('c', 'ready')]
    expect(readyInScope(documents, ['b', 'c']).map((d) => d.id)).toEqual(['c'])
    expect(canRunQuery(documents, ['b'])).toBe(false)
  })

  it('a chosen id that no longer exists drops out', () => {
    expect(canRunQuery([doc('a', 'ready')], ['gone'])).toBe(false)
  })
})
