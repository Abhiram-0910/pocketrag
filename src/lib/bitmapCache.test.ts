import { describe, expect, it } from 'vitest'
import { acquire, cacheStats, MAX_IDLE_BITMAPS, release } from './bitmapCache'

const fakeBitmap = () => {
  const b = { width: 10, height: 10, closed: false, close() { b.closed = true; b.width = 0 } }
  return b as unknown as ImageBitmap & { closed: boolean }
}

describe('bitmapCache', () => {
  it('reuses a key, keeps in-use entries, and closes the oldest idle ones beyond the cap', async () => {
    let made = 0
    const make = () => Promise.resolve([fakeBitmap()]).then((v) => ((made += 1), v))
    const first = await acquire('k0', make, (v) => v)
    expect(await acquire('k0', make, (v) => v)).toBe(first) // same value, made once
    expect(made).toBe(1)
    release('k0')
    release('k0')
    const kept = await acquire('in-use', make, (v) => v) // never released
    for (let i = 1; i <= MAX_IDLE_BITMAPS + 1; i++) {
      await acquire(`k${i}`, make, (v) => v)
      release(`k${i}`)
    }
    expect((first[0] as ImageBitmap & { closed: boolean }).closed).toBe(true) // oldest idle closed
    expect((kept[0] as ImageBitmap & { closed: boolean }).closed).toBe(false)
    expect(cacheStats().idleBitmaps).toBeLessThanOrEqual(MAX_IDLE_BITMAPS)
  })

  it('forgets a failed make so the next acquire tries again', async () => {
    await expect(acquire('bad', () => Promise.reject(new Error('x')), () => [])).rejects.toThrow('x')
    expect(await acquire('bad', () => Promise.resolve([]), (v) => v)).toEqual([])
  })
})
