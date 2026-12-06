// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderMath } from './math'

const parse = (html: string) => {
  const host = document.createElement('div')
  host.innerHTML = html
  return host
}

describe('renderMath', () => {
  it('renders TeX as MathML with no TeX source left as text', () => {
    const host = parse(renderMath('f^\\prime(2)', false))
    expect(host.querySelector('math msup')).not.toBeNull()
    expect(host.textContent).not.toContain('\\prime')
    expect(parse(renderMath('\\frac{1}{x}', true)).querySelector('math mfrac')).not.toBeNull()
  })

  it('never emits style attributes, links or HTML elements', () => {
    for (const tex of ['\\bad{', '\\href{javascript:alert(1)}{x}', '\\url{https://evil.example}', '\\htmlStyle{color:red}{x}', '\\htmlData{x=1}{y}', '\\rule{500em}{500em}', '<img src=x onerror=alert(1)>']) {
      const out = renderMath(tex, false)
      const host = parse(out)
      expect(host.querySelectorAll('[style], a, img, span, script').length, tex).toBe(0)
      expect(out, tex).not.toMatch(/javascript:|onerror=|href=/i)
    }
  })

  it('bad TeX shows its own source as text', () => {
    expect(parse(renderMath('\\bad{', false)).textContent).toBe('\\bad{')
  })

  it('caps sizes and macro expansion', () => {
    expect(renderMath('\\rule{500em}{500em}', false)).toContain('width="10em"')
    // A self-referencing macro stops at maxExpand instead of hanging.
    expect(() => renderMath('\\def\\a{\\a}\\a', false)).not.toThrow()
  })
})
