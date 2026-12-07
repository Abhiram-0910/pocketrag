/**
 * v1.9: page crops and figures drawn for the thread, kept in one least-recently-used cache so
 * scrolling back to an earlier turn doesn't redraw it from the PDF, and memory stays bounded.
 * Entries in use (acquired by a mounted, on-screen turn) are never closed; unused entries beyond
 * MAX_IDLE_BITMAPS are closed oldest first. Pixels only — nothing here leaves the browser.
 */

interface Entry<V> {
  promise: Promise<V>
  value?: V
  bitmaps: (v: V) => ImageBitmap[]
  users: number
}

// ponytail: a count of bitmaps, not bytes — crops are page-width, so ~1–4 MB each; switch to a
// byte budget (width × height × 4) if pages get much larger.
export const MAX_IDLE_BITMAPS = 24

const entries = new Map<string, Entry<unknown>>()

const idleCount = () => [...entries.values()].reduce((n, e) => n + (e.users === 0 && e.value !== undefined ? e.bitmaps(e.value).length : 0), 0)

function evict(): void {
  // Map order is recency order: the first idle entries are the least recently used.
  for (const [key, e] of entries) {
    if (idleCount() <= MAX_IDLE_BITMAPS) return
    if (e.users > 0 || e.value === undefined) continue
    entries.delete(key)
    for (const b of e.bitmaps(e.value)) b.close()
  }
}

/** Gets (or makes) the value for `key` and marks it in use until `release(key)`. */
export function acquire<V>(key: string, make: () => Promise<V>, bitmaps: (v: V) => ImageBitmap[]): Promise<V> {
  let e = entries.get(key) as Entry<V> | undefined
  if (e) {
    entries.delete(key)
    entries.set(key, e as Entry<unknown>)
  } else {
    const created: Entry<V> = { promise: Promise.resolve() as Promise<V>, bitmaps, users: 0 }
    created.promise = make().then(
      (v) => {
        created.value = v
        evict()
        return v
      },
      (err: unknown) => {
        entries.delete(key)
        throw err
      },
    )
    e = created
    entries.set(key, e as Entry<unknown>)
  }
  e.users += 1
  return e.promise
}

/** The caller no longer shows it: it may be closed once enough other entries are idle. */
export function release(key: string): void {
  const e = entries.get(key)
  if (!e) return
  e.users = Math.max(0, e.users - 1)
  evict()
}

/** For tests. */
export function cacheStats(): { entries: number; idleBitmaps: number } {
  return { entries: entries.size, idleBitmaps: idleCount() }
}
