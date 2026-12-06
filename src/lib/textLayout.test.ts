import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { chunkText, splitAtoms } from './chunker'
import { operatorBoxes, type FigureOps } from './figures'
import { layoutRange, layoutRangeText, rebuildPageText, type LayoutItem } from './mathText'
import { charRangeToItems, itemRangeBoxes, itemRangeText, locatePassage, resolvePassage, unionBox } from './textLayout'

const strs = ['Mitochondria make', '', 'ATP for', 'the cell.']
const text = strs.join(' ') // "Mitochondria make  ATP for the cell."
// Items with no maths: the v1.5 rebuild reads exactly as the one-space join.
const plain = (ss: string[]) => rebuildPageText(ss.map((str, i) => ({ str, transform: [10, 0, 0, 10, 0, 700 - 14 * i], width: 10 * str.length, height: 10 })))

describe('charRangeToItems and itemRangeText', () => {
  it('maps a page-text range to items and back', () => {
    const start = text.indexOf('make')
    const end = text.indexOf(' cell') // "make  ATP for the"
    const range = charRangeToItems(
      strs.map((s) => s.length),
      start,
      end,
    )
    expect(range).toEqual([0, 13, 3, 3])
    expect(itemRangeText(strs, range!)).toBe('make  ATP for the')
    expect(charRangeToItems([5], 3, 3)).toBeNull()
  })

  it('keeps a range inside one item', () => {
    expect(charRangeToItems([17, 0, 7], 19, 22)).toEqual([2, 0, 2, 3])
    expect(itemRangeText(strs, [2, 0, 2, 3])).toBe('ATP')
  })
})

describe('locatePassage and resolvePassage', () => {
  it('finds a passage exactly, then ignoring whitespace, else null', () => {
    expect(locatePassage(text, 'ATP for')).toEqual({ start: 19, end: 26 })
    const loose = locatePassage(text, 'make ATP\nfor')!
    expect(text.slice(loose.start, loose.end)).toBe('make  ATP for')
    expect(locatePassage(text, 'chloroplast')).toBeNull()
  })

  it('uses a stored range only while it still reads as the passage', () => {
    const layout = plain(strs)
    expect(layout.text).toBe(text)
    expect(resolvePassage(strs, layout, 'ATP', [2, 0, 2, 3])).toEqual([2, 0, 2, 3])
    // Stale (a different reading of the file): found again by search.
    expect(resolvePassage(strs, layout, 'the cell.', [0, 0, 0, 3])).toEqual([3, 0, 3, 9])
    expect(resolvePassage(strs, layout, 'nucleus', undefined)).toBeNull()
  })
})

describe('itemRangeBoxes', () => {
  it('cuts the first and last items in proportion and skips empty items', () => {
    const items = [
      { str: 'abcd', transform: [10, 0, 0, 10, 100, 700], width: 40, height: 10 },
      { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0 },
      { str: 'efgh', transform: [10, 0, 0, 10, 100, 686], width: 40, height: 10 },
    ]
    const boxes = itemRangeBoxes(items, [0, 2, 2, 1])
    expect(boxes).toEqual([
      [120, 697.5, 140, 709],
      [100, 683.5, 110, 695],
    ])
    expect(unionBox(boxes)).toEqual([100, 683.5, 140, 709])
    expect(unionBox([])).toBeNull()
  })
})

// The fixtures as the app reads them: chunk each page's rebuilt text (v1.5; a word-count
// tokenizer stands in for the model's — ranges don't depend on where chunks break), store
// each chunk's item range the way DropZone does, and check every way of finding it again,
// including chunks stored before v1.5 (one-space join) against today's reading.
const LOCAL_ONLY = new Set(['math.pdf', 'ids.pdf'])

describe('every fixture chunk resolves', () => {
  it('v1.5 ranges read back, text search finds v1.5 and pre-v1.5 chunks', async () => {
    let chunks = 0
    let stored = 0
    let searched = 0
    let legacy = 0
    let legacyFound = 0
    // The generated fixtures only: math.pdf / ids.pdf are third-party PDFs kept locally for the
    // v1.7 evals (gitignored), so CI never has them.
    for (const name of readdirSync('eval/fixtures').filter((f) => f.endsWith('.pdf') && !LOCAL_ONLY.has(f))) {
      const pdf = await getDocument({ data: new Uint8Array(readFileSync(`eval/fixtures/${name}`)), verbosity: 0 }).promise
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p)
        const content = await page.getTextContent()
        const items = content.items.map((i): LayoutItem =>
          'str' in i ? { str: i.str, transform: i.transform as number[], width: i.width, height: i.height } : { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0 },
        )
        const layout = rebuildPageText(items, operatorBoxes(await page.getOperatorList(), OPS as unknown as FigureOps).paths)
        const pageStrs = items.map((i) => i.str)
        const count = { countTokens: (t: string) => splitAtoms(t).length }
        for (const chunk of chunkText(layout.text, count, { chunkSize: 60, overlap: 10 })) {
          chunks++
          const range = layoutRange(layout, chunk.start, chunk.end)
          if (range && layoutRangeText(layout, range) === chunk.text) stored++
          if (resolvePassage(pageStrs, layout, chunk.text, range ?? undefined)) searched++
        }
        for (const chunk of chunkText(pageStrs.join(' '), count, { chunkSize: 60, overlap: 10 })) {
          legacy++
          const old = charRangeToItems(
            pageStrs.map((s) => s.length),
            chunk.start,
            chunk.end,
          )
          if (old && itemRangeText(pageStrs, old) === chunk.text && resolvePassage(pageStrs, layout, chunk.text, old)) legacyFound++
        }
      }
    }
    expect(chunks).toBeGreaterThan(30)
    // A chunk that starts or ends inside a fraction ("r)/(100)…", the overlap cut mid-way)
    // reads back with the bracket the rebuild inserted; the text search then places it.
    expect(stored).toBeGreaterThanOrEqual(chunks - 1)
    expect(searched).toBe(chunks)
    expect(legacyFound).toBe(legacy)
  })
})
