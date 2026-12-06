import { describe, expect, it } from 'vitest'
import { parseBlocks, parseInline, safeLinkHref } from './markdown'

describe('markdown subset', () => {
  it('keeps currency as text and reads $…$ maths', () => {
    expect(parseInline('costs $5 and $10 today')).toEqual([{ t: 'text', v: 'costs $5 and $10 today' }])
    expect(parseInline('$x^2$')).toEqual([{ t: 'math', tex: 'x^2', display: false }])
  })

  it('numbered lists keep their start; fenced code is verbatim', () => {
    expect(parseBlocks('3. a\n4. b')[0]).toMatchObject({ t: 'list', ordered: true, start: 3 })
    expect(parseBlocks('```\n<b>**x**</b>\n```')[0]).toEqual({ t: 'code', v: '<b>**x**</b>' })
  })

  it('only http(s) links', () => {
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', '/relative', '//evil.example', 'mailto:a@b.c']) expect(safeLinkHref(bad)).toBeNull()
    expect(safeLinkHref('https://ok.example')).toBe('https://ok.example/')
    expect(parseInline('[x](javascript:alert(1))')).toEqual([{ t: 'text', v: '[x](javascript:alert(1))' }])
    expect(parseInline('![a](https://evil.example/i.png)')).toEqual([{ t: 'text', v: '![a](https://evil.example/i.png)' }])
  })

  it('bare LaTeX commands with braces are maths, a lone backslash word is not', () => {
    expect(parseInline('so \\frac{1}{x} here')[1]).toEqual({ t: 'math', tex: '\\frac{1}{x}', display: false })
    expect(parseInline('a \\n b')).toEqual([{ t: 'text', v: 'a \\n b' }])
  })

  it('simple pipe tables', () => {
    expect(parseBlocks('| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |')[0]).toMatchObject({ t: 'table', rows: [[[{ v: '1' }], [{ v: '2' }]], [[{ v: '3' }], [{ v: '4' }]]] })
  })
})
