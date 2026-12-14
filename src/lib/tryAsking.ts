import type { UnitRecord } from './db'
import { unitStatement } from './sourceMatch'

// v2.0 "Try asking": questions the reader's own documents ask or answer, from the units stored
// at ingest. No model, no network. Only text that reads well as it stands is offered: maths the
// text rebuild had to spell out (^, (a)/(b)), titles cut off at the end of a line and headings
// whose letters came apart in the PDF are left out.

export const MAX_SUGGESTIONS = 4
const MAX_CHARS = 110
// A heading over next to nothing ("UNIT – III", a cover page) is not something to ask about.
const MIN_BODY_CHARS = 120
const REBUILT = /[\^_√∞|{}\\⇔≤≥→]|\)\/\(|\d \. \d/
const ASKS = /\?$|^(?:find|use|compute|calculate|express|show|prove|evaluate|determine|explain|describe|discuss|define|state|sketch|verify|solve|write|what|why|how|compare|list|give)\b/i
const FRONT_MATTER = /^(?:contents|preface|references|resources|index|bibliography|acknowledge?ments|appendix|bits)\b/i

const readable = (s: string) => {
  const words = s.split(' ')
  return s.length >= 5 && s.length <= MAX_CHARS && !REBUILT.test(s) && !/(?:^|\s)\p{M}/u.test(s) && [...s.replaceAll(' ', '')].length / words.length >= 2.5
}

/** The question a unit stands for, or null when it has none that reads well. */
export function suggestionOf(u: UnitRecord): { text: string; asks: boolean } | null {
  const text = unitStatement(u).replace(/\s+/g, ' ').replace(/ ([.?])$/, '$1').trim()
  if (!readable(text)) return null
  if (u.kind === 'question' || u.kind === 'problem') return /[.?!।]$/.test(text) && (u.kind === 'question' || ASKS.test(text)) ? { text, asks: true } : null
  if (u.kind === 'toc' || u.kind === 'solution' || text.endsWith('(cont.)') || FRONT_MATTER.test(text)) return null
  const body = u.parts.reduce((n, p) => n + p.text.length, 0) - u.title.length
  return body >= MIN_BODY_CHARS ? { text, asks: false } : null
}

/** Up to four, shared out between the documents, each document's own questions before its
 * headings, spread over its length. */
export function trySuggestions(unitsByDocument: readonly (readonly UnitRecord[])[], max = MAX_SUGGESTIONS): string[] {
  const perDocument = unitsByDocument.map((units) => {
    // A tall symbol (a root sign) starts higher than its line and can end up closing the unit
    // before: this one's statement then lacks it ("estimate the value of 80").
    const strayBefore = (i: number) => /√\s*$/.test(units[i - 1]?.parts.at(-1)?.text ?? '')
    const found = units.flatMap((u, i) => (strayBefore(i) ? [] : (suggestionOf(u) ?? [])))
    const spread = (texts: string[]) => {
      const all = [...new Set(texts)]
      return all.length <= max ? all : Array.from({ length: max }, (_, i) => all[Math.floor((i * all.length) / max)])
    }
    return [...spread(found.filter((x) => x.asks).map((x) => x.text)), ...spread(found.filter((x) => !x.asks).map((x) => x.text))]
  })
  const out: string[] = []
  for (let i = 0; out.length < max && perDocument.some((d) => i < d.length); i++) {
    for (const d of perDocument) if (out.length < max && d[i] !== undefined && !out.includes(d[i])) out.push(d[i])
  }
  return out
}
