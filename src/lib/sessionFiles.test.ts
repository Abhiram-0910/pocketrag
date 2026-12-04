import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { forgetSessionFile, getSessionFile, rememberSessionFile, sessionFilesVersion, subscribeSessionFiles } from './sessionFiles'

function makeFile(name: string): File {
  return new File(['pdf bytes'], name, { type: 'application/pdf' })
}

describe('sessionFiles', () => {
  it('returns undefined for a document never remembered', () => {
    expect(getSessionFile('never-seen')).toBeUndefined()
  })

  it('returns the exact File instance that was remembered', () => {
    const file = makeFile('a.pdf')
    rememberSessionFile('doc-a', file)
    expect(getSessionFile('doc-a')).toBe(file)
  })

  it('forgetting removes the entry', () => {
    rememberSessionFile('doc-b', makeFile('b.pdf'))
    forgetSessionFile('doc-b')
    expect(getSessionFile('doc-b')).toBeUndefined()
  })

  it('notifies subscribers and bumps the version on add and remove (v1.4)', () => {
    let calls = 0
    const unsubscribe = subscribeSessionFiles(() => calls++)
    const before = sessionFilesVersion()
    rememberSessionFile('doc-c', makeFile('c.pdf'))
    forgetSessionFile('doc-c')
    forgetSessionFile('doc-c') // nothing to remove: no change
    unsubscribe()
    rememberSessionFile('doc-d', makeFile('d.pdf'))
    expect(calls).toBe(2)
    expect(sessionFilesVersion()).toBe(before + 3)
  })
})

describe('sessionFiles with a kept copy (v1.5)', () => {
  it('loads the kept PDF on first read and notifies subscribers', async () => {
    const { storeFile } = await import('./fileStore')
    await storeFile('kept-doc', makeFile('kept.pdf'))
    let calls = 0
    const unsubscribe = subscribeSessionFiles(() => calls++)
    expect(getSessionFile('kept-doc')).toBeUndefined()
    await vi.waitFor(() => expect(getSessionFile('kept-doc')?.name).toBe('kept.pdf'))
    expect(calls).toBe(1)
    unsubscribe()
  })
})
