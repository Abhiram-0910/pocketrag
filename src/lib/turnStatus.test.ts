import { describe, expect, it } from 'vitest'
import type { UnitRecord } from './db'
import { makeTurn } from './historyFixtures'
import { analyseAnswer, splitAnswer } from './provenance'
import { aiBlocks, METHOD_STATUS, notesBackedText, shownUnits, statusLine } from './turnStatus'
import type { UnitContext } from './units'

const unit = (id: string, startPage: number, endPage = startPage, more: Partial<UnitRecord> = {}): UnitRecord => ({
  id, documentId: 'doc-a', title: id, kind: 'question', startPage, endPage, pageLabels: [], regions: [], parts: [], captions: [], figures: [], headings: [], ...more,
})
const ctx = (units: UnitRecord[], more: Partial<UnitContext> = {}): UnitContext => ({
  hits: units.map((u) => ({ unit: u })) as unknown as UnitContext['hits'], linked: new Map(), hop: null, ...more,
})

// Both seen on production (v1.9.0), ids.pdf: "What are the typical steps of data preprocessing?"
const PREPROCESSING =
  '<ai>The typical steps of data preprocessing are:</ai>\n\n' +
  '* <ai>**Data Cleaning**: fixing missing or noisy values.</ai>\n' +
  '* <ai>**Data Integration**: combining sources.</ai>\n' +
  '* <ai>**Data Reduction**: a smaller representation.</ai>\n' +
  '* <ai>**Data Transformation**: scaling and encoding.</ai>'

describe('v1.9.0 label regressions', () => {
  it('a list whose items are all <ai> text is AI, though its bullets sit outside the tags', () => {
    const { infos, status } = analyseAnswer(PREPROCESSING, true, { sent: [], idf: () => 1 })
    expect(infos.map((i) => i?.kind)).toEqual(['ai', 'ai'])
    expect(status).toBe('ai')
    expect(aiBlocks(infos)).toEqual([true, true])
  })
  it('numbered markers and emphasis marks count as markers; words and other digits do not', () => {
    const only = (raw: string) => splitAnswer(raw, true)[0].runs.every((r) => r.ai)
    expect(only('1. <ai>One.</ai>\n2) <ai>Two.</ai>')).toBe(true)
    expect(only('- **<ai>One</ai>**: <ai>more</ai>')).toBe(true)
    expect(only('- Cleaning: <ai>more</ai>')).toBe(false)
    expect(only('- 42 <ai>more</ai>')).toBe(false)
  })
  it('no unit card above an AI-only answer, whatever ranked first', () => {
    const turn = makeTurn({ answer: PREPROCESSING, provenance: [{ kind: 'ai', hasAi: true }, { kind: 'ai', hasAi: true }] })
    expect(shownUnits(ctx([unit('fill-in-the-blanks', 1)]), turn)).toBeNull()
  })
})

describe('shownUnits', () => {
  const notes = (answer: string) => makeTurn({ answer, provenance: [{ kind: 'notes', hasAi: false }] })
  it('skips to the unit the answer cites', () => {
    expect(shownUnits(ctx([unit('a', 1), unit('b', 5, 6)]), notes('x (Doc 1, page 6)'))?.hits.map((h) => h.unit?.id)).toEqual(['b'])
  })
  it('a citation in an uncited or AI paragraph does not bring a card', () => {
    const turn = makeTurn({ answer: 'x (Doc 1, page 1)', provenance: [{ kind: 'uncited', hasAi: false }] })
    expect(shownUnits(ctx([unit('a', 1)]), turn)).toBeNull()
    expect(notesBackedText(turn)).toBe('')
  })
  it('citing the linked solution shows the problem with it', () => {
    const sol = unit('s', 9, 9, { kind: 'solution', linkedUnitId: 'p' })
    const c = ctx([unit('p', 1, 1, { linkedUnitId: 's' })], { linked: new Map([['s', sol]]) })
    expect(shownUnits(c, notes('x (Doc 1, page 9)'))?.hits[0].unit?.id).toBe('p')
  })
  it('an unlinked possible solution shows only when itself cited', () => {
    const hop = unit('h', 9, 9, { kind: 'solution' })
    expect(shownUnits(ctx([unit('p', 1)], { hop }), notes('x (Doc 1, page 1)'))?.hop).toBeNull()
    expect(shownUnits(ctx([unit('p', 1)], { hop }), notes('x (Doc 1, page 9)'))?.hits[0].unit?.id).toBe('h')
  })
  it('instant and This device only turns keep their match', () => {
    const c = ctx([unit('a', 1)])
    expect(shownUnits(c, makeTurn({ instantUnitId: 'a', answer: null }))).toBe(c)
    expect(shownUnits(c, makeTurn({ status: 'local', answer: null }))).toBe(c)
  })
})

describe('statusLine', () => {
  it("says the notes' method, the reader's numbers", () => {
    expect(statusLine('notes', [{ kind: 'method', hasAi: false }])).toBe(METHOD_STATUS)
    expect(statusLine('mixed', [{ kind: 'method', hasAi: false }, { kind: 'ai', hasAi: true }])).toBe(`${METHOD_STATUS}, partly AI`)
  })
})
