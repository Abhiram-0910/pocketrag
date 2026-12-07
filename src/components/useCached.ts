import { useEffect, useRef, useState } from 'react'
import { acquire, release } from '../lib/bitmapCache'

/**
 * A cached, bitmap-holding value for `key` (lib/bitmapCache.ts), held in use while `key` is
 * set. With `key` null (the turn scrolled off-screen) it's released but the last value is
 * still returned, flagged `released`: canvases keep their layout and drop their pixels.
 */
export function useCached<V>(key: string | null, make: () => Promise<V>, bitmaps: (v: V) => ImageBitmap[]) {
  const [state, setState] = useState<{ key: string; value: V | null; error: boolean } | null>(null)
  const makeRef = useRef(make)
  const bitmapsRef = useRef(bitmaps)
  useEffect(() => {
    makeRef.current = make
    bitmapsRef.current = bitmaps
  })
  useEffect(() => {
    if (key === null) return
    let live = true
    acquire(key, () => makeRef.current(), (v: V) => bitmapsRef.current(v)).then(
      (value) => live && setState({ key, value, error: false }),
      () => live && setState({ key, value: null, error: true }),
    )
    return () => {
      live = false
      release(key)
    }
  }, [key])
  return {
    value: state?.value ?? null,
    error: state?.key === key && state.error,
    // Nothing for this key yet (first draw, or a new file version).
    pending: key !== null && state?.key !== key,
    released: key === null,
  }
}
