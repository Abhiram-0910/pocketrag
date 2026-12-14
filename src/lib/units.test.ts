import { describe, expect, it } from 'vitest'
import type { ChunkRecord, UnitRecord } from './db'
import { clip, coverage, MAX_PASSAGE_CHARS, MAX_PASSAGES, rankUnits, secondHop, sourceWindows, unitPassages, type UnitContext } from './units'

const chunk = (id: string, unitId?: string, page = 1, text = `text of ${id}`): ChunkRecord => ({
  id,
  documentId: 'd',
  index: 0,
  text,
  tokenCount: 3,
  page,
  embedding: [],
  hasImage: false,
  ...(unitId ? { unitId } : {}),
})
const unit = (id: string, over: Partial<UnitRecord> = {}): UnitRecord => ({
  id,
  documentId: 'd',
  title: id,
  kind: 'question',
  startPage: 1,
  endPage: 1,
  pageLabels: [null],
  regions: [],
  parts: [{ page: 1, text: `body of ${id}` }],
  captions: [],
  figures: [],
  headings: [],
  ...over,
})
const scored = (chunks: ChunkRecord[]) => chunks.map((c, i) => ({ chunk: c, score: 1 - i / 10 }))

describe('rankUnits', () => {
  it('keeps an old (unit-less) pool exactly as ranked', () => {
    const pool = scored([chunk('a'), chunk('b'), chunk('c'), chunk('d')])
    expect(rankUnits(pool, new Map(), 'anything', 3).map((h) => h.chunk.id)).toEqual(['a', 'b', 'c'])
  })

  it('keeps one window per unit and boosts a matching title', () => {
    const units = new Map([
      ['u1', unit('u1', { title: 'Q6. Principal Component Analysis' })],
      ['u2', unit('u2', { title: 'Q1. Describe about Data Cube Aggregation.' })],
    ])
    const pool = scored([chunk('a', 'u1'), chunk('b', 'u1'), chunk('c'), chunk('d'), chunk('e', 'u2')])
    // u2 is 4th (a/u1, c, d, e/u2); a full title match moves it up 3 places, level with the first.
    expect(rankUnits(pool, units, 'Describe about Data Cube Aggregation', 3).map((h) => h.chunk.id)).toEqual(['a', 'e', 'c'])
  })

  it('orders the units sharing one window by their own reranker scores', () => {
    const units = new Map(['p1', 'p2', 'p3', 'x'].map((id) => [id, unit(id, { kind: 'problem' })]))
    const shared = { ...chunk('w', 'p1'), unitIds: ['p1', 'p2', 'p3'] }
    const pool = [
      { chunk: shared, score: 5 },
      { chunk: chunk('v', 'x'), score: 4 },
    ]
    const out = rankUnits(pool, units, 'q', 3, new Map([['p1', 1], ['p2', 9], ['p3', 2]]))
    expect(out.map((h) => h.chunk.unitId)).toEqual(['p2', 'x', 'p3'])
    expect(out[0].chunk.id).toBe('w')
  })

  it('without scores, gives each window one unit before any sibling', () => {
    const units = new Map(['a', 'b', 'c', 'd'].map((id) => [id, unit(id)]))
    const pool = scored([{ ...chunk('w1', 'a'), unitIds: ['a', 'b'] }, chunk('w2', 'c'), chunk('w3', 'd')])
    expect(rankUnits(pool, units, 'zzz', 4).map((h) => h.chunk.unitId)).toEqual(['a', 'c', 'd', 'b'])
  })

  it('never puts a TOC unit in the top 3', () => {
    const units = new Map([
      ['toc', unit('toc', { kind: 'toc', title: 'Contents' })],
      ['x', unit('x')],
      ['y', unit('y')],
      ['z', unit('z')],
    ])
    const pool = scored([chunk('t', 'toc'), chunk('a', 'x'), chunk('b', 'y'), chunk('c', 'z')])
    expect(rankUnits(pool, units, 'q', 4).map((h) => h.chunk.id)).toEqual(['a', 'b', 'c', 't'])
    // With fewer than 3 other units, it still comes last.
    expect(rankUnits(pool.slice(0, 2), units, 'q', 3).map((h) => h.chunk.id)).toEqual(['a', 't'])
  })

  it('ignores question words in the title match', () => {
    expect(coverage('Explain and describe', 'Q9. Explain functions')).toBe(0)
    expect(coverage('data cube', 'Data Cube Aggregation')).toBe(1)
  })
})

describe('sourceWindows', () => {
  it("adds a worked example's other windows (its question may sit before the window it ranked by)", () => {
    const units = new Map([['ex', unit('ex', { kind: 'section' })], ['p', unit('p', { kind: 'problem' })]])
    const head = chunk('head', 'ex')
    const tail = { ...chunk('tail', 'ex'), unitIds: ['ex', 'next'] }
    const pool = scored([tail, head, chunk('p1', 'p'), chunk('p2', 'p')])
    expect(sourceWindows([pool[0], pool[2]], pool, units).map((h) => [h.chunk.id, h.chunk.unitId])).toEqual([['tail', 'ex'], ['head', 'ex'], ['p1', 'p']])
  })
})

describe('unitPassages', () => {
  const ctx = (hits: UnitContext['hits'], linked: UnitRecord[] = [], hop: UnitRecord | null = null): UnitContext => ({
    hits,
    linked: new Map(linked.map((u) => [u.id, u])),
    hop,
  })

  it('sends the whole top unit page by page, then its linked solution, then other units', () => {
    const q = unit('q', {
      kind: 'problem',
      number: '3',
      startPage: 26,
      endPage: 27,
      parts: [
        { page: 26, text: 'Problem 3 part one' },
        { page: 27, text: 'part two' },
      ],
      linkedUnitId: 's',
    })
    const s = unit('s', { kind: 'solution', number: '3', section: 'derivatives', parts: [{ page: 104, text: '3. = 3/4' }] })
    const other = unit('o', { parts: [{ page: 5, text: 'other unit' }] })
    const out = unitPassages(ctx([{ chunk: chunk('a', 'q', 26), score: 0.9, unit: q }, { chunk: chunk('b', 'o', 5), score: 0.5, unit: other }], [s]))
    expect(out.map((p) => [p.page, p.text])).toEqual([
      [26, 'Problem 3 part one'],
      [27, 'part two'],
      [104, '(The book\'s answer for this problem, entry 3 under "derivatives") 3. = 3/4'],
      [5, 'other unit'],
    ])
  })

  it('stays within the Worker budget with explicit truncation markers', () => {
    const long = 'x'.repeat(5000)
    const big = unit('big', {
      startPage: 1,
      endPage: 5,
      parts: [1, 2, 3, 4, 5].map((page) => ({ page, text: long })),
    })
    const out = unitPassages(ctx([{ chunk: chunk('a', 'big'), score: 1, unit: big }, ...['b', 'c', 'd'].map((id) => ({ chunk: chunk(id), score: 0.1 }))]))
    expect(out.length).toBeLessThanOrEqual(MAX_PASSAGES)
    expect(out.every((p) => p.text.length <= MAX_PASSAGE_CHARS)).toBe(true)
    // A 5,000-character page is split, never cut: three passages cover pages 1 and part of 2.
    expect(out.slice(0, 3).map((p) => p.page)).toEqual([1, 1, 1])
    expect(out[2].text.endsWith('[…continues on later pages, not included]')).toBe(true)
    const onePage = unitPassages(ctx([{ chunk: chunk('a', 'one'), score: 1, unit: unit('one', { parts: [{ page: 1, text: 'z'.repeat(7000) }] }) }]))
    expect(onePage).toHaveLength(3)
    expect(onePage[2].text.endsWith('[…truncated]')).toBe(true)
    const pages = unitPassages(ctx([{ chunk: chunk('a', 'big', 1), score: 1, unit: { ...big, parts: big.parts.map((p) => ({ ...p, text: 'y'.repeat(1500) })) } }]))
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3])
    expect(pages[2].text.endsWith('[…continues on later pages, not included]')).toBe(true)
  })

  it('sends a short section with the window that matched it, a problem alone', () => {
    const sec = unit('s', { kind: 'section', parts: [{ page: 2, text: 'Risks' }] })
    const win = chunk('w', 's', 2, 'Risks. Two customers make up half of revenue. Dividend raised.')
    expect(unitPassages(ctx([{ chunk: win, score: 1, unit: sec }])).map((p) => p.text)).toEqual(['Risks', win.text])
    const prob = unit('p', { kind: 'problem', parts: [{ page: 2, text: '3. A problem' }] })
    expect(unitPassages(ctx([{ chunk: win, score: 1, unit: prob }])).map((p) => p.text)).toEqual(['3. A problem'])
  })

  it('passes unit-less windows through unchanged', () => {
    const out = unitPassages(ctx([{ chunk: chunk('a', undefined, 2, 'old passage'), score: 0.7 }]))
    expect(out).toEqual([{ text: 'old passage', page: 2, score: 0.7, documentId: 'd' }])
  })
})

describe('secondHop and clip', () => {
  it('finds a same-number solution only by text match', () => {
    const p = unit('p', { kind: 'problem', number: '9', parts: [{ page: 1, text: 'h(x) = f(x)g(x) find g prime' }] })
    const good = unit('s9', { kind: 'solution', number: '9', parts: [{ page: 9, text: 'From h(1) = f(1)g(1) we get g prime' }] })
    const other = unit('s8', { kind: 'solution', number: '8', parts: [{ page: 9, text: 'h(x) = f(x)g(x) find g prime' }] })
    expect(secondHop(p, [other, good])?.id).toBe('s9')
    expect(secondHop(p, [other])).toBeNull()
    expect(secondHop(unit('t', { kind: 'section', number: '9' }), [good])).toBeNull()
  })

  it('clips around the focus', () => {
    const text = `${'a'.repeat(3000)} THE MATCH ${'b'.repeat(3000)}`
    const out = clip(text, 2000, 'THE MATCH')
    expect(out.length).toBeLessThanOrEqual(2000)
    expect(out).toContain('THE MATCH')
    expect(out.startsWith('[…] ')).toBe(true)
  })
})
