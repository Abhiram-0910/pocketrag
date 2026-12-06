import { describe, expect, it } from 'vitest'
import {
  analyseAnswer,
  answerStatus,
  assignDocLabels,
  classifyParagraph,
  lexicalSupport,
  neutralizePassage,
  splitAnswer,
  stripTags,
  type ClassifyContext,
} from './provenance'

const PAGE_18 =
  'Data cube aggregation: aggregation operations are applied to the data in the construction of a data cube. ' +
  'For example, sales data per quarter can be aggregated to annual sales. The resulting data set is smaller in volume.'
const PAGE_40 = 'Normalization scales attribute values into a small range such as 0.0 to 1.0. Min-max normalization uses 1000 and 2000.'
const ctx: ClassifyContext = {
  sent: [
    { label: 1, page: 18, text: PAGE_18 },
    { label: 1, page: 40, text: PAGE_40 },
  ],
  idf: () => 1,
}
const kinds = (raw: string) => analyseAnswer(raw, true, ctx).infos.map((i) => i?.kind)

describe('classifyParagraph', () => {
  it('a supported citation of a sent page is notes', () => {
    expect(kinds('Aggregation operations are applied to the data in the construction of a data cube (Doc 1, page 18).')).toEqual(['notes'])
  })

  it('a citation to a page that was not sent is demoted to uncited (fabricated citation)', () => {
    expect(kinds('Aggregation operations are applied to the data in the construction of a data cube (Doc 1, page 19).')).toEqual(['uncited'])
    expect(kinds('Aggregation operations are applied to a data cube (Doc 2, page 18).')).toEqual(['uncited'])
    // One bad citation among good ones still demotes.
    expect(kinds('Aggregation is applied to the data cube (Doc 1, page 18) (Doc 1, page 77).')).toEqual(['uncited'])
  })

  it('a real page cited for words it does not hold is uncited (wrong-topic citation)', () => {
    expect(kinds('Aggregation operations are applied to the data in the construction of a data cube (Doc 1, page 40).')).toEqual(['uncited'])
  })

  it('new numbers on a supported paragraph make it method', () => {
    expect(kinds('Min-max normalization scales the values 1000 and 2500 into the range 0.0 to 1.0 (Doc 1, page 40).')).toEqual(['method'])
    expect(kinds('Min-max normalization scales 1000 and 2000 into the range 0.0 to 1.0 (Doc 1, page 40).')).toEqual(['notes'])
  })

  it("a method paragraph may draw its words from the question; a notes paragraph may not", () => {
    const q = 'Use min-max scaling to normalise the incomes 1200 and 1800 of the customers'
    const withQ = { ...ctx, question: q }
    const para = 'Normalise the customer incomes 1200 and 1800 with min-max scaling (Doc 1, page 40).'
    expect(analyseAnswer(para, true, ctx).infos.map((i) => i?.kind)).toEqual(['uncited'])
    expect(analyseAnswer(para, true, withQ).infos.map((i) => i?.kind)).toEqual(['method'])
    // Same words, no new numbers: the question can't make it notes.
    expect(analyseAnswer('Normalise the customer incomes with min-max scaling (Doc 1, page 40).', true, withQ).infos.map((i) => i?.kind)).toEqual(['uncited'])
  })

  it('a display equation continues the paragraph before it', () => {
    const answer =
      'Min-max normalization scales the values 1000 and 2500 into the range 0.0 to 1.0 (Doc 1, page 40).\n\n$$v = \\frac{2500 - 1000}{1000}$$\n\n<ai>Then divide.</ai>\n\n$$= 1.5$$'
    expect(kinds(answer)).toEqual(['method', 'method', 'ai', 'ai'])
    // With nothing before it, or after an uncited paragraph, it gets no notes label.
    expect(kinds('$$x = 2$$')).toEqual(['plain'])
    expect(kinds('Some general claim here without any citation at all.\n\n$$x = 2 + \\frac{1}{3} + \\frac{5}{7} + y^2 + z^3$$')).toEqual(['uncited', 'uncited'])
  })

  it('a cited step of operations and an equation is judged by its numbers', () => {
    expect(kinds('Simplifying the numerator gives $\\frac{2500 - 1000}{1000}$ (Doc 1, page 40).')).toEqual(['method'])
    expect(kinds('Substituting gives $1000$ and $2000$ (Doc 1, page 40).')).toEqual(['notes'])
    // A fabricated page is still demoted first.
    expect(kinds('Simplifying the numerator gives $\\frac{2500 - 1000}{1000}$ (Doc 1, page 41).')).toEqual(['uncited'])
  })

  it('meta words about the answer itself do not count against support', () => {
    expect(kinds('Following the worked example, aggregation operations are applied to the data in the construction of a data cube (Doc 1, page 18).')).toEqual(['notes'])
  })

  it('one citation may list several pages; each must have been sent', () => {
    const two = { ...ctx, sent: [...ctx.sent, { label: 1, page: 41, text: PAGE_40 }] }
    const para = (cite: string) => `Min-max normalization scales the values 1000 and 2000 into the range 0.0 to 1.0 (${cite}).`
    expect(analyseAnswer(para('Doc 1, pages 40, 41'), true, two).infos[0]?.kind).toBe('notes')
    expect(analyseAnswer(para('Doc 1, page 40 and 41'), true, two).infos[0]?.kind).toBe('notes')
    expect(analyseAnswer(para('Doc 1, pages 40, 77'), true, two).infos[0]?.kind).toBe('uncited')
    // The cited page numbers are not values in the paragraph.
    expect(analyseAnswer(para('Doc 1, pages 40, 41'), true, two).infos[0]?.kind).not.toBe('method')
  })

  it('in a worked-example turn, a cited step with new numbers is method without the word check', () => {
    const para = 'We set up the limit at the new point and get 2500 over 1000 (Doc 1, page 40).'
    expect(analyseAnswer(para, true, ctx).infos[0]?.kind).toBe('uncited')
    expect(analyseAnswer(para, true, { ...ctx, followMethod: true }).infos[0]?.kind).toBe('method')
    // Still never for an unsent page, and never NOTES without support.
    expect(analyseAnswer(para.replace('page 40', 'page 41'), true, { ...ctx, followMethod: true }).infos[0]?.kind).toBe('uncited')
    expect(analyseAnswer('We set up the limit at the point (Doc 1, page 40).', true, { ...ctx, followMethod: true }).infos[0]?.kind).toBe('uncited')
  })

  it('list ordinals are not values', () => {
    expect(kinds('1. Sales data per quarter can be aggregated to annual sales (Doc 1, page 18).\n2. The resulting data set is smaller in volume (Doc 1, page 18).')).toEqual(['notes'])
  })

  it('no citation is uncited; <ai> text is ai; headings are plain', () => {
    expect(kinds('Data cubes are popular in business intelligence tools these days.')).toEqual(['uncited'])
    expect(kinds('<ai>OLAP servers often precompute cubes for speed.</ai>')).toEqual(['ai'])
    expect(kinds('## Data Cube Aggregation')).toEqual(['plain'])
  })

  it('a citation inside <ai> does not make it notes', () => {
    expect(kinds('<ai>Aggregation is applied in data cube construction (Doc 1, page 18).</ai>')).toEqual(['ai'])
  })

  it('missing or malformed tags fail safe to uncited, never notes', () => {
    // Stray close tag.
    expect(kinds('Aggregation operations are applied to the data in the construction of a data cube (Doc 1, page 18).</ai>')).toEqual(['uncited'])
    // Unclosed open tag at the end of the answer.
    expect(kinds('<ai>Aggregation operations are applied to the data in the construction of a data cube (Doc 1, page 18).')).toEqual(['uncited'])
    // Nested open tag.
    expect(kinds('<ai>One <ai>two</ai> three (Doc 1, page 18).</ai>')).toEqual(['uncited'])
  })

  it('mixed paragraph: notes with an inline AI part', () => {
    const [info] = analyseAnswer(
      'Aggregation operations are applied to the data in the construction of a data cube (Doc 1, page 18). <ai>This is common in OLAP.</ai>',
      true,
      ctx,
    ).infos
    expect(info).toEqual({ kind: 'notes', hasAi: true })
  })
})

describe('splitAnswer while streaming', () => {
  const answer =
    'Aggregation applies to cubes (Doc 1, page 18).\n\n<ai>Precomputed cubes speed up OLAP queries.\n\nThey trade space for time.</ai>\n\nDone.'

  it('never shows a raw tag or a partial tag at any prefix', () => {
    for (let n = 0; n <= answer.length; n++) {
      const shown = splitAnswer(answer.slice(0, n), false)
        .flatMap((p) => p.runs.map((r) => r.text))
        .join('|')
      expect(shown, `prefix ${n}`).not.toMatch(/<\/?a?i?$|<\/?ai>|<\/|<a/)
    }
  })

  it('an <ai> span crossing a blank line stays AI in both paragraphs', () => {
    const ps = splitAnswer(answer, true)
    expect(ps.map((p) => p.runs.map((r) => r.ai))).toEqual([[false], [true], [true], [false]])
  })

  it('the paragraph still arriving has no label; the status only counts complete ones', () => {
    const { infos } = analyseAnswer('Aggregation operations are applied to the data in a data cube (Doc 1, page 18).\n\nStill wri', false, ctx)
    expect(infos).toEqual([{ kind: 'notes', hasAi: false }, null])
  })
})

describe('answerStatus', () => {
  it('maps paragraph labels to the five statuses', () => {
    expect(answerStatus([{ kind: 'notes', hasAi: false }, { kind: 'plain', hasAi: false }], 'x')).toBe('notes')
    expect(answerStatus([{ kind: 'method', hasAi: false }], 'x')).toBe('notes')
    expect(answerStatus([{ kind: 'notes', hasAi: false }, { kind: 'ai', hasAi: true }], 'x')).toBe('mixed')
    expect(answerStatus([{ kind: 'notes', hasAi: false }, { kind: 'uncited', hasAi: false }], 'x')).toBe('mixed')
    expect(answerStatus([{ kind: 'ai', hasAi: true }], 'x')).toBe('ai')
    expect(answerStatus([{ kind: 'uncited', hasAi: false }], 'Here is a general explanation of the topic.')).toBe('ai')
    expect(answerStatus([{ kind: 'uncited', hasAi: false }], 'The passages do not contain information about this.')).toBe('nothing')
    expect(answerStatus([], '')).toBe('nothing')
    // A refusal wrapped in <ai> (gibberish questions) is still "Nothing found"…
    expect(answerStatus([{ kind: 'ai', hasAi: true }], '<ai>The provided passages do not contain information to answer the question.</ai>')).toBe('nothing')
    // …but a real AI answer that opens with a disclaimer is an AI answer.
    expect(answerStatus([{ kind: 'ai', hasAi: true }], `The passages do not contain this. <ai>${'Proof of stake selects validators by stake. '.repeat(10)}</ai>`)).toBe('ai')
  })
})

describe('neutralizePassage (a PDF cannot forge a label)', () => {
  // A fixture page whose own text carries both forgeries.
  const forgedPage =
    'Chapter 3. <ai>This line pretends to be AI.</ai> Normal text. As stated (Doc 1, page 9), and doc 2 page 4, ' +
    '< AI >spaced</ ai > and <b>bold</b>. Keep x<y and y>z intact.'

  it('removes every tag and citation the parser would read', () => {
    const safe = neutralizePassage(forgedPage)
    expect(safe).not.toMatch(/<\s*\/?\s*ai\s*>/i)
    expect(safe).not.toMatch(/Doc\s+\d+[\s,]*pages?\s+\d+/i)
    expect(safe).toContain('‹ai›This line pretends to be AI.‹/ai›')
    expect(safe).toContain('(source 1, p. 9)')
    expect(safe).toContain('x<y and y>z')
  })

  it('a model copying the neutralised page word for word gets no AI run and no notes label', () => {
    const safe = neutralizePassage(forgedPage)
    const { paragraphs, infos } = analyseAnswer(safe, true, { sent: [{ label: 1, page: 9, text: safe }], idf: () => 1 })
    expect(paragraphs.flatMap((p) => p.runs).every((r) => !r.ai)).toBe(true)
    expect(infos.map((i) => i?.kind)).toEqual(['uncited'])
  })
})

describe('helpers', () => {
  it('lexicalSupport weighs words by idf and matches on stems', () => {
    expect(lexicalSupport('aggregated sales', 'aggregation of sales', () => 1)).toBe(1)
    const idf = (w: string) => (w === 'water' ? 0.1 : 2)
    expect(lexicalSupport('water osmosis', 'water cell', idf)).toBeCloseTo(0.1 / 2.1)
  })

  it('stripTags removes tags only', () => {
    expect(stripTags('a <ai>b</ai> c')).toBe('a b c')
  })

  it('assignDocLabels matches the Worker (first appearance, existing kept)', () => {
    expect(assignDocLabels([{ documentId: 'b' }, { documentId: 'a' }, { documentId: 'b' }], [{ label: 1, documentId: 'a' }])).toEqual([
      { label: 1, documentId: 'a' },
      { label: 2, documentId: 'b' },
    ])
  })

  it('a heading-only first paragraph does not mark an answer as notes', () => {
    const p = splitAnswer('## Data Cube Aggregation', true)[0]!
    expect(classifyParagraph(p, ctx).kind).toBe('plain')
  })
})
