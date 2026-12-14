// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PrintView } from '../components/PrintView'
import { exportFileName, exportMarkdown, exportPage, exportSent, unitHeading, type ExportData } from './exportConversation'
import { makeTurn } from './historyFixtures'

// pdf.js needs a browser; nothing here draws a page.
vi.mock('./pageView', () => ({}))
vi.mock('./ingest', () => ({}))

const sentRow = {
  id: 'e1', host: 'worker.example', finalHost: null, upstream: 'gemini', outcome: 'ok', httpStatus: 200,
  categories: ['question', 'passage-text'], counts: { 'passage-text': 2 }, passageChars: 3210, passagePages: 2,
} as never

const data: ExportData = {
  title: 'Derivatives: f′(2)?',
  date: new Date('2026-12-14T12:00:00Z'),
  documents: ['math.pdf'],
  turns: [
    {
      turn: makeTurn({ id: 'a', status: 'local', instantUnitId: 'u', question: 'Find f′(2) − π for f(x) = x + 1/x', answer: null }),
      status: 'Answered from your notes',
      answer: null,
      figures: [{ caption: '3. Use the definition · math.pdf · p. 20 (PDF 26)', place: 'math.pdf, p. 20 (PDF page 26)', bitmap: null, why: "its PDF isn't kept on this device" }],
      sources: ['math.pdf · p. 20 (PDF 26) · 3. Use the definition'],
      sent: [],
    },
    {
      turn: makeTurn({ id: 'b', question: '¿Qué es la derivada?', provenance: [{ kind: 'notes', hasAi: true }, { kind: 'ai', hasAi: true }, { kind: 'uncited', hasAi: false }, { kind: 'notes', hasAi: false }] }),
      status: 'Partly from your notes, partly AI',
      answer: 'A limit $f^\\prime(2)$ (Doc 1, page 2). <ai>It is a slope.</ai>\n\n<ai>General words.</ai>\n\nMore words.\n\nEnd (Doc 1, page 2).',
      figures: [],
      sources: [],
      sent: exportSent({ egress: [sentRow] }),
    },
  ],
}

describe('exportMarkdown', () => {
  const md = exportMarkdown(data)
  it('keeps the questions, LaTeX and placeholders, and marks each AI block once', () => {
    expect(md).toContain('Find f′(2) − π for f(x) = x + 1/x')
    expect(md).toContain('¿Qué es la derivada?')
    expect(md).toContain('$f^\\prime(2)$')
    expect(md).toContain('[Figure: math.pdf, p. 20 (PDF page 26)]')
    expect(md).toContain('[Written by AI: It is a slope.]')
    expect(md).toContain('\n\n> **Written by AI**\n>\n> General words.\n>\n> More words.\n\nEnd')
    expect(md).not.toMatch(/<\/?ai>|score/)
  })
  it('ends with what was sent, per question', () => {
    expect(md.trimEnd().split('\n').slice(-2)).toEqual([
      '- Question 1: nothing',
      '- Question 2: your question, 2 passages from 2 pages of your documents (3,210 characters), to generativelanguage.googleapis.com (OK)',
    ])
  })
})

describe('PrintView', () => {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(createElement(PrintView, { data, onDone: () => {} }))
  it('puts each figure, or why it is missing, under its own question', () => {
    const turns = [...host.querySelectorAll('[data-print-turn]')]
    expect(turns).toHaveLength(2)
    expect(turns[0].querySelector('[data-print-missing]')?.textContent).toContain("not included, because its PDF isn't kept on this device")
    expect(turns[1].querySelector('[data-print-missing], [data-print-figure]')).toBeNull()
    expect(turns[0].querySelector('h2')?.textContent).toBe('1. Find f′(2) − π for f(x) = x + 1/x')
  })
  it('marks AI text as on screen and sets maths as MathML', () => {
    expect(host.querySelectorAll('[data-ai-chip]')).toHaveLength(1)
    expect(host.querySelector('math')).not.toBeNull()
    expect(host.innerHTML).not.toMatch(/&lt;\/?ai|style=/)
  })
})

it('names pages and files', () => {
  expect(unitHeading({ kind: 'problem', number: '3', section: 'derivatives', title: '3. Find f^(′)(2)' })).toBe('Problem 3 · Derivatives')
  expect(unitHeading({ kind: 'question', number: '1', title: 'Q1. Describe about Data Cube Aggregation.' })).toBe('Q1. Describe about Data Cube Aggregation.')
  const labels = Array.from({ length: 26 }, (_, i) => (i === 25 ? '20' : null))
  expect(exportPage(26, labels)).toBe('p. 20 (PDF 26)')
  expect(exportPage(3, undefined)).toBe('p. 3')
  expect(exportFileName('What is f′(2)? / हिन्दी')).toBe('What-is-f-2-हिन्दी')
  expect(exportFileName('???')).toBe('pocketrag-conversation')
})
