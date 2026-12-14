import { describe, expect, it } from 'vitest'
import type { UnitRecord } from './db'
import { suggestionOf, trySuggestions } from './tryAsking'

const unit = (title: string, over: Partial<UnitRecord> = {}): UnitRecord => ({
  id: title, documentId: 'd', title, kind: 'section', startPage: 1, endPage: 1, pageLabels: [], regions: [], captions: [], figures: [], headings: [],
  parts: [{ page: 1, text: `${title} ${'body text '.repeat(20)}` }], ...over,
})
const problem = (text: string) => unit(text, { kind: 'problem', parts: [{ page: 1, text }] })

describe('suggestionOf', () => {
  it('offers a question by its title and a problem by its statement, without the marker', () => {
    expect(suggestionOf(unit('Q1. Describe about Data Cube Aggregation.', { kind: 'question' }))?.text).toBe('Describe about Data Cube Aggregation.')
    expect(suggestionOf(problem('4. Express the polar equation r = cos 2 θ in rectangular coordinates.'))?.text).toBe('Express the polar equation r = cos 2 θ in rectangular coordinates.')
  })
  it.each([
    ['a question cut off at the line end', unit('Q3. Explain functions in R. Discuss nested functions, recursion, and', { kind: 'question' })],
    ['maths spelt out by the rebuild', problem("3. Find f^(′)(2) for f ( x ) = x + (1)/(x) .")],
    ['a statement, not a question', problem('7. Horizontal Asymptote. The line y = a is called a horizontal asymptote.')],
    ['a solution', unit('3. The area is 32.', { kind: 'solution' })],
    ['contents', unit('Contents', { kind: 'toc' })],
    ['a heading over nothing', unit('UNIT – III', { parts: [{ page: 1, text: 'UNIT – III' }] })],
    ['letters that came apart', unit('प्र का श सं  े षण')],
    ['front matter', unit('Preface')],
  ])('leaves out %s', (_, u) => expect(suggestionOf(u)).toBeNull())
})

describe('trySuggestions', () => {
  it('takes at most four, in turn from each document, questions before headings', () => {
    const a = ['One topic', 'Two topic', 'Three topic', 'Four topic', 'Five topic'].map((t) => unit(t))
    const b = [unit('A heading'), unit('Q2. What is a factor?', { kind: 'question' })]
    expect(trySuggestions([a, b])).toEqual(['One topic', 'What is a factor?', 'Two topic', 'A heading'])
  })
  it('skips a problem whose root sign closed the unit before', () => {
    expect(trySuggestions([[problem('3. Find the error. √'), problem('4. Estimate the value of 80.'), problem('5. Find the value of 80.')]])).toEqual(['Find the value of 80.'])
  })
})
