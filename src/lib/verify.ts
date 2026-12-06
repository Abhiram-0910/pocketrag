// v1.8 verify line: for a notes answer that comes from a book's linked solution, the model
// solves the problem again from its statement alone (worker prompt `verify`), and the client
// compares the two final values here. Only a clear numeric disagreement shows the hedged
// "Check this" line; anything that doesn't parse shows nothing (no false alarms, at the cost
// of missing disagreements that aren't plain numbers or fractions).
// ponytail: last-value comparison only; multi-part solutions ((a), (b)…) are never checked.

const MINUS = /[−–]/g
// A number, a/b, or the maths rebuild's (a)/(b) — spaces allowed inside brackets.
const VALUE = /^-?\s*(?:\(\s*-?\d+(?:\.\d+)?\s*\)|\d+(?:\.\d+)?)(?:\s*\/\s*(?:\(\s*-?\d+(?:\.\d+)?\s*\)|\d+(?:\.\d+)?))?/

/** A plain number or fraction at the start of `s`, as a number; null when it isn't one. */
export function parseValue(s: string): number | null {
  const t = s
    .replace(MINUS, '-')
    .replace(/\\[dt]?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/[$\\]|\\,|\s+(?=[)])/g, '')
    .trim()
  const m = VALUE.exec(t)
  if (!m) return null
  // What follows must end the value: no variable, root or power glued on ("8x", "2√3", "4^2").
  const rest = t.slice(m[0].length).trim()
  if (rest && !/^[.,;)\]}]?\s*$/.test(rest) && !/^[.,;]\s/.test(rest)) return null
  const [num, den] = m[0].split('/').map((p) => Number(p.replace(/[()\s]/g, '')))
  if (den === undefined) return Number.isFinite(num) ? num! : null
  return den === 0 || !Number.isFinite(num! / den) ? null : num! / den
}

// The book's own entry only: a solution's text can run into the next entry ("= 120. 11. f′…",
// "− (2)/(3 18. a = b = 4"). Spaced decimals from the PDF ("1 . 6") are rejoined first, and
// "(Note: …)" asides (a computer algebra value) are dropped.
function ownEntry(solution: string): string {
  const s = solution
    .replace(/(\d)\s+\.\s+(\d)/g, '$1.$2')
    .replace(/\(Note:[^)]*\)?/g, ' ')
  const next = /(?<=[.)\d])\s+\d{1,3}\.\s/.exec(s.slice(4))
  return next ? s.slice(0, next.index + 4) : s
}

/** The book solution's final value: the last "= value" of its own entry. Null for a
 * multi-part solution or when the last "=" isn't followed by a plain value. */
export function bookValue(solution: string): number | null {
  const entry = ownEntry(solution)
  if (/\(\s*[ab]\s*\)/.test(entry)) return null
  const at = entry.lastIndexOf('=')
  return at === -1 ? null : parseValue(entry.slice(at + 1))
}

/** The model's "FINAL: …" line: the value after its last "=" (or the whole line). */
export function modelValue(answer: string): number | null {
  const lines = [...answer.matchAll(/FINAL:\s*(.+)/gi)]
  const line = lines[lines.length - 1]?.[1]
  if (!line) return null
  const at = line.lastIndexOf('=')
  return parseValue(at === -1 ? line : line.slice(at + 1))
}

/** True only when both values parse and differ (relative tolerance 1e-6). */
export function disagrees(book: number | null, model: number | null): boolean {
  if (book === null || model === null) return false
  return Math.abs(book - model) > 1e-6 * Math.max(1, Math.abs(book), Math.abs(model))
}
