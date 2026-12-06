import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { operatorBoxes, type FigureOps } from './figures'
import { charFidelity, isLowConfidence, layoutRange, layoutRangeText, rebuildPageText, searchForm, type LayoutItem } from './mathText'

const item = (str: string, x: number, y: number, size = 12, width = str.length * size * 0.5): LayoutItem => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width,
  height: size,
})

async function fixturePages(name: string): Promise<string[]> {
  const pdf = await getDocument({ data: new Uint8Array(readFileSync(`eval/fixtures/${name}.pdf`)), verbosity: 0 }).promise
  const out: string[] = []
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p)
    const items = (await page.getTextContent()).items.map((i): LayoutItem =>
      'str' in i ? { str: i.str, transform: i.transform as number[], width: i.width, height: i.height } : { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0 },
    )
    out.push(rebuildPageText(items, operatorBoxes(await page.getOperatorList(), OPS as unknown as FigureOps).paths).text)
  }
  return out
}

describe('rebuildPageText', () => {
  it('reads plain items exactly as the one-space join', () => {
    const items = [item('Mitochondria make', 50, 700), item('', 0, 0), item('ATP.', 50, 686)]
    expect(rebuildPageText(items).text).toBe('Mitochondria make  ATP.')
  })

  it('marks superscripts and subscripts, glued to their base', () => {
    const base = item('(1.08)', 50, 700, 12, 36)
    const sup = item('3', 86, 705, 10, 6)
    const after = item('.', 92, 700, 12, 3)
    expect(rebuildPageText([base, sup, after]).text).toBe('(1.08)^3.')
    expect(rebuildPageText([item('x', 50, 700, 12, 6), item('-1', 56, 705, 9, 9)]).text).toBe('x^(-1)')
    expect(rebuildPageText([item('H', 50, 700, 12, 9), item('2', 59, 697, 9, 5), item('O', 64, 700, 12, 9)]).text).toBe('H_2O')
    // Same size: not a script, even when the baseline differs (a new line).
    expect(rebuildPageText([item('end of line', 50, 700), item('next', 50 + 66, 704)]).text).toBe('end of line next')
  })

  it('turns a bar with items centred above and below into (num)/(den)', () => {
    const items = [item('A =', 50, 700, 12, 20), item('r', 76, 707, 10, 5), item('100', 72, 691, 10, 15), item('+ 1', 90, 700, 12, 18)]
    const bar: [number, number, number, number] = [71, 702.5, 88, 703.3]
    expect(rebuildPageText(items, [bar]).text).toBe('A = (r)/(100) + 1')
    // A rule much wider than the text, or text not centred on it (a table cell): no fraction.
    expect(rebuildPageText(items, [[20, 702.5, 300, 703.3]]).text).not.toContain(')/(')
    const rightAligned = [item('label', 60, 707, 10, 25), item('72', 122, 691, 10, 10)]
    expect(rebuildPageText(rightAligned, [[58, 702.5, 134, 703.3]]).text).toBe('label 72')
  })

  it('rejoins a split ligature only when the pieces touch', () => {
    expect(rebuildPageText([item('pro', 50, 700, 12, 18), item('fi', 68, 700, 12, 7), item('t', 75, 700, 12, 4)]).text).toBe('profit')
    expect(rebuildPageText([item('ﬁrst', 50, 700, 12, 18)]).text).toBe('first')
    expect(rebuildPageText([item('see', 50, 700, 12, 18), item('fi', 90, 700, 12, 7)]).text).toBe('see fi')
  })

  it('maps rebuilt ranges back to items, inserted brackets included', () => {
    const items = [item('A =', 50, 700, 12, 20), item('r', 76, 707, 10, 5), item('100', 72, 691, 10, 15)]
    const layout = rebuildPageText(items, [[71, 702.5, 88, 703.3]])
    const start = layout.text.indexOf('(r)')
    const range = layoutRange(layout, start, layout.text.length)!
    expect(range).toEqual([1, 0, 2, 3])
    expect(layoutRangeText(layout, range)).toBe('(r)/(100)')
  })
})

describe('the maths fixtures', () => {
  it('read with scripts and fractions, and the non-maths fixtures keep their numbers', async () => {
    const maths = (await fixturePages('maths-notes')).join(' ')
    expect(maths).toContain('A = P(1 +   (r)/(100) )^n,')
    expect(maths).toContain('(1.08)^3')
    expect(maths).toContain('(−b ± √D)/(2a)')
    const heavy = (await fixturePages('maths-heavy')).join(' ')
    for (const s of ['E_k', 'mv^2', '(p^2)/(2m)', 'N_0e^(−λt)', '6CO_2', 'C_6H_12O_6', '(R_1R_2)/(R_1 + R_2)', 'coefficient', 'efficiently']) {
      expect(heavy).toContain(s)
    }
    // Table cell borders are not fraction bars.
    const finance = (await fixturePages('finance-report')).join(' ')
    expect(finance).not.toContain(')/(')
    expect(finance).toContain('Gross profit')
  })
})

describe('isLowConfidence and charFidelity', () => {
  it('flags lost glyphs and near-empty scans, never a blank or figure-only page (v1.7)', () => {
    expect(isLowConfidence('')).toBe(false)
    expect(isLowConfidence('To my sons, my best teachers.')).toBe(false)
    expect(isLowConfidence('', true)).toBe(true)
    expect(isLowConfidence('A normal page of text that has more than forty letters in it.', true)).toBe(false)
    expect(isLowConfidence('A normal page of text that has more than forty letters in it.')).toBe(false)
    expect(isLowConfidence('क\0\0 ख\0 ग\0 घ\0 '.repeat(10))).toBe(true)
  })

  it('is 1 for a match, ignores whitespace runs, and counts edits against the source', () => {
    expect(charFidelity('a  b\nc', 'a b c')).toBe(1)
    expect(charFidelity('(1.08) 3', '(1.08)^3')).toBeCloseTo(1 - 1 / 8)
    expect(charFidelity('', 'abc')).toBe(0)
  })
})

describe('searchForm (v1.5.1)', () => {
  it('maps rebuilt notation and plain typing to one form', () => {
    expect(searchForm('A = P(1 + (r)/(100))^n')).toBe(searchForm('A = P(1 + r/100)^n'))
    expect(searchForm('2x² − 7x + 3 = 0')).toBe('2x^2 - 7x + 3 = 0')
    expect(searchForm('x = ½')).toBe('x = 1/2')
    expect(searchForm('12000 × 1.08')).toBe(searchForm('12000*1.08'))
    expect(searchForm('12000 x 1.08')).toBe('12000 × 1.08')
    expect(searchForm('C₆H₁₂O₆')).toBe('C6H12O6')
    expect(searchForm('C_6H_12O_6')).toBe('C6H12O6')
    expect(searchForm('proﬁt')).toBe('profit')
  })

  it('leaves variables, multi-token fractions and plain prose alone, and is idempotent', () => {
    expect(searchForm('2x + 3')).toBe('2x + 3')
    expect(searchForm('(7 ± 5)/(4)')).toBe('(7 ± 5)/4')
    expect(searchForm('What powers  the cell?')).toBe('What powers the cell?')
    const once = searchForm('A = 12000 × (1 + (8)/(100))^3, x² = ½')
    expect(searchForm(once)).toBe(once)
  })
})
