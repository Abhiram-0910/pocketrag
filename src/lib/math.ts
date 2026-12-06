import katex from 'katex'
import DOMPurify from 'dompurify'

// v1.8 maths in answers: KaTeX → MathML only (no KaTeX CSS or fonts, so the CSP is untouched),
// then DOMPurify's MathML profile before the one innerHTML sink that shows it
// (components/Markdown.tsx MathSpan; listed in htmlSinks.test.ts). TeX comes from the model,
// so: trust false (no \href, \url, \html*), throwOnError false (bad TeX shows as its source,
// as text), bounded macro expansion and sizes, no style attributes (KaTeX puts an inline
// colour on error spans; FORBID_ATTR drops it). The <annotation> holding the TeX source is
// dropped with its contents — unwrapping <semantics> would otherwise leak it as text.
const KATEX_OPTIONS = { output: 'mathml', throwOnError: false, trust: false, strict: 'ignore', maxExpand: 1000, maxSize: 10 } as const
const PURIFY = { USE_PROFILES: { mathMl: true }, FORBID_ATTR: ['style'], ADD_FORBID_CONTENTS: ['annotation', 'annotation-xml'] }

const cache = new Map<string, string>()
const MAX_CACHED = 256

/** Sanitised MathML markup for `tex` (plain escaped text if KaTeX can't parse it). */
export function renderMath(tex: string, display: boolean): string {
  const key = `${display ? 'D' : 'I'}${tex}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  // KaTeX escapes attribute values, so this regex on its own output is exact. Without it, parsing
  // an error span's style="color:…" (a half-written formula while streaming) logs a CSP
  // violation in Chromium even though DOMPurify then drops the attribute.
  const raw = katex.renderToString(tex, { ...KATEX_OPTIONS, displayMode: display }).replace(/ style="[^"]*"/g, '')
  const html = DOMPurify.sanitize(raw, PURIFY)
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string)
  cache.set(key, html)
  return html
}
