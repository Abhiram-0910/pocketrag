// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NOT_RETAINED_TEXT } from '../lib/answerCopy'
import { makeTurn } from '../lib/historyFixtures'
import { STATUS_TEXT } from '../lib/provenance'
import { TurnAnswer } from './TurnAnswer'
import { AnswerStatus } from './AnswerStatus'
import { AI_LABEL, turnStatus } from '../lib/turnStatus'

const render = (props: Parameters<typeof TurnAnswer>[0]) => renderToStaticMarkup(createElement(TurnAnswer, props))
const parse = (html: string) => {
  const host = document.createElement('div')
  host.innerHTML = html
  return host
}

describe('TurnAnswer (v1.8 status and labels)', () => {
  it('shows the computed status; notes paragraphs carry no label, an AI block exactly one', () => {
    const turn = makeTurn({
      provenance: [
        { kind: 'notes', hasAi: false },
        { kind: 'notes', hasAi: false },
        { kind: 'ai', hasAi: true },
      ],
    })
    const text = 'From notes (Doc 1, page 2).\n\nMore notes (Doc 1, page 2).\n\n<ai>General knowledge.</ai>'
    const html = render({ turn, text })
    expect(turnStatus(turn, text)).toBe('mixed')
    expect(renderToStaticMarkup(createElement(AnswerStatus, { status: 'mixed' }))).toContain(STATUS_TEXT.mixed)
    const host = parse(html)
    expect(host.querySelectorAll('[data-ai-chip]')).toHaveLength(1)
    expect(host.querySelector('[data-ai-block]')!.textContent).toBe(`${AI_LABEL}General knowledge.`)
    expect(host.querySelector('[data-provenance="notes"]')!.closest('[data-ai-block]')).toBeNull()
    // Raw tags are never shown.
    expect(html).not.toMatch(/&lt;\/?ai&gt;/)
  })

  it('ai, uncited and method paragraphs in a row share one block and one chip; notes text splits blocks', () => {
    const kinds = ['ai', 'uncited', 'method', 'notes', 'ai'] as const
    const host = parse(render({ turn: makeTurn({ provenance: kinds.map((kind) => ({ kind, hasAi: kind === 'ai' })) }), text: '<ai>A.</ai>\n\nB.\n\nC.\n\nD.\n\n<ai>E.</ai>' }))
    expect(host.querySelectorAll('[data-ai-chip]')).toHaveLength(2)
    expect([...host.querySelectorAll('[data-ai-block]')].map((b) => b.querySelectorAll('[data-provenance]').length)).toEqual([3, 1])
    expect(host.textContent).not.toMatch(/No source cited|your numbers/)
  })

  it('an all-notes answer says "Answered from your notes"', () => {
    const turn = makeTurn({ provenance: [{ kind: 'notes', hasAi: false }] })
    expect(turnStatus(turn, 'Gluten (Doc 1, page 2).')).toBe('notes')
    expect(renderToStaticMarkup(createElement(AnswerStatus, { status: 'notes' }))).toContain(STATUS_TEXT.notes)
  })

  it('a turn saved before v1.8 shows no status and says it was not checked', () => {
    const html = render({ turn: makeTurn(), text: 'Gluten.' })
    expect(html).not.toContain('data-answer-status')
    expect(turnStatus(makeTurn(), 'Gluten.')).toBeNull()
    expect(renderToStaticMarkup(createElement(AnswerStatus, { status: 'unchecked' }))).toContain('not checked against your notes')
  })

  it('shows only the not-retained text when the answer was not kept', () => {
    const html = render({ turn: makeTurn({ answer: null }), text: null })
    expect(html).toContain(NOT_RETAINED_TEXT)
    expect(html).not.toContain('role="status"')
  })
})

describe('TurnAnswer citations (v1.4)', () => {
  const turn = makeTurn({ docLabels: [{ label: 1, documentId: 'd1' }] })
  const text = 'ATP is made in mitochondria (Doc 1, page 2) and also (Doc 3, page 1).'

  it('makes each citation of a known document a button (opens the source panel), keeping the text intact', () => {
    const html = render({ turn, text, onCite: () => {} })
    expect(html).toContain('>Doc 1, page 2</button>')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html.replace(/<[^>]+>/g, '')).toContain(text)
  })

  it('renders plain text without onCite', () => {
    expect(render({ turn, text })).not.toContain('<button')
  })
})

describe('TurnAnswer Markdown and maths (v1.8)', () => {
  it('renders headings, lists, bold, tables and maths as elements, with no inline styles', () => {
    const md = '## Heading\n\n- **bold** item\n- *em* item\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nInline $f^\\prime(2)$ and bare \\frac{1}{x}.\n\n$$x^2$$'
    const host = parse(render({ turn: makeTurn(), text: md }))
    expect(host.querySelector('h3')?.textContent).toBe('Heading')
    expect(host.querySelectorAll('ul li')).toHaveLength(2)
    expect(host.querySelector('strong')?.textContent).toBe('bold')
    expect(host.querySelectorAll('table td')).toHaveLength(2)
    expect(host.querySelectorAll('math').length).toBe(3)
    expect(host.querySelector('math mfrac')).not.toBeNull()
    expect(host.querySelectorAll('[style]').length).toBe(0)
  })

  it('a javascript: link and an image stay inert text; http(s) links get rel nofollow', () => {
    const host = parse(render({ turn: makeTurn(), text: '[x](javascript:alert(1)) ![](https://evil.example/t.png) [ok](https://ok.example/a) <img src=x onerror=alert(1)>' }))
    expect(host.querySelectorAll('img').length).toBe(0)
    const links = [...host.querySelectorAll('a')]
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://ok.example/a'])
    expect(links[0]!.getAttribute('rel')).toBe('noopener noreferrer nofollow')
    expect(host.textContent).toContain('[x](javascript:alert(1))')
    expect(host.textContent).toContain('![](https://evil.example/t.png)')
    expect(host.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})
