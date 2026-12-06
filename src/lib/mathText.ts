// v1.5 maths fidelity: rebuilds a page's text from pdf.js item geometry before chunking.
// pdf.js gives text items in content-stream order; joined with one space (pdf.ts before
// v1.5) a stacked fraction reads "r 100", a superscript "(1.08) 3" and a split ligature
// "pro fi t". Here:
//   - a fraction: a thin horizontal bar (a painted path) with small items centred above
//     and below it → "(num)/(den)", where its first item was;
//   - a script: an item smaller than the one before it and raised or lowered from its
//     baseline → "^x" / "_x", glued to its base ("^(…)" when longer than one token);
//   - a ligature: a fi/fl/ff/ffi/ffl item touching its neighbours → joined into the word;
//   - everything else: today's one-space join, so a page with none of these reads exactly
//     as before (old chunks keep matching).
// Every output character remembers the item and offset it came from (-1 for inserted
// characters), so a chunk still maps to item indices for the click-to-verify highlight.
// Pure: pdf.ts (ingest) and pageView.ts (verify) both call it, so their text is identical.

import type { Box } from './figures'

/** Bump when the rebuild changes: documents stamped lower are re-extracted when their PDF is available. */
export const EXTRACTION_VERSION = 2

export interface LayoutItem {
  str: string
  transform: number[]
  width: number
  height: number
}

export interface PageLayout {
  text: string
  /** Per output character: the source item index, or -1 for an inserted character. */
  item: number[]
  /** Per output character: the offset in that item's `str` (0 for inserted characters). */
  offset: number[]
}

const LIGATURE = /^(?:ff|fi|fl|ffi|ffl|[ﬀ-ﬄ])$/
const LIGATURE_CHARS: Record<string, string> = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl' }
const blank = (s: string) => s.trim() === ''
const size = (it: LayoutItem) => Math.hypot(it.transform[2], it.transform[3]) || it.height || 0
const x0 = (it: LayoutItem) => it.transform[4]
const x1 = (it: LayoutItem) => it.transform[4] + it.width
const baseline = (it: LayoutItem) => it.transform[5]
// Horizontal text only: rotated items (b or c non-zero) are left to the plain join.
const upright = (it: LayoutItem) => Math.abs(it.transform[1]) < 1e-6 && Math.abs(it.transform[2]) < 1e-6
/** One token stays bare ("^2", "^n", "_10"); anything else is wrapped ("^(-1)", "^(2n)"). */
const wrap = (s: string) => (/^(?:\p{N}+|\p{L})$/u.test(s) ? s : `(${s})`)

// A fraction bar: at most this thick, at least this wide (points).
const BAR_MAX_THICK = 1.5
const BAR_MIN_WIDTH = 3
// A script is at most this much of its base's size, and moved by at least this much of it.
const SCRIPT_MAX_RATIO = 0.85
const SCRIPT_MIN_SHIFT = 0.2

interface Fraction {
  num: number[]
  den: number[]
}

/** Items above and below each bar, centred on it and no wider than it: stacked fractions. */
function findFractions(items: readonly LayoutItem[], paths: readonly Box[]): Fraction[] {
  const used = new Set<number>()
  const out: Fraction[] = []
  for (const bar of paths) {
    const [bx0, by0, bx1, by1] = bar
    if (by1 - by0 > BAR_MAX_THICK || bx1 - bx0 < BAR_MIN_WIDTH) continue
    const barY = (by0 + by1) / 2
    const num: number[] = []
    const den: number[] = []
    items.forEach((it, i) => {
      if (used.has(i) || blank(it.str) || !upright(it)) return
      const s = size(it)
      if (s <= 0 || x0(it) < bx0 - 2 || x1(it) > bx1 + 2) return
      const dy = baseline(it) - barY
      // Windows wide enough for a script inside a half (p^2 over 2m, R_1 + R_2 below).
      if (dy > 0 && dy < 1.6 * s) num.push(i)
      else if (dy < 0 && -dy > 0.3 * s && -dy < 2.2 * s) den.push(i)
    })
    if (num.length === 0 || den.length === 0) continue
    // The bar is about as wide as its wider half, and both halves are centred on it: a
    // table rule, a cell border (right-aligned numbers) or an underline is not.
    const left = (ids: number[]) => Math.min(...ids.map((i) => x0(items[i])))
    const right = (ids: number[]) => Math.max(...ids.map((i) => x1(items[i])))
    const width = bx1 - bx0
    if (width > 1.6 * Math.max(right(num) - left(num), right(den) - left(den)) + 6) continue
    const offCentre = (ids: number[]) => Math.abs((left(ids) + right(ids)) / 2 - (bx0 + bx1) / 2)
    if (offCentre(num) > 0.15 * width + 2 || offCentre(den) > 0.15 * width + 2) continue
    for (const i of [...num, ...den]) used.add(i)
    out.push({ num, den })
  }
  return out
}

/** Rebuilds a page's text; `paths` are the page's painted path boxes (figures.ts operatorBoxes). */
export function rebuildPageText(items: readonly LayoutItem[], paths: readonly Box[] = []): PageLayout {
  const out: PageLayout = { text: '', item: [], offset: [] }
  const push = (s: string, item: number, offset: number) => {
    out.text += s
    for (let k = 0; k < s.length; k++) {
      out.item.push(item)
      out.offset.push(item < 0 ? 0 : offset + k)
    }
  }
  const pushItem = (i: number) => {
    const str = items[i].str
    for (let k = 0; k < str.length; k++) push(LIGATURE_CHARS[str[k]] ?? str[k], i, k)
  }

  // Which item starts a fraction, and which items are consumed by one.
  const fractionAt = new Map<number, Fraction>()
  const consumed = new Set<number>()
  for (const f of findFractions(items, paths)) {
    const all = [...f.num, ...f.den]
    fractionAt.set(Math.min(...all), f)
    for (const i of all) consumed.add(i)
  }

  // Emits items `ids` in order: the page (with fractions), or one half of a fraction.
  const run = (ids: readonly number[], inside = false) => {
    let base: LayoutItem | null = null // the last full-size item: what a script attaches to
    let glueNext = false // the previous item touches this one (a ligature or a script end)
    let first = true
    const sep = () => {
      if (!first) push(' ', -1, 0)
      first = false
    }
    ids.forEach((i, n) => {
      const it = items[i]
      const prev = n > 0 ? items[ids[n - 1]] : null
      const next = n + 1 < ids.length ? items[ids[n + 1]] : null
      const fraction = inside ? undefined : fractionAt.get(i)
      if (!inside && consumed.has(i) && !fraction) return
      if (fraction) {
        sep()
        push('(', -1, 0)
        run(fraction.num, true)
        push(')/(', -1, 0)
        run(fraction.den, true)
        push(')', -1, 0)
        base = null
        glueNext = false
        return
      }
      if (!blank(it.str) && upright(it) && base) {
        const s = size(it)
        const b: LayoutItem = base
        const bs = size(b)
        const dy = baseline(it) - baseline(b)
        const adjacent = x0(it) >= x1(b) - 1 && x0(it) <= x1(b) + 0.6 * bs
        if (s > 0 && s <= SCRIPT_MAX_RATIO * bs && Math.abs(dy) >= SCRIPT_MIN_SHIFT * bs && adjacent) {
          first = false
          const body = it.str.trim()
          const lead = it.str.indexOf(body)
          const wrapped = wrap(body)
          push(dy > 0 ? '^' : '_', -1, 0)
          if (wrapped !== body) push('(', -1, 0)
          for (let k = 0; k < body.length; k++) push(body[k], i, lead + k)
          if (wrapped !== body) push(')', -1, 0)
          // What touches the script's end is glued to it ("C_6H_12O_6", "(1.08)^3.").
          glueNext = Boolean(next && upright(next) && !blank(next.str) && Math.abs(x0(next) - x1(it)) < 0.15 * bs)
          return // base stays: "x^2_1", and a following full-size item takes over
        }
      }
      const touching = (a: LayoutItem, c: LayoutItem) =>
        upright(a) && upright(c) && Math.abs(baseline(a) - baseline(c)) < 0.1 * size(c) && Math.abs(x0(c) - x1(a)) < 0.15 * size(c)
      const ligatureJoin = prev && (inside || !consumed.has(ids[n - 1])) && LIGATURE.test(it.str) && touching(prev, it)
      if (glueNext || ligatureJoin) first = false
      else sep()
      pushItem(i)
      glueNext = Boolean(next && LIGATURE.test(it.str) && touching(it, next) && !blank(next.str))
      if (!blank(it.str) && upright(it)) base = it
    })
  }
  run(items.map((_, i) => i))
  return out
}

/** The item range [startItem, offset, endItem, endOffset) a range of the rebuilt text covers. */
export function layoutRange(layout: PageLayout, start: number, end: number): [number, number, number, number] | null {
  let s = start
  while (s < end && layout.item[s] < 0) s++
  let e = end - 1
  while (e >= s && layout.item[e] < 0) e--
  if (s >= end || e < s) return null
  return [layout.item[s], layout.offset[s], layout.item[e], layout.offset[e] + 1]
}

/** The rebuilt text an item range reads as (inverse of layoutRange), or '' if not found. */
export function layoutRangeText(layout: PageLayout, [si, so, ei, eo]: [number, number, number, number]): string {
  const key = (item: number, off: number) => item * 1e6 + off
  const lo = key(si, so)
  const hi = key(ei, eo)
  let first = -1
  let last = -1
  for (let k = 0; k < layout.text.length; k++) {
    const item = layout.item[k]
    if (item < 0) continue
    const at = key(item, layout.offset[k])
    if (at >= lo && at < hi) {
      if (first === -1) first = k
      last = k
    }
  }
  if (first === -1) return ''
  // Inserted brackets and markers at either end belong to the range ("(1)/(2)", "^3").
  const inserted = (k: number) => layout.item[k] < 0 && layout.text[k] !== ' '
  while (first > 0 && inserted(first - 1)) first--
  while (last + 1 < layout.text.length && inserted(last + 1)) last++
  return layout.text.slice(first, last + 1)
}

/**
 * v1.7 page quality: the share of a page's visible characters pdf.js could map to Unicode
 * (NUL / U+FFFD are what it emits for a glyph with no mapping). Poor — offered per-page OCR —
 * when more than 2% are lost, or when a page-covering image (a scan) carries almost no text.
 * A blank or figure-only page has nothing to read badly, so it isn't flagged (v1.5 flagged
 * every page under 40 characters: a dedication, a blank verso, a page of diagrams).
 */
export function pageQuality(text: string, scanned = false): { score: number; poor: boolean } {
  const visible = text.replace(/\s+/g, '')
  if (visible.length < 40 && scanned) return { score: 0, poor: true }
  if (visible.length === 0) return { score: 1, poor: false }
  const lost = [...visible].filter((c) => c === '\u0000' || c === '\uFFFD').length
  const score = 1 - lost / visible.length
  return { score, poor: score < 0.98 }
}

export const isLowConfidence = (text: string, scanned = false): boolean => pageQuality(text, scanned).poor

/**
 * Character-level fidelity of an extraction against the known source: 1 − edit distance /
 * source length, whitespace runs collapsed on both sides (spacing isn't what we measure).
 */
export function charFidelity(extracted: string, source: string): number {
  const a = extracted.replace(/\s+/g, ' ').trim()
  const b = source.replace(/\s+/g, ' ').trim()
  if (b.length === 0) return a.length === 0 ? 1 : 0
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return Math.max(0, 1 - prev[b.length] / b.length)
}

// v1.5.1: the form search compares — embeddings, BM25 and the worked-example match — for
// both the passages and the question; never shown. It undoes what the rebuild adds and what
// people type differently: "(r)/(100)" and "r/100", "x²" and "x^2", "½" and "1/2",
// "2 x 3" / "2*3" / "2·3" and "2 × 3", "−" and "-", ligature glyphs. Idempotent; text
// without notation only has its whitespace collapsed.
const SUPER: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', 'ⁿ': 'n' }
const SUB: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' }
export function searchForm(text: string): string {
  return (
    text
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿ]+/g, (s) => '^' + [...s].map((c) => SUPER[c]).join(''))
      .replace(/[₀-₉]+/g, (s) => [...s].map((c) => SUB[c]).join(''))
      // NFKC: ½ → 1⁄2, ﬁ → fi, full-width digits → ASCII.
      .normalize('NFKC')
      .replace(/⁄/g, '/')
      .replace(/[−–]/g, '-')
      // Subscripts read as written in prose: C_6H_12O_6 → C6H12O6, x_1 → x1.
      .replace(/([\p{L}\p{N})\]])_(?=[\p{L}\p{N}(])/gu, '$1')
      .replace(/_\(([^()]*)\)/g, '$1')
      // A one-token fraction part loses its brackets: (r)/(100) → r/100.
      .replace(/\(([\p{L}\p{N}.]+)\)(?=\s*\/)/gu, '$1')
      .replace(/(\/\s*)\(([\p{L}\p{N}.]+)\)/gu, '$1$2')
      // Multiplication between numbers, however it was typed.
      .replace(/(\d)\s*[x*·×]\s*(?=\d)/g, '$1 × ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}
