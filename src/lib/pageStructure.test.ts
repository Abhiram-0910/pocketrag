import { describe, expect, it } from 'vitest'
import type { Box } from './figures'
import { rebuildPageText } from './mathText'
import { analyzeDocument, buildLines, normaliseSection, pageLabelsFrom, pageName, unitOfRange, type PageGeometry, type StructItem } from './pageStructure'

const item = (str: string, x: number, y: number, size = 12, fontName = 'body', width = str.length * size * 0.5): StructItem => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width,
  height: size,
  fontName,
})

const VIEW: Box = [0, 0, 600, 800]
function page(n: number, items: StructItem[], paths: Box[] = []): PageGeometry {
  return { page: n, view: VIEW, items, paths, images: [], layout: rebuildPageText(items, paths) }
}
/** A paragraph of body lines from y down, 16pt apart. */
const para = (y: number, lines: string[], x = 50) => lines.map((t, i) => item(t, x, y - 16 * i))
const footer = (n: number) => item(String(n), 295, 20, 9)
const header = (t: string) => item(t, 480, 780, 8)

describe('buildLines', () => {
  it('reads a two-column page left column first, then right', () => {
    const left = Array.from({ length: 10 }, (_, i) => item(`left line ${i} with words`, 40, 700 - 16 * i, 12, 'body', 200))
    const right = Array.from({ length: 10 }, (_, i) => item(`right line ${i} with words`, 320, 700 - 16 * i, 12, 'body', 200))
    const lines = buildLines([...right, ...left], VIEW)
    expect(lines.map((l) => l.text)).toEqual([...left.map((i) => i.str), ...right.map((i) => i.str)])
    expect(lines[0].col).toBe(1)
    expect(lines[10].col).toBe(2)
  })

  it('keeps one column when lines cross the middle', () => {
    const lines = buildLines(para(700, ['a long line of text that crosses the whole page width easily', 'another']), VIEW)
    expect(lines.map((l) => l.col)).toEqual([0, 0])
  })

  it('joins a stacked fraction to its line', () => {
    const items = [item('3. f(2) = lim', 100, 400), item('3', 250, 408, 11), item('4', 250, 392, 11), item('.', 262, 400)]
    expect(buildLines(items, VIEW)).toHaveLength(1)
  })
})

describe('analyzeDocument', () => {
  const qDoc = () => [
    page(1, [
      item('Contents', 260, 760, 16),
      item('Q1. Data Cube Aggregation', 50, 700),
      item('18', 530, 700),
      item('Q2. Data Visualization', 50, 680),
      item('20', 530, 680),
      item('Q3. Something else', 50, 660),
      item('22', 530, 660),
      item('Q4. More', 50, 640),
      item('24', 530, 640),
      item('Q5. More again', 50, 620),
      item('26', 530, 620),
      item('Q6. Last one', 50, 600),
      item('28', 530, 600),
      footer(1),
    ]),
    page(2, [
      header('UNIT – V'),
      item('UNIT – V', 250, 740, 17, 'bold'),
      item('Q1. Describe about Data Cube Aggregation.', 60, 700, 12, 'bold'),
      ...para(670, ['Aggregation is a data reduction strategy.', 'It summarises data along dimensions.']),
      item('Example 1: quarterly sales', 50, 620, 12, 'bold'),
      item('Q1', 100, 600),
      item('$224,000', 200, 600),
      footer(2),
    ]),
    page(3, [header('UNIT – V'), ...para(740, ['Cuboids form a lattice.', 'The apex cuboid is the top.']), footer(3)]),
    page(4, [header('UNIT – V'), item('Q2. What is Data Visualization?', 60, 700, 12, 'bold'), ...para(670, ['Visualization shows data.']), footer(4)]),
  ]

  it('builds units from markers across pages, ignoring headers, footers, table cells and the TOC', () => {
    const s = analyzeDocument(qDoc())
    expect(s.tocPages).toEqual([1])
    const titles = s.units.map((u) => `${u.kind}:${u.title}:${u.startPage}-${u.endPage}`)
    expect(titles).toEqual([
      'toc:Contents:1-1',
      'section:UNIT – V:2-2',
      'question:Q1. Describe about Data Cube Aggregation.:2-3',
      'question:Q2. What is Data Visualization?:4-4',
    ])
    const q1 = s.units[2]
    expect(q1.number).toBe('1')
    // "Example 1" inside Q1 stays in Q1; "Q1 $224,000" (a table cell) is no marker.
    expect(q1.headings).toContain('Example 1: quarterly sales')
    expect(q1.parts.map((p) => p.page)).toEqual([2, 3])
    expect(q1.parts[1].text).toBe('Cuboids form a lattice. The apex cuboid is the top.')
    // Running header and page number belong to no unit.
    expect(q1.parts.map((p) => p.text).join(' ')).not.toMatch(/UNIT – V|\b3\b/)
  })

  it('maps characters to units and reads printed labels from the footer', () => {
    const pages = qDoc()
    const s = analyzeDocument(pages)
    const text = pages[2].layout.text
    expect(unitOfRange(s.charUnit[2], 0, text.length)).toBe(2)
    expect(s.pageLabels).toEqual(['1', '2', '3', '4'])
  })

  const book = () => {
    const probs = (sec: string, y: number) => [
      item(sec, 86, y, 17, 'h'),
      item('1. First problem about limits.', 100, y - 30),
      item('2. Second problem about rates.', 100, y - 50),
      item('3. Use the definition of derivative to find f(2).', 100, y - 70),
    ]
    return [
      page(1, [...probs('2.2 Derivatives', 700), ...probs('2.3 Miscellaneous', 500)]),
      page(2, [item('Chapter 6', 100, 700, 25, 'h'), item('Answers, Hints, Solutions', 100, 660, 25, 'h'), ...probs('6.1 Derivatives', 600)]),
      page(3, [item('6.2 Miscellaneous', 86, 700, 17, 'h'), item('1. Answer one.', 100, 670), item('3. 3/4', 100, 650)]),
    ]
  }

  it('links problem N to answer N only in the matching section', () => {
    const s = analyzeDocument(book())
    const find = (title: string) => s.units.findIndex((u) => u.title.startsWith(title))
    const p3 = s.units.findIndex((u) => u.kind === 'problem' && u.number === '3' && u.section === 'derivatives')
    const s3 = s.units.findIndex((u) => u.kind === 'solution' && u.number === '3' && u.section === 'derivatives')
    expect(p3).toBeGreaterThan(-1)
    expect(s3).toBeGreaterThan(-1)
    expect(s.units[p3].linked).toBe(s3)
    expect(s.units[s3].linked).toBe(p3)
    // Miscellaneous problem 2 has no answer 2: no link, never a guess.
    const misc2 = s.units.findIndex((u) => u.kind === 'problem' && u.number === '2' && u.section === 'miscellaneous')
    expect(s.units[misc2].linked).toBeUndefined()
    expect(s.units[find('Chapter 6 Answers')].kind).toBe('section')
  })

  it('links nothing when section counts disagree', () => {
    const pages = book()
    // A second "Derivatives" problem section with no second answer section.
    pages[0] = page(1, [...pages[0].items, item('2.9 Derivatives', 86, 300, 17, 'h'), item('1. Again.', 100, 270)])
    const s = analyzeDocument(pages)
    expect(s.units.filter((u) => u.section === 'derivatives').every((u) => u.linked === undefined)).toBe(true)
  })

  it('takes caption-driven figures with their outside labels, never a heading banner', () => {
    const items = [
      item('Q1. Describe about Data Cube Aggregation.', 60, 760, 12, 'bold'),
      ...para(720, ['Body text before the figure goes here and is long.']),
      item('year', 160, 600, 8, 'label'),
      item('branch', 440, 560, 8, 'label'),
      item('Fig. 2 A data cube for sales', 140, 480, 10, 'cap'),
      ...para(440, ['Body text after the figure.']),
    ]
    // The banner around the Q1 line, and the cube drawing (labels sit outside it).
    const s = analyzeDocument([page(1, items, [[50, 750, 550, 778], [190, 520, 430, 640]])])
    const q1 = s.units.find((u) => u.kind === 'question')
    expect(q1?.figures).toHaveLength(1)
    const [f] = q1?.figures ?? []
    expect(f.caption).toBe('Fig. 2 A data cube for sales')
    expect(f.box[0]).toBeLessThanOrEqual(140) // caption and the "year" label
    expect(f.box[2]).toBeGreaterThanOrEqual(440 + 6 * 4) // the "branch" label
    expect(f.box[3]).toBeLessThan(700) // stops below the body text, above the banner
  })
})

describe('labels and names', () => {
  it('prefers the PDF page labels, else a constant footer offset on ≥3 pages', () => {
    expect(pageLabelsFrom(['i', 'ii', '1'], [[], [], []])).toEqual(['i', 'ii', '1'])
    expect(pageLabelsFrom(null, [[], [1], [2], [3], [99]])).toEqual([null, '1', '2', '3', null])
    expect(pageLabelsFrom(null, [[5], [7], []])).toEqual([null, null, null])
  })

  it('names a page by its printed label when it differs', () => {
    expect(pageName(26, Array.from({ length: 30 }, (_, i) => String(i - 5)))).toBe('p. 20 (PDF page 26)')
    expect(pageName(18, Array.from({ length: 30 }, (_, i) => String(i + 1)))).toBe('page 18')
    expect(pageName(3, undefined)).toBe('page 3')
  })

  it('normalises section titles for pairing', () => {
    expect(normaliseSection('2.2 Derivatives')).toBe('derivatives')
    expect(normaliseSection('Chapter 5 True Or False and Multiple Choice Problems')).toBe('true or false and multiple choice problems')
    expect(normaliseSection('IDS (R22) — Exam Answers')).toBe('ids r22 exam answers')
  })
})
