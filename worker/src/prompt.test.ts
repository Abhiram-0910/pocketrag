import { describe, expect, it } from 'vitest'
import { buildPrompt } from './prompt'

describe('buildPrompt', () => {
  it('labels each passage with its Doc number and page', () => {
    const prompt = buildPrompt(
      'What powers the cell?',
      [
        { text: 'The mitochondrion is the powerhouse of the cell.', page: 1, score: 0.9, documentId: 'a' },
        { text: 'Kneading develops gluten.', page: 2, score: 0.5, documentId: 'b' },
      ],
      new Map([
        ['a', 1],
        ['b', 2],
      ]),
    )

    expect(prompt).toContain('What powers the cell?')
    expect(prompt).toContain('[Doc 1, Page 1]')
    expect(prompt).toContain('The mitochondrion is the powerhouse of the cell.')
    expect(prompt).toContain('[Doc 2, Page 2]')
    expect(prompt).toContain('Kneading develops gluten.')
  })

  it('instructs the model to stick to the passages and cite the document and page', () => {
    const prompt = buildPrompt('q', [{ text: 't', page: 1, score: 1, documentId: 'a' }], new Map([['a', 1]]))
    expect(prompt).toMatch(/only.*passages/i)
    expect(prompt).toMatch(/cite/i)
    expect(prompt).toContain('(Doc N, page M)')
    expect(prompt).toMatch(/do not use outside knowledge/i)
  })

  it('instructs the model to admit when the passages are insufficient', () => {
    const prompt = buildPrompt('q', [{ text: 't', page: 1, score: 1, documentId: 'a' }], new Map([['a', 1]]))
    expect(prompt).toMatch(/say so explicitly/i)
  })

  it('produces byte-identical output when history is empty or omitted (regression)', () => {
    const chunks = [{ text: 't', page: 1, score: 1, documentId: 'a' }]
    const labelOf = new Map([['a', 1]])
    const withoutParam = buildPrompt('q', chunks, labelOf)
    const withEmptyArray = buildPrompt('q', chunks, labelOf, [])
    expect(withoutParam).toBe(withEmptyArray)
    expect(withoutParam).not.toContain('Conversation so far')
  })

  it('interpolates a conversation-so-far section when history is given', () => {
    const prompt = buildPrompt(
      'What page is that on?',
      [{ text: 't', page: 1, score: 1, documentId: 'a' }],
      new Map([['a', 1]]),
      [{ question: 'What is the mitochondrion?', answer: 'The powerhouse of the cell (Doc 1, page 1).' }],
    )
    expect(prompt).toContain('Conversation so far')
    expect(prompt).toContain('Q: What is the mitochondrion?')
    expect(prompt).toContain('A: The powerhouse of the cell (Doc 1, page 1).')
  })

  it('instructs the model not to cite from the conversation history', () => {
    const prompt = buildPrompt(
      'q',
      [{ text: 't', page: 1, score: 1, documentId: 'a' }],
      new Map([['a', 1]]),
      [{ question: 'prior q', answer: 'prior a' }],
    )
    expect(prompt).toMatch(/do not cite from this, only from passages below/i)
  })

  it('places the conversation section before the Passages section', () => {
    const prompt = buildPrompt(
      'q',
      [{ text: 't', page: 1, score: 1, documentId: 'a' }],
      new Map([['a', 1]]),
      [{ question: 'prior q', answer: 'prior a' }],
    )
    expect(prompt.indexOf('Conversation so far')).toBeLessThan(prompt.indexOf('Passages:'))
  })

  it('renders multiple history turns in order', () => {
    const prompt = buildPrompt(
      'q',
      [{ text: 't', page: 1, score: 1, documentId: 'a' }],
      new Map([['a', 1]]),
      [
        { question: 'first q', answer: 'first a' },
        { question: 'second q', answer: 'second a' },
      ],
    )
    expect(prompt.indexOf('Q: first q')).toBeLessThan(prompt.indexOf('Q: second q'))
  })

  describe('image (Milestone 10 Phase B)', () => {
    const chunks = [{ text: 'The mitochondrion is the powerhouse of the cell.', page: 1, score: 0.9, documentId: 'doc-1' }]
    const labelOf = new Map([['doc-1', 1]])

    it('says "ONLY the passages" with no image mention when hasImage is omitted', () => {
      const prompt = buildPrompt('What is the mitochondrion?', chunks, labelOf)
      expect(prompt).toContain('Answer using only information found in the passages.')
      expect(prompt).not.toContain('attached image')
    })

    it('says "ONLY the passages" with no image mention when hasImage is explicitly false', () => {
      const prompt = buildPrompt('q', chunks, labelOf, [], false)
      expect(prompt).toContain('Answer using only information found in the passages.')
      expect(prompt).not.toContain('attached image')
    })

    it('acknowledges the attached image in every instruction sentence when hasImage is true', () => {
      const prompt = buildPrompt('What color is the bar?', chunks, labelOf, [], true)
      expect(prompt).toContain('An image of the most relevant page has also been attached')
      expect(prompt).toContain('Answer using only information found in the passages and the attached image.')
      expect(prompt).toContain('If a claim comes from the attached image, cite the page it was rendered from')
      expect(prompt).toContain('If the passages and the attached image do not contain enough information to answer')
    })

    it('never mentions the image in the citation or not-enough-information rules when hasImage is false', () => {
      const prompt = buildPrompt('q', chunks, labelOf)
      expect(prompt).not.toContain('If a claim comes from the attached image')
      expect(prompt).toContain('If the passages do not contain enough information to answer')
    })
  })

  describe('enableWebSearch (Milestone 12, Gemini-native grounding)', () => {
    const chunks = [{ text: 'The mitochondrion is the powerhouse of the cell.', page: 1, score: 0.9, documentId: 'doc-1' }]
    const labelOf = new Map([['doc-1', 1]])

    it('produces byte-identical output when enableWebSearch is false or omitted (regression)', () => {
      const withoutParam = buildPrompt('q', chunks, labelOf)
      const withExplicitFalse = buildPrompt('q', chunks, labelOf, [], false, false)
      expect(withoutParam).toBe(withExplicitFalse)
    })

    it('widens the source rule to include live web search results when enabled, resolving the "ONLY the passages" contradiction with granting the search tool', () => {
      const prompt = buildPrompt('q', chunks, labelOf, [], false, true)
      expect(prompt).toContain('Answer using only information found in the passages and the results of a live web search.')
      expect(prompt).toContain('If the passages and the results of a live web search do not contain enough information to answer')
    })

    it('does not mention web search anywhere when disabled', () => {
      const prompt = buildPrompt('q', chunks, labelOf)
      expect(prompt).not.toContain('web search')
    })

    it('combines passages, image, and web search into a single three-way source rule ("A, B, and C")', () => {
      const prompt = buildPrompt('q', chunks, labelOf, [], true, true)
      expect(prompt).toContain(
        'Answer using only information found in the passages, the attached image, and the results of a live web search.',
      )
    })

    it('adds no new prompt section — no separate "Web results" block, unlike the old (reverted) Brave-search-era design', () => {
      const prompt = buildPrompt('q', chunks, labelOf, [], false, true)
      expect(prompt).not.toContain('Web results:')
      expect(prompt).not.toContain('[Web 1]')
    })

    it('opening sentence stays fixed to "the passages below" regardless of enableWebSearch — only the Rules section varies', () => {
      const prompt = buildPrompt('q', chunks, labelOf, [], false, true)
      expect(prompt).toContain('You are answering a question using ONLY the passages below, extracted from one or more PDF documents.')
    })
  })

  describe('v1.1: answer language and worked-example method', () => {
    const chunks = [{ text: 'Step 1: A = P(1 + r/100)^n', page: 1, score: 0.9, documentId: 'a' }]
    const labelOf = new Map([['a', 1]])
    it("always tells the model to answer in the question's language and quote passages verbatim", () => {
      const prompt = buildPrompt('¿Cómo se forman las nubes?', chunks, labelOf)
      expect(prompt).toContain('Write the answer in the language of the question.')
      expect(prompt).toContain('quote it word for word in its original language')
    })

    it('adds the method rules only with followMethod, next to the unchanged refusal and citation rules', () => {
      const plain = buildPrompt('q', chunks, labelOf)
      const method = buildPrompt('q', chunks, labelOf, [], false, false, true)
      expect(plain).not.toContain('worked example')
      expect(method).toContain('the worked example in the passages (the problem and its book answer, or the first passage)')
    expect(method).toContain('Put that citation in every paragraph that follows the example')
    expect(method).toContain('These steps follow the passages: never put them inside <ai>…</ai>.')
      expect(method).toContain('SAME method, steps and notation')
      expect(method).toContain('show every step')
      expect(method).toContain('name the steps of the example you followed')
      expect(method).toContain('Never switch to a different method.')
      expect(method).toContain('If the passages contain no worked example of this method, say so')
      for (const rule of ['Do not use outside knowledge', 'Cite both inline for every claim', 'say so explicitly instead of guessing']) {
        expect(method).toContain(rule)
      }
    })
  })
})


describe('buildPrompt — v1.8 flags', () => {
  const chunks = [{ text: 'Data cube aggregation reduces data.', page: 18, score: 1, documentId: 'a' }]
  const labels = new Map([['a', 1]])

  it('without flags keeps the passages-only rules (today\'s behavior)', () => {
    const prompt = buildPrompt('q', chunks, labels)
    expect(prompt).toMatch(/do not use outside knowledge/i)
    expect(prompt).toMatch(/say so explicitly instead of guessing/i)
    expect(prompt).not.toContain('<ai>')
    expect(prompt).not.toMatch(/cover every part/i)
  })

  it('allowGeneral: passages first and cited, general knowledge wrapped in <ai>, no refusing self-contained questions', () => {
    const prompt = buildPrompt('q', chunks, labels, [], false, false, false, { allowGeneral: true })
    expect(prompt).not.toMatch(/do not use outside knowledge/i)
    expect(prompt).toMatch(/first/)
    expect(prompt).toContain('(Doc N, page M)')
    expect(prompt).toContain('<ai>…</ai>')
    expect(prompt).toMatch(/Never put a citation inside <ai>/)
    expect(prompt).toMatch(/give every paragraph that uses a passage its own citation/)
    // With followMethod: no refusing when the book shows only the final answer.
    const method = buildPrompt('q', chunks, labels, [], false, false, true, { allowGeneral: true })
    expect(method).not.toMatch(/say so instead of solving it another way/)
    expect(method).toMatch(/use the approach the problem names/)
    expect(buildPrompt('q', chunks, labels, [], false, false, true)).toMatch(/say so instead of solving it another way/)
    expect(prompt).toMatch(/every value the question needs is given in the question itself, solve it; never refuse/i)
    expect(prompt).toMatch(/Applying a method, formula or steps shown in a passage to the question's own values counts as using the passages/)
  })

  it('wholeUnit: cover every part in the notes\' order and headings, without condensing', () => {
    const prompt = buildPrompt('q', chunks, labels, [], false, false, false, { wholeUnit: true })
    expect(prompt).toMatch(/Cover EVERY part/)
    expect(prompt).toMatch(/definitions, lists, steps, operations, advantages/)
    expect(prompt).toMatch(/notes' own order/)
    expect(prompt).toMatch(/Use every heading that appears in it, word for word and in the same order/)
    expect(prompt).toMatch(/including an opening heading such as "Introduction"/)
    expect(prompt).toMatch(/Do not condense/)
  })

  it('asks for Markdown and LaTeX maths in every prompt', () => {
    for (const flags of [{}, { allowGeneral: true }]) {
      expect(buildPrompt('q', chunks, labels, [], false, false, false, flags)).toMatch(/LaTeX between \$…\$/)
    }
  })

  it('verify: an independent solve ending in FINAL, no history and no citation rules', () => {
    const prompt = buildPrompt('Problem 9', chunks, labels, [{ question: 'old', answer: 'older' }], false, false, false, { verify: true })
    expect(prompt).toContain('FINAL: <the final value only>')
    expect(prompt).toContain('[Doc 1, Page 18]')
    expect(prompt).toContain('Task: Problem 9')
    expect(prompt).not.toContain('older')
    expect(prompt).not.toContain('(Doc N, page M)')
  })
})
