// v1.7 reading engine: a document's structure from pdf.js geometry, with no model. Lines are
// built from text items (two-column pages read left then right); headings are lines larger
// than the body size; unit markers are "Q1." / "Problem 3" / "Example 2.1" (or, in a
// document with none, a running "1. 2. 3." sequence); running headers and footers, TOC pages
// and "Fig. N" / "Table N" captions are recognised. Units run from one heading or marker to
// the next, across pages. Problems link to their solutions in an "Answers / Solutions"
// section only when the section titles pair up and the numbers agree. Pure: pdf.ts gathers
// the geometry, ingest.ts stores the result, so it's unit-tested with hand-built items.

import { mergeBoxes, type Box } from './figures'
import type { LayoutItem, PageLayout } from './mathText'

/** Bump when units change: documents stamped lower (or unstamped) offer "Re-read". */
export const STRUCTURE_VERSION = 2

export interface StructItem extends LayoutItem {
  fontName?: string
}

export interface PageGeometry {
  page: number
  /** pdf.js page.view: [x0, y0, x1, y1]. */
  view: Box
  items: readonly StructItem[]
  paths: readonly Box[]
  images: readonly Box[]
  layout: PageLayout
  /** buildLines / pageClusters, when the caller computed them already (pdf.ts does, page by
   * page between awaits, so no single long task builds them for the whole document). */
  lines?: Line[]
  clusters?: Box[]
}

export interface Line {
  items: number[]
  text: string
  box: Box
  size: number
  font: string
  /** 0: full width (or a one-column page), 1: left column, 2: right column. */
  col: 0 | 1 | 2
}

export type UnitKind = 'question' | 'problem' | 'solution' | 'example' | 'definition' | 'theorem' | 'section' | 'toc'

export interface UnitFigure {
  page: number
  box: Box
  caption: string
}

export interface UnitDraft {
  title: string
  kind: UnitKind
  number?: string
  /** Normalised title of the enclosing heading ("derivatives"), for problem↔solution pairing. */
  section?: string
  startPage: number
  endPage: number
  pageLabels: (string | null)[]
  regions: { page: number; box: Box }[]
  parts: { page: number; text: string }[]
  captions: string[]
  figures: UnitFigure[]
  headings: string[]
  /** Index of the linked unit (a problem's solution, or a solution's problem). */
  linked?: number
}

export interface DocStructure {
  units: UnitDraft[]
  /** Per page (index page-1): the unit of each character of layout.text, -1 for none. */
  charUnit: Int32Array[]
  pageLabels: (string | null)[]
  tocPages: number[]
}

// ---- geometry helpers ------------------------------------------------------------------

const size = (it: LayoutItem) => Math.hypot(it.transform[2], it.transform[3]) || it.height || 0
const upright = (it: LayoutItem) => Math.abs(it.transform[1]) < 1e-6 && Math.abs(it.transform[2]) < 1e-6
const blank = (s: string) => s.trim() === ''
const itemBox = (it: LayoutItem): Box => {
  const s = size(it)
  return [it.transform[4], it.transform[5] - 0.25 * s, it.transform[4] + it.width, it.transform[5] + 0.85 * s]
}
const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
const intersects = (a: Box, b: Box, pad = 0) => a[0] <= b[2] + pad && b[0] <= a[2] + pad && a[1] <= b[3] + pad && b[1] <= a[3] + pad
const centreIn = (a: Box, b: Box, pad = 0) => {
  const cx = (a[0] + a[2]) / 2
  const cy = (a[1] + a[3]) / 2
  return cx >= b[0] - pad && cx <= b[2] + pad && cy >= b[1] - pad && cy <= b[3] + pad
}

/** Char-weighted mode of `key` over items. */
function weightedMode<K>(entries: Iterable<[K, number]>): K | undefined {
  const counts = new Map<K, number>()
  for (const [k, w] of entries) counts.set(k, (counts.get(k) ?? 0) + w)
  let best: K | undefined
  let bestN = -1
  for (const [k, n] of counts) if (n > bestN) [best, bestN] = [k, n]
  return best
}

// A gutter: a strip at least this wide (points), in the middle 35–65% of the page, crossed
// by at most this share of the busiest strip's items, with ≥30% of the text on each side.
const GUTTER_MIN = 12
const GUTTER_MAX_COVER = 0.08
const GUTTER_SIDE_SHARE = 0.3

/** The x of a two-column page's gutter, or null for one column. ponytail: two columns only. */
export function findGutter(items: readonly LayoutItem[], view: Box): number | null {
  const width = Math.ceil(view[2] - view[0])
  if (width <= 0) return null
  const bins = new Uint16Array(width + 1)
  const text = items.filter((it) => !blank(it.str) && upright(it))
  for (const it of text) {
    const a = Math.max(0, Math.floor(it.transform[4] - view[0]))
    const b = Math.min(width, Math.ceil(it.transform[4] + it.width - view[0]))
    for (let x = a; x <= b; x++) bins[x]++
  }
  const max = Math.max(...bins)
  if (max === 0) return null
  const limit = GUTTER_MAX_COVER * max
  let best: [number, number] | null = null
  let start = -1
  const lo = Math.floor(0.35 * width)
  const hi = Math.ceil(0.65 * width)
  for (let x = lo; x <= hi + 1; x++) {
    const empty = x <= hi && bins[x] <= limit
    if (empty && start < 0) start = x
    if (!empty && start >= 0) {
      if (!best || x - start > best[1] - best[0]) best = [start, x]
      start = -1
    }
  }
  if (!best || best[1] - best[0] < GUTTER_MIN) return null
  const g = view[0] + (best[0] + best[1]) / 2
  let left = 0
  let right = 0
  const leftLines = new Set<number>()
  const rightLines = new Set<number>()
  for (const it of text) {
    if (it.transform[4] + it.width <= g) {
      left += it.str.length
      leftLines.add(Math.round(it.transform[5]))
    } else if (it.transform[4] >= g) {
      right += it.str.length
      rightLines.add(Math.round(it.transform[5]))
    }
  }
  const total = text.reduce((n, it) => n + it.str.length, 0)
  if (left < GUTTER_SIDE_SHARE * total || right < GUTTER_SIDE_SHARE * total) return null
  if (leftLines.size < 8 || rightLines.size < 8) return null
  return g
}

function groupLines(items: readonly StructItem[], ids: number[], col: Line['col']): Line[] {
  const centre = (i: number) => items[i].transform[5] + 0.3 * size(items[i])
  const sorted = [...ids].sort((a, b) => centre(b) - centre(a))
  const groups: { ids: number[]; centre: number; size: number }[] = []
  for (const i of sorted) {
    const cur = groups.at(-1)
    const s = size(items[i])
    if (cur && Math.abs(centre(i) - cur.centre) <= 0.5 * Math.max(s, cur.size)) {
      cur.ids.push(i)
      if (s > cur.size) [cur.size, cur.centre] = [s, centre(i)]
    } else groups.push({ ids: [i], centre: centre(i), size: s })
  }
  // A stacked fraction's numerator and denominator sit half a line above and below their
  // baseline: a group whose box overlaps its neighbour's by ≥30% of the smaller height, and
  // lies within its horizontal extent, joins it.
  const extent = (g: number[]) => g.map((i) => itemBox(items[i])).reduce(union)
  for (let k = groups.length - 1; k > 0; k--) {
    const a = extent(groups[k - 1].ids)
    const b = extent(groups[k].ids)
    const overlap = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
    const smaller = Math.min(a[3] - a[1], b[3] - b[1])
    const within = (x: Box, y: Box) => x[0] >= y[0] - 2 && x[2] <= y[2] + 2
    if (smaller > 0 && overlap >= 0.3 * smaller && (within(a, b) || within(b, a))) {
      groups[k - 1].ids.push(...groups[k].ids)
      if (groups[k].size > groups[k - 1].size) groups[k - 1].size = groups[k].size
      groups.splice(k, 1)
    }
  }
  return groups.map(({ ids: g }) => {
    g.sort((a, b) => items[a].transform[4] - items[b].transform[4])
    let text = ''
    let box: Box | null = null
    g.forEach((i, n) => {
      const it = items[i]
      if (n > 0) {
        const prev = items[g[n - 1]]
        const gap = it.transform[4] - (prev.transform[4] + prev.width)
        if (gap > 0.15 * size(it) || !/\S$/.test(text)) text += ' '
      }
      text += it.str
      box = box ? union(box, itemBox(it)) : itemBox(it)
    })
    return {
      items: g,
      text: text.replace(/\s+/g, ' ').trim(),
      box: box as unknown as Box,
      size: weightedMode(g.map((i): [number, number] => [Math.round(size(items[i])), items[i].str.length])) ?? 0,
      font: weightedMode(g.map((i): [string, number] => [items[i].fontName ?? '', items[i].str.length])) ?? '',
      col,
    }
  })
}

/** A page's text lines in reading order (left column, then right, on a two-column page). */
export function buildLines(items: readonly StructItem[], view: Box): Line[] {
  const g = findGutter(items, view)
  const cols: [number[], number[], number[]] = [[], [], []]
  items.forEach((it, i) => {
    if (blank(it.str) || !upright(it)) return
    const x0 = it.transform[4]
    const x1 = x0 + it.width
    cols[g === null ? 0 : x1 <= g + 1 ? 1 : x0 >= g - 1 ? 2 : 0].push(i)
  })
  const full = groupLines(items, cols[0], 0)
  if (g === null) return full
  const left = groupLines(items, cols[1], 1)
  const right = groupLines(items, cols[2], 2)
  const colTop = Math.max(...[...left, ...right].map((l) => l.box[3]), -Infinity)
  return [...full.filter((l) => l.box[1] >= colTop - 1), ...left, ...right, ...full.filter((l) => l.box[1] < colTop - 1)]
}

// ---- line classes ----------------------------------------------------------------------

const KEYWORD =
  /^(Q|Question|Problem|Exercise|Example|Definition|Theorem|Lemma|Solution|Answer)\s*\.?\s*(\d+(?:\.\d+)*)(?:\s*(?:&|,|and)\s*Q?\s*\d+)*\s*(?:[.):]|$)/i
const KEYWORD_BOLD = /^(Q|Question|Problem|Exercise|Example|Definition|Theorem|Lemma|Solution|Answer)\s*\.?\s*(\d+(?:\.\d+)*)\b/i
const NUMBERED = /^(\d{1,3})\.(?!\d)\s*\S/
const CAPTION = /^(?:Fig\.?|Figure|Table)\s*\d+(?:\.\d+)*\b/i
const ANSWERS = /^(?:answers?|solutions?|hints?)\b/
const BARE_NUMBER = /^(?:page\s*)?(?:\d{1,4}|[ivxlcdm]{1,7})$/i
const KIND: Record<string, UnitKind> = {
  q: 'question',
  question: 'question',
  problem: 'problem',
  exercise: 'problem',
  example: 'example',
  definition: 'definition',
  theorem: 'theorem',
  lemma: 'theorem',
  solution: 'solution',
  answer: 'solution',
}

// Body-relative thresholds.
const HEADING_RATIO = 1.15
const BODYISH_RATIO = 0.92
// Running headers/footers: within this share of the page height from the top / bottom.
const TOP_BAND = 0.14
const BOTTOM_BAND = 0.08
// A TOC page: at least this many lines, this share ending in a page number or dot leaders.
const TOC_MIN_LINES = 6
const TOC_SHARE = 0.4
// Units longer than this are split at page boundaries (also the passage budget per unit).
export const MAX_UNIT_PAGES = 3

/** "2.2 Derivatives" / "Chapter 5 True or False…" → "derivatives" / "true or false…". */
export function normaliseSection(title: string): string {
  return title
    .toLowerCase()
    .replace(/^\s*(?:(?:chapter|section|unit|part)\s*[.:–—-]?\s*)?(?:\d+(?:\.\d+)*\.?|[ivxl]+\.?)(?=[\s.:–—-]|$)\s*[.:–—-]?\s*/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

const marginKey = (text: string) => text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

/** Whether a line ends in a page number set well apart from its text, or in dot leaders. */
function tocLine(line: Line, items: readonly StructItem[]): boolean {
  if (/(?:\.\s*){4,}\s*[\divxlc]*$/i.test(line.text)) return true
  if (line.items.length < 2) return false
  const last = items[line.items.at(-1) as number]
  const prev = items[line.items.at(-2) as number]
  return /^\s*(?:\d{1,4}|[ivxlc]{1,6})\s*$/i.test(last.str) && last.transform[4] - (prev.transform[4] + prev.width) >= 2 * size(last)
}

interface PageInfo {
  geo: PageGeometry
  lines: Line[]
  margin: Set<number>
  toc: boolean
  clusters: Box[]
}

/** Page-label candidates from a page's header/footer lines. */
function headerNumbers(info: PageInfo): number[] {
  const out: number[] = []
  for (const i of info.margin) {
    const t = info.lines[i].text
    const m = /^(\d{1,4})$/.exec(t) ?? /^(\d{1,4})\s/.exec(t) ?? /\s(\d{1,4})$/.exec(t)
    if (m) out.push(Number(m[1]))
  }
  return out
}

/**
 * Printed page labels: pdf.js's own (the PDF's /PageLabels) when present; otherwise a page
 * number found in the header/footer, accepted only when the offset from the PDF page index is
 * the same on at least 3 pages. Null for a page without one.
 */
export function pageLabelsFrom(pdfLabels: readonly string[] | null, candidates: readonly number[][]): (string | null)[] {
  const n = candidates.length
  if (pdfLabels && pdfLabels.length === n) return pdfLabels.map((l) => (l ? l : null))
  const offsets = new Map<number, number>()
  candidates.forEach((nums, i) => {
    for (const off of new Set(nums.map((v) => v - (i + 1)))) offsets.set(off, (offsets.get(off) ?? 0) + 1)
  })
  let best: number | null = null
  for (const [off, count] of offsets) if (count >= 3 && (best === null || count > (offsets.get(best) ?? 0))) best = off
  return candidates.map((nums, i) => (best !== null && nums.includes(i + 1 + best) ? String(i + 1 + best) : null))
}

/** "page 18", or "p. 20 (PDF page 26)" when the printed label differs. */
export function pageName(page: number, labels: readonly (string | null)[] | undefined): string {
  const label = labels?.[page - 1]
  return label && label !== String(page) ? `p. ${label} (PDF page ${page})` : `page ${page}`
}

/** A unit's page span: "page 18 to page 19", "p. 20 (PDF page 26)". */
export const unitPages = (u: { startPage: number; endPage: number; pageLabels: readonly (string | null)[] }) =>
  u.startPage === u.endPage ? unitPageName(u, u.startPage) : `${unitPageName(u, u.startPage)} to ${unitPageName(u, u.endPage)}`

/** pageName for a page of a unit (its pageLabels run from startPage to endPage). */
export function unitPageName(unit: { startPage: number; pageLabels: readonly (string | null)[] }, page: number): string {
  const label = unit.pageLabels[page - unit.startPage]
  return label && label !== String(page) ? `p. ${label} (PDF page ${page})` : `page ${page}`
}

/** A page's drawings and images, merged into clusters (page-size backgrounds dropped). */
export function pageClusters(geo: Pick<PageGeometry, 'view' | 'images' | 'paths'>): Box[] {
  const pageArea = area(geo.view)
  const pieces = [...geo.images.filter((b) => area(b) < 0.8 * pageArea), ...mergeBoxes(geo.paths.filter((b) => area(b) < 0.8 * pageArea), 10)]
  return mergeBoxes(pieces, 0).filter((b) => area(b) < 0.8 * pageArea)
}

// ---- the document pass -----------------------------------------------------------------

interface Building {
  draft: UnitDraft
  lines: { page: number; line: number }[]
  sectionId: number
  inAnswers: boolean
}

/** The structure of a whole document. `pdfLabels`: pdf.js getPageLabels(). */
export function analyzeDocument(pages: readonly PageGeometry[], pdfLabels: readonly string[] | null = null): DocStructure {
  // Lines, body size and font.
  const infos: PageInfo[] = pages.map((geo) => ({ geo, lines: geo.lines ?? buildLines(geo.items, geo.view), margin: new Set(), toc: false, clusters: [] }))
  const sizes: [number, number][] = []
  const fonts: [string, number][] = []
  for (const { geo } of infos)
    for (const it of geo.items)
      if (!blank(it.str) && upright(it)) {
        sizes.push([Math.round(size(it)), it.str.length])
      }
  const body = weightedMode(sizes) ?? 10
  for (const { geo } of infos)
    for (const it of geo.items) if (!blank(it.str) && Math.abs(Math.round(size(it)) - body) <= 0.5) fonts.push([it.fontName ?? '', it.str.length])
  const bodyFont = weightedMode(fonts) ?? ''

  // Running headers/footers: in the top/bottom band, and either a bare page number or the same
  // text (digits aside) on at least 3 pages.
  const inBand = (info: PageInfo, l: Line) => {
    const [, y0, , y1] = info.geo.view
    const h = y1 - y0
    const base = l.box[1] + 0.25 * l.size
    return base > y1 - TOP_BAND * h || base < y0 + BOTTOM_BAND * h
  }
  const keyCount = new Map<string, number>()
  for (const info of infos) {
    for (const key of new Set(info.lines.filter((l) => inBand(info, l)).map((l) => marginKey(l.text)))) keyCount.set(key, (keyCount.get(key) ?? 0) + 1)
  }
  for (const info of infos) {
    info.lines.forEach((l, i) => {
      // A large line that repeats ("UNIT – III" atop each unit's first page) is a heading, not a running header.
      if (inBand(info, l) && (BARE_NUMBER.test(l.text) || (l.size <= 1.1 * body && (keyCount.get(marginKey(l.text)) ?? 0) >= 3))) info.margin.add(i)
    })
    const content = info.lines.filter((_, i) => !info.margin.has(i))
    info.toc = content.length >= TOC_MIN_LINES && content.filter((l) => tocLine(l, info.geo.items)).length >= TOC_SHARE * content.length
    info.clusters = info.geo.clusters ?? pageClusters(info.geo)
  }
  const pageLabels = pageLabelsFrom(pdfLabels, infos.map(headerNumbers))

  // Line classes.
  const isCaption = (l: Line) => CAPTION.test(l.text) && l.size <= body * 1.05
  const isHeading = (l: Line) => l.size >= HEADING_RATIO * body && /\p{L}.*\p{L}/u.test(l.text) && l.text.length <= 150 && !isCaption(l)
  const headingSizes = [...new Set(infos.flatMap((info) => info.lines.filter((l, i) => !info.margin.has(i) && isHeading(l)).map((l) => l.size)))].sort(
    (a, b) => b - a,
  )
  const levelOf = (l: Line) => headingSizes.indexOf(l.size)
  const keywordMatch = (l: Line) => KEYWORD.exec(l.text) ?? (l.font !== bodyFont ? KEYWORD_BOLD.exec(l.text) : null)
  let keywordCount = 0
  for (const info of infos) if (!info.toc) keywordCount += info.lines.filter((l, i) => !info.margin.has(i) && keywordMatch(l)).length
  const numbered = keywordCount < 3
  const isMinorHeading = (l: Line, items: readonly StructItem[]) =>
    !isHeading(l) &&
    l.size >= 0.9 * body &&
    l.font !== bodyFont &&
    l.items.every((i) => (items[i].fontName ?? '') === l.font) &&
    l.text.length <= 80 &&
    /\p{L}{2}/u.test(l.text) &&
    !keywordMatch(l) &&
    !isCaption(l)

  // Units.
  const units: Building[] = []
  const stack: { level: number; title: string; id: number }[] = []
  let sectionCounter = 0
  let lastNumber = 0
  // A question/problem/solution owns what follows until the next heading: an "Example 1" or
  // "Definition" inside a Q answer stays part of that answer instead of splitting it.
  let owner = false
  // A unit's title: its first line as the maths rebuild reads it ("f^(′)(2)", "(1)/(x)").
  const rebuiltLine = (page: number, line: number) => {
    const info = infos[page - 1]
    const own = new Set(info.lines[line].items)
    const { text, item } = info.geo.layout
    let out = ''
    let pending = ''
    for (let k = 0; k < text.length; k++) {
      if (item[k] < 0) pending += text[k]
      else if (own.has(item[k])) {
        if (out) out += pending
        pending = ''
        out += text[k]
      } else pending = ''
    }
    return out.replace(/\s+/g, ' ').trim() || info.lines[line].text
  }
  const start = (page: number, line: number, kind: UnitKind, lineText: string, number?: string) => {
    const title = kind === 'toc' ? lineText : rebuiltLine(page, line)
    const inner = stack.at(-1)
    const inAnswers = stack.some((h) => ANSWERS.test(normaliseSection(h.title)))
    const k: UnitKind = inAnswers && (kind === 'problem' || kind === 'question') ? 'solution' : kind
    units.push({
      draft: {
        title: title.slice(0, 160),
        kind: k,
        ...(number ? { number } : {}),
        ...(inner ? { section: normaliseSection(inner.title) } : {}),
        startPage: page,
        endPage: page,
        pageLabels: [],
        regions: [],
        parts: [],
        captions: [],
        figures: [],
        headings: [],
      },
      lines: [{ page, line }],
      sectionId: inner?.id ?? -1,
      inAnswers,
    })
  }
  for (const info of infos) {
    const { page } = info.geo
    const content = info.lines.map((_, i) => i).filter((i) => !info.margin.has(i))
    if (info.toc) {
      const cur = units.at(-1)
      if (cur?.draft.kind === 'toc' && cur.draft.endPage === page - 1) content.forEach((line) => cur.lines.push({ page, line }))
      else if (content.length > 0) {
        start(page, content[0], 'toc', info.lines[content[0]].text)
        content.slice(1).forEach((line) => units.at(-1)?.lines.push({ page, line }))
      }
      continue
    }
    // Columns: the leftmost content line start per column, for numbered markers.
    const minX = [0, 1, 2].map((c) => Math.min(...content.filter((i) => info.lines[i].col === c).map((i) => info.lines[i].box[0])))
    let prevHeading: number | null = null
    for (const i of content) {
      const l = info.lines[i]
      if (isHeading(l)) {
        const prev = prevHeading !== null ? info.lines[prevHeading] : null
        // A heading wrapped onto the next line, or "Chapter 6" over its title: one heading.
        if (prev && Math.abs(prev.size - l.size) <= 0.5 && prev.box[1] - l.box[3] <= 2.4 * l.size && units.length > 0) {
          const cur = units[units.length - 1]
          cur.draft.title = `${cur.draft.title} ${l.text}`.slice(0, 160)
          cur.lines.push({ page, line: i })
          const top = stack.at(-1)
          if (top) top.title = cur.draft.title
          if (cur.draft.kind === 'section') cur.draft.section = normaliseSection(cur.draft.title)
          prevHeading = i
          continue
        }
        const level = levelOf(l)
        while (stack.length > 0 && (stack.at(-1) as { level: number }).level >= level) stack.pop()
        stack.push({ level, title: l.text, id: ++sectionCounter })
        lastNumber = 0
        owner = false
        start(page, i, 'section', l.text)
        prevHeading = i
        continue
      }
      prevHeading = null
      const kw = keywordMatch(l)
      const kind = kw ? KIND[kw[1].toLowerCase()] : null
      const rank1 = kind === 'question' || kind === 'problem' || kind === 'solution'
      if (kw && kind && (rank1 || !owner)) {
        if (rank1) owner = true
        start(page, i, kind, l.text, kw[2])
        continue
      }
      const nm = numbered ? NUMBERED.exec(l.text) : null
      if (nm && l.box[0] <= minX[l.col] + 40) {
        const n = Number(nm[1])
        if ((lastNumber === 0 && n === 1) || (lastNumber > 0 && n > lastNumber && n <= lastNumber + 5)) {
          lastNumber = n
          owner = true
          start(page, i, 'problem', l.text, String(n))
          continue
        }
      }
      if (units.length === 0) start(page, i, 'section', l.text)
      else units[units.length - 1].lines.push({ page, line: i })
      const cur = units[units.length - 1].draft
      if (kw || isMinorHeading(l, info.geo.items)) cur.headings.push(l.text)
    }
  }

  // Split long units at page boundaries.
  const split: Building[] = []
  for (const u of units) {
    const pagesOf = [...new Set(u.lines.map((x) => x.page))]
    if (pagesOf.length <= MAX_UNIT_PAGES) {
      split.push(u)
      continue
    }
    for (let k = 0; k < pagesOf.length; k += MAX_UNIT_PAGES) {
      const group = new Set(pagesOf.slice(k, k + MAX_UNIT_PAGES))
      split.push({
        ...u,
        draft: {
          ...u.draft,
          title: k === 0 ? u.draft.title : `${u.draft.title} (cont.)`,
          headings: k === 0 ? u.draft.headings : [],
          regions: [],
          parts: [],
          captions: [],
          figures: [],
        },
        lines: u.lines.filter((x) => group.has(x.page)),
      })
    }
  }

  // Item → unit, then each character of the rebuilt text → unit (inserted characters take the
  // next real character's unit; a page with no lines carries the previous page's last unit).
  const itemUnit = infos.map((info) => {
    const a = new Int32Array(info.geo.items.length).fill(-1)
    for (const i of info.margin) for (const it of info.lines[i].items) a[it] = -2
    return a
  })
  split.forEach((u, ui) => {
    for (const { page, line } of u.lines) for (const it of infos[page - 1].lines[line].items) itemUnit[page - 1][it] = ui
  })
  let carried = split.length > 0 ? 0 : -1
  const charUnit = infos.map((info, p) => {
    const { item } = info.geo.layout
    const out = new Int32Array(item.length)
    for (let k = 0; k < item.length; k++) out[k] = item[k] >= 0 ? itemUnit[p][item[k]] : -1
    let next = -1
    for (let k = out.length - 1; k >= 0; k--) {
      if (out[k] >= 0) next = out[k]
      else if (out[k] === -1 && next >= 0) out[k] = next
    }
    for (let k = 0; k < out.length; k++) {
      if (out[k] >= 0) carried = out[k]
      else if (out[k] === -1) out[k] = carried
    }
    // Header/footer characters belong to no unit.
    for (let k = 0; k < out.length; k++) if (out[k] === -2) out[k] = -1
    return out
  })

  // Texts, regions, captions, figures.
  const drawn = ownedDrawings(infos, itemUnit)
  split.forEach((u, ui) => {
    const d = u.draft
    const own = drawn.get(ui) ?? []
    const pagesOf = [...new Set([...u.lines, ...own].map((x) => x.page))].sort((a, b) => a - b)
    d.startPage = pagesOf[0]
    d.endPage = pagesOf[pagesOf.length - 1]
    d.pageLabels = Array.from({ length: d.endPage - d.startPage + 1 }, (_, k) => pageLabels[d.startPage + k - 1] ?? null)
    for (const p of pagesOf) {
      const { text } = infos[p - 1].geo.layout
      const cu = charUnit[p - 1]
      let s = ''
      for (let k = 0; k < text.length; k++) if (cu[k] === ui) s += text[k]
      s = s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
      if (s) d.parts.push({ page: p, text: s })
      // Regions: one box per column the unit occupies on the page.
      const byCol = new Map<number, Box>()
      for (const { line } of u.lines.filter((x) => x.page === p)) {
        const l = infos[p - 1].lines[line]
        byCol.set(l.col, byCol.has(l.col) ? union(byCol.get(l.col) as Box, l.box) : l.box)
      }
      // …grown to every drawing of the unit: a table's frame reaches past its text.
      for (const { box, col } of own.filter((x) => x.page === p)) byCol.set(col, byCol.has(col) ? union(byCol.get(col) as Box, box) : box)
      const regions = [...byCol.values()]
      const figs = unitFigures(infos[p - 1], u.lines.filter((x) => x.page === p).map((x) => x.line), body, isCaption, isHeading, keywordMatch)
      for (const f of figs) {
        d.figures.push(f)
        if (f.caption) d.captions.push(f.caption)
        const r = regions.findIndex((b) => intersects(b, f.box, body))
        if (r >= 0) regions[r] = union(regions[r], f.box)
        else regions.push(f.box)
      }
      for (const box of regions) d.regions.push({ page: p, box })
    }
  })

  // Problem ↔ solution links: the k-th problem section titled T pairs with the k-th answer
  // section titled T (only when both have the same count), and problem N with entry N (only
  // when N is unique in both). Anything less certain is left unlinked.
  const sectionsOf = (answers: boolean) => {
    const byTitle = new Map<string, number[]>()
    split.forEach((u) => {
      const kindOk = answers ? u.draft.kind === 'solution' : u.draft.kind === 'problem' || u.draft.kind === 'question'
      if (!kindOk || u.inAnswers !== answers || !u.draft.section || !u.draft.number || u.sectionId < 0) return
      const ids = byTitle.get(u.draft.section) ?? []
      if (!ids.includes(u.sectionId)) ids.push(u.sectionId)
      byTitle.set(u.draft.section, ids)
    })
    return byTitle
  }
  const problemSections = sectionsOf(false)
  const answerSections = sectionsOf(true)
  const byNumber = (sectionId: number, answers: boolean) => {
    const m = new Map<string, number[]>()
    split.forEach((u, i) => {
      if (u.sectionId !== sectionId || u.inAnswers !== answers || !u.draft.number) return
      if (u.draft.title.endsWith('(cont.)')) return
      m.set(u.draft.number, [...(m.get(u.draft.number) ?? []), i])
    })
    return m
  }
  for (const [title, ps] of problemSections) {
    const as = answerSections.get(title)
    if (!as || as.length !== ps.length) continue
    ps.forEach((pid, k) => {
      const probs = byNumber(pid, false)
      const sols = byNumber(as[k], true)
      for (const [num, pi] of probs) {
        const si = sols.get(num)
        if (pi.length !== 1 || !si || si.length !== 1) continue
        split[pi[0]].draft.linked = si[0]
        split[si[0]].draft.linked = pi[0]
      }
    })
  }

  return {
    units: split.map((u) => u.draft),
    charUnit,
    pageLabels,
    tocPages: infos.filter((i) => i.toc).map((i) => i.geo.page),
  }
}

// ---- figures ---------------------------------------------------------------------------

const MIN_FIGURE_W = 40
const MIN_FIGURE_H = 30
// The same box on this many pages is running art (a logo, a page border), not a figure.
const RUNNING_ART_PAGES = 3

/**
 * v2.0 "nothing skipped": which unit each drawing or image of at least 40 × 30 pt belongs to,
 * caption or not, so its crop always covers it. The unit whose lines it holds (a frame around
 * several units: each gets the frame's width, and the first and last its top and bottom edge);
 * else the unit of the last line above it in its column, or of the page before.
 */
function ownedDrawings(infos: readonly PageInfo[], itemUnit: readonly Int32Array[]): Map<number, { page: number; box: Box; col: Line['col'] }[]> {
  const out = new Map<number, { page: number; box: Box; col: Line['col'] }[]>()
  const key = (b: Box) => b.map(Math.round).join()
  const seen = new Map<string, number>()
  for (const info of infos) for (const c of info.clusters) seen.set(key(c), (seen.get(key(c)) ?? 0) + 1)
  let carried = -1
  infos.forEach((info, p) => {
    const page = info.geo.page
    const lines = info.lines.flatMap((l, i) => {
      const unit = info.margin.has(i) ? -1 : (itemUnit[p][l.items[0]] ?? -1)
      return unit >= 0 ? [{ ...l, unit }] : []
    })
    const give = (unit: number, box: Box, col: Line['col']) => out.set(unit, [...(out.get(unit) ?? []), { page, box, col }])
    for (const c of info.toc ? [] : info.clusters) {
      if (c[2] - c[0] < MIN_FIGURE_W || c[3] - c[1] < MIN_FIGURE_H) continue
      const within = lines.filter((l) => centreIn(l.box, c))
      if (within.length === 0) {
        if ((seen.get(key(c)) ?? 0) >= RUNNING_ART_PAGES) continue
        const above = lines.filter((l) => l.box[1] >= c[3] - 2 && (l.col === 0 || (l.box[0] <= c[2] && l.box[2] >= c[0])))
        const last = above.length > 0 ? above.reduce((a, b) => (b.box[1] < a.box[1] ? b : a)) : null
        const unit = last?.unit ?? carried
        if (unit >= 0) give(unit, c, last?.col ?? 0)
        continue
      }
      const ids = [...new Set(within.map((l) => l.unit))]
      ids.forEach((unit, k) => {
        const mine = within.filter((l) => l.unit === unit)
        const text = mine.map((l) => l.box).reduce(union)
        give(unit, [c[0], k === ids.length - 1 ? c[1] : text[1], c[2], k === 0 ? c[3] : text[3]], mine[0].col)
      })
    }
    carried = lines.at(-1)?.unit ?? carried
  })
  return out
}

/**
 * The figures of one unit on one page, in reading order. Caption-driven: for each "Fig. N" /
 * "Table N" caption line of the unit, the band between the caption and the nearest body-text
 * line or heading above it (below it, for a figure captioned on top; tables try below first)
 * — every drawing and every text line in that band, plus the caption: labels outside the
 * drawn shapes and unruled text tables come along, so nothing is clipped. A drawn box whose
 * only text is a heading or marker line (a banner) is never a figure. With no caption on the
 * page, the drawings inside the unit's own text extent, grown to include their labels.
 */
interface FigureContext {
  content: number[]
  boundary: boolean[]
  bodyish: boolean[]
  caption: boolean[]
  figureClusters: Box[]
}
const figureContexts = new WeakMap<PageInfo, FigureContext>()

function figureContext(
  info: PageInfo,
  body: number,
  isCaption: (l: Line) => boolean,
  isHeading: (l: Line) => boolean,
  keywordMatch: (l: Line) => RegExpExecArray | null,
): FigureContext {
  const cached = figureContexts.get(info)
  if (cached) return cached
  const { lines, margin, clusters } = info
  const content = lines.map((_, i) => i).filter((i) => !margin.has(i))
  const caption = lines.map(isCaption)
  const boundary = lines.map((l) => isHeading(l) || keywordMatch(l) !== null)
  const bodyish = lines.map((l, i) => l.size >= BODYISH_RATIO * body && !caption[i] && !clusters.some((c) => centreIn(l.box, c, 2)))
  // A banner: a short drawn box around a heading or marker line (with perhaps a subtitle).
  const banner = (c: Box) => c[3] - c[1] <= 5 * body && content.some((i) => boundary[i] && centreIn(lines[i].box, c, 2))
  const ctx = { content, boundary, bodyish, caption, figureClusters: clusters.filter((c) => !banner(c)) }
  figureContexts.set(info, ctx)
  return ctx
}

function unitFigures(
  info: PageInfo,
  unitLines: number[],
  body: number,
  isCaption: (l: Line) => boolean,
  isHeading: (l: Line) => boolean,
  keywordMatch: (l: Line) => RegExpExecArray | null,
): UnitFigure[] {
  const { lines, margin, geo } = info
  const page = geo.page
  const ctx = figureContext(info, body, isCaption, isHeading, keywordMatch)
  const { content, figureClusters } = ctx
  const grow = (box: Box): Box => {
    let out = box
    for (let pass = 0; pass < 2; pass++)
      for (const i of content) {
        if (!ctx.bodyish[i] && !ctx.boundary[i] && intersects(lines[i].box, out, 0.5 * body)) out = union(out, lines[i].box)
      }
    const v = geo.view
    return [Math.max(v[0], out[0]), Math.max(v[1], out[1]), Math.min(v[2], out[2]), Math.min(v[3], out[3])]
  }

  const out: UnitFigure[] = []
  const captions = unitLines.filter((i) => !margin.has(i) && ctx.caption[i])
  const used = new Set<number>()
  for (const ci of captions) {
    if (used.has(ci)) continue
    const cap = lines[ci]
    // Continuation lines: directly below, same font and size, not body text.
    let capBox = cap.box
    const capText = [cap.text]
    const at = content.indexOf(ci)
    for (let k = at + 1; k < content.length; k++) {
      const l = lines[content[k]]
      if (l.font !== cap.font || Math.abs(l.size - cap.size) > 0.5 || capBox[1] - l.box[3] > 1.0 * l.size || ctx.caption[content[k]]) break
      if (l.size >= BODYISH_RATIO * body && l.font === '') break
      capBox = union(capBox, l.box)
      capText.push(l.text)
      used.add(content[k])
    }
    const overlapsX = (l: Line) => l.col === cap.col || l.col === 0 || cap.col === 0
    const stops = content.filter((i) => i !== ci && !used.has(i) && overlapsX(lines[i]) && (ctx.bodyish[i] || ctx.boundary[i] || ctx.caption[i]))
    const above = stops.map((i) => lines[i].box[1]).filter((y) => y > capBox[3])
    const below = stops.map((i) => lines[i].box[3]).filter((y) => y < capBox[1])
    const band = (lo: number, hi: number) => {
      const cs = figureClusters.filter((c) => (c[1] + c[3]) / 2 > lo && (c[1] + c[3]) / 2 < hi && c[0] <= capBox[2] + 40 && c[2] >= capBox[0] - 40)
      const ls = content.filter((i) => {
        const l = lines[i]
        const cy = (l.box[1] + l.box[3]) / 2
        return i !== ci && !used.has(i) && cy > lo && cy < hi && !ctx.caption[i]
      })
      return { cs, ls }
    }
    const up = band(capBox[3], above.length > 0 ? Math.min(...above) : geo.view[3])
    const down = band(below.length > 0 ? Math.max(...below) : geo.view[1], capBox[1])
    const ok = (b: { cs: Box[]; ls: number[] }) => b.cs.length > 0 || b.ls.length >= 2
    const order = /^table/i.test(cap.text) ? [down, up] : [up, down]
    const pick = order.find(ok)
    if (!pick) continue
    let box = capBox
    for (const c of pick.cs) box = union(box, c)
    for (const i of pick.ls) box = union(box, lines[i].box)
    out.push({ page, box: grow(box), caption: capText.join(' ') })
  }
  if (captions.length === 0 && unitLines.length > 0) {
    // No caption: drawings within the unit's own text extent on this page.
    let extent: Box | null = null
    for (const i of unitLines) if (!margin.has(i)) extent = extent ? union(extent, lines[i].box) : lines[i].box
    if (extent) {
      const ext = extent as Box
      for (const c of figureClusters) {
        if (c[2] - c[0] < MIN_FIGURE_W || c[3] - c[1] < MIN_FIGURE_H) continue
        // A shaded code listing, an output box, an inline-code highlight or a callout is
        // text, already in the unit's own crop: body-size text inside, or a full-width box
        // with any text, or text over 12% of its area.
        const inside = content.filter((i) => centreIn(lines[i].box, c, 2))
        if (inside.some((i) => lines[i].size >= BODYISH_RATIO * body)) continue
        if (inside.length > 0 && c[2] - c[0] >= 0.75 * (geo.view[2] - geo.view[0])) continue
        if (inside.reduce((n, i) => n + area(lines[i].box), 0) > 0.12 * area(c)) continue
        const cy = (c[1] + c[3]) / 2
        if (cy < ext[1] - 0.5 * body || cy > ext[3] + 0.5 * body) continue
        out.push({ page, box: grow(c), caption: '' })
      }
    }
  }
  // Reading order: top to bottom (left column before right).
  return out.sort((a, b) => b.box[3] - a.box[3])
}

/** Every unit a page-text range [start, end) covers, the one with most of its characters first. */
export function unitsOfRange(charUnit: Int32Array | undefined, start: number, end: number): number[] {
  if (!charUnit) return []
  const counts = new Map<number, number>()
  for (let k = Math.max(0, start); k < Math.min(end, charUnit.length); k++) if (charUnit[k] >= 0) counts.set(charUnit[k], (counts.get(charUnit[k]) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([u]) => u)
}

/** The unit of most of a page-text range [start, end), or -1. */
export const unitOfRange = (charUnit: Int32Array | undefined, start: number, end: number): number => unitsOfRange(charUnit, start, end)[0] ?? -1
