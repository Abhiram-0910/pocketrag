// v1.5 maths fidelity: character-level fidelity (mathText.ts charFidelity: 1 − edit
// distance / source length, whitespace runs collapsed) of each fixture page's extracted text
// against the text it was rendered from, written in the same notation the rebuild emits:
// <sup>x</sup> → ^x, <sub>x</sub> → _x, a stacked fraction → (num)/(den), "^(…)" around more
// than one token. 'space' is pdf.ts before v1.5 (items joined with one space); 'rebuild' is
// v1.5 (mathText.ts). No models, no network. Writes eval/results/fidelity.json.
import { describe, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { operatorBoxes, type FigureOps } from '../src/lib/figures'
import { charFidelity, rebuildPageText, type LayoutItem } from '../src/lib/mathText'
import { DOCS } from './fixtures'

const ROOT = new URL('..', import.meta.url).pathname
const wrap = (s: string) => (/^(?:\p{N}+|\p{L})$/u.test(s) ? s : `(${s})`)

/** The known source text of a passage, in the rebuild's notation. */
export function sourceText(html: string): string {
  const scripts = (s: string) =>
    s.replace(/<sup>(.*?)<\/sup>/g, (_, x: string) => `^${wrap(x.trim())}`).replace(/<sub>(.*?)<\/sub>/g, (_, x: string) => `_${wrap(x.trim())}`)
  return scripts(
    html.replace(/<span class="frac"><span>(.*?)<\/span><span>(.*?)<\/span><\/span>/g, (_, n: string, d: string) => `(${scripts(n)})/(${scripts(d)})`),
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

describe('maths fidelity', () => {
  it('measures character fidelity per fixture, before and after the rebuild', async () => {
    const perDoc: Record<string, { space: number; rebuild: number; pages: number }> = {}
    for (const doc of DOCS.filter((d) => !d.scanned)) {
      const pdf = await getDocument({ data: new Uint8Array(readFileSync(join(ROOT, 'eval/fixtures', `${doc.id}.pdf`))), verbosity: 0 }).promise
      let space = 0
      let rebuild = 0
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n)
        const items = (await page.getTextContent()).items.map((i): LayoutItem =>
          'str' in i ? { str: i.str, transform: i.transform as number[], width: i.width, height: i.height } : { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0 },
        )
        const source = doc.pages[n - 1].map((p) => sourceText(p.html)).join(' ')
        space += charFidelity(items.map((i) => i.str).join(' '), source)
        rebuild += charFidelity(rebuildPageText(items, operatorBoxes(await page.getOperatorList(), OPS as unknown as FigureOps).paths).text, source)
      }
      const pct = (x: number) => Math.round((x / pdf.numPages) * 1000) / 10
      perDoc[doc.id] = { space: pct(space), rebuild: pct(rebuild), pages: pdf.numPages }
    }
    writeFileSync(join(ROOT, 'eval/results/fidelity.json'), `${JSON.stringify({ metric: '1 - levenshtein / source length, % (mean over pages)', perDoc }, null, 2)}\n`)
    console.log(JSON.stringify(perDoc))
  })
})
