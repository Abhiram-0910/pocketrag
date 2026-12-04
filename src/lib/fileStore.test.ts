import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { MAX_STORED_BYTES, deleteAllStoredFiles, deleteStoredFile, loadStoredFile, storeFile, storedFileSizes } from './fileStore'

const pdf = (name: string, bytes = 3) => new File([new Uint8Array(bytes)], name, { type: 'application/pdf' })

describe('fileStore', () => {
  it('keeps a file and gives it back with its name and type', async () => {
    expect(await storeFile('a', pdf('notes.pdf'))).toBe('stored')
    const back = await loadStoredFile('a')
    expect(back?.name).toBe('notes.pdf')
    expect(back?.type).toBe('application/pdf')
    expect(back?.size).toBe(3)
    expect((await storedFileSizes()).get('a')).toBe(3)
  })

  it('refuses files over the cap without touching storage', async () => {
    const big = { size: MAX_STORED_BYTES + 1, name: 'big.pdf', type: 'application/pdf' } as File
    expect(await storeFile('big', big)).toBe('too-large')
    expect(await loadStoredFile('big')).toBeUndefined()
  })

  it('deletes one file, then everything', async () => {
    await storeFile('b', pdf('b.pdf'))
    await deleteStoredFile('a')
    expect(await loadStoredFile('a')).toBeUndefined()
    expect(await loadStoredFile('b')).toBeDefined()
    await deleteAllStoredFiles()
    expect((await storedFileSizes()).size).toBe(0)
  })
})
