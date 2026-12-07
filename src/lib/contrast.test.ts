import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// v1.9 design tokens (src/index.css): every text pair ≥ 4.5:1, every control border, provenance
// rule and focus ring ≥ 3:1 (WCAG 1.4.3 / 1.4.11), in light and dark. `line` is a decorative
// divider (exempt from 1.4.11) and isn't checked. Run with --reporter=verbose to see the table.
const css = readFileSync(join(__dirname, '..', 'index.css'), 'utf8')

function tokens(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--pr-([a-z-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]))
}
const light = tokens(css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)')))
const darkStart = css.indexOf('@media (prefers-color-scheme: dark) {\n  :root {')
const dark = { ...light, ...tokens(css.slice(darkStart, css.indexOf('}', css.indexOf('--pr-ok', darkStart)))) }

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const SURFACES = ['canvas', 'surface', 'sidebar', 'subtle']
const TEXT: [string, string[]][] = [
  ['fg', SURFACES],
  ['muted', SURFACES],
  ['accent', ['canvas', 'surface', 'sidebar', 'subtle', 'accent-soft']],
  ['on-accent', ['accent']],
  ['danger', ['surface', 'canvas']],
  ['warn', ['surface', 'canvas']],
  ['ok', ['surface', 'canvas']],
]
const UI: [string, string[]][] = [
  ['line-strong', ['canvas', 'surface', 'sidebar']],
  ['accent', ['canvas', 'surface', 'sidebar']], // focus ring, NOTES rule, active chip border
  ['method', ['canvas', 'surface']], // METHOD rule
  ['uncited', ['canvas', 'surface']], // UNCITED rule
]

describe('design token contrast (v1.9)', () => {
  for (const [scheme, t] of [['light', light], ['dark', dark]] as const) {
    it(`${scheme}: text ≥ 4.5:1, UI boundaries ≥ 3:1`, () => {
      const rows: string[] = []
      const failures: string[] = []
      for (const [kind, min, pairs] of [['text', 4.5, TEXT], ['ui', 3, UI]] as const) {
        for (const [fg, bgs] of pairs) {
          for (const bg of bgs) {
            const r = ratio(t[fg], t[bg])
            rows.push(`${scheme.padEnd(5)} ${kind.padEnd(4)} ${fg.padEnd(11)} on ${bg.padEnd(11)} ${t[fg]} / ${t[bg]}  ${r.toFixed(2)}:1`)
            if (r < min) failures.push(rows.at(-1)!)
          }
        }
      }
      if (process.env.CONTRAST_TABLE) console.log(rows.join('\n'))
      expect(failures).toEqual([])
    })
  }
})
