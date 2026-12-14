import { shouldRerankPassages } from './searchModels'
// v1.7 retrieval over units. Search still runs over the stored windows (hybrid BM25 +
// embeddings, then the reranker); each hit is mapped to its unit, units are ordered by their
// best window with a boost for a title that matches the question, and table-of-contents
// pages are kept out of the top slots. The model gets the whole matched unit, page by page,
// within the Worker's budget (5 passages of ≤2,000 characters) and with explicit truncation
// markers, followed by a problem's linked solution. Pure except resolveUnits (IndexedDB).

import { bm25Score, tokenize } from './bm25'
import { searchForm } from './mathText'
import { applyRerank } from './reranker'
import { getUnitsByIds, getUnitsForDocument, type ChunkRecord, type UnitRecord } from './db'
import type { ScoredChunk } from './retrieval'

// A unit whose title holds every content word of the question moves up this many places.
const TITLE_SLOTS = 3
// TOC units never take one of the first this-many places.
const TOP_SLOTS = 3
// The Worker's limits (worker/src/validate.ts MAX_CHUNKS / MAX_CHUNK_TEXT_LENGTH).
export const MAX_PASSAGES = 5
export const MAX_PASSAGE_CHARS = 2000
// Pages of the top unit sent (MAX_UNIT_PAGES in pageStructure.ts), and of a linked unit.
const TOP_UNIT_PASSAGES = 3
const LINKED_PASSAGES = 2

// One passage of the answer request (answerRequest.ts Passage, same shape; not
// imported, so this module stays free of Vite-only code for the Node evals).
export interface Passage {
  text: string
  page: number
  score: number
  documentId: string
}

const TRUNCATED = ' […truncated]'
const CONTINUES = ' […continues on later pages, not included]'

// Question words every exam title shares ("Explain…", "Describe about…"): not evidence.
const STOP = new Set(
  'the and for are was were what which who whom how why when where with without about from into onto that this these those than then there their them they its his her our your you can could would should will shall may might must does did has have had not but any all each per via also such using use used give write explain describe discuss briefly short notes note define state show find list mention elaborate'.split(
    ' ',
  ),
)

const contentWords = (text: string) => [...new Set(tokenize(text).filter((w) => w.length >= 3 && !STOP.has(w)))]

/** Share of the question's content words found in `text` (0–1). */
export function coverage(question: string, text: string): number {
  const q = contentWords(question)
  if (q.length === 0) return 0
  const t = new Set(tokenize(text))
  return q.filter((w) => t.has(w)).length / q.length
}

// A unit up to this long is compared whole; a longer one by its title and the matched window.
const WHOLE_UNIT_CHARS = 1500

const unitText = (u: UnitRecord) => u.parts.map((p) => p.text).join(' ')
const unitsOf = (chunk: ChunkRecord, units: ReadonlyMap<string, UnitRecord>) =>
  (chunk.unitIds ?? (chunk.unitId ? [chunk.unitId] : [])).flatMap((id) => (units.has(id) ? [units.get(id) as UnitRecord] : []))

/**
 * The units to score against the question: those sharing a window with another unit (short
 * numbered problems share one 200-token window), each as its title and text (or, when long,
 * its title and that window). Windows of a single unit need no extra scoring.
 */
export function sharedWindowUnits(pool: readonly ScoredChunk<ChunkRecord>[], units: ReadonlyMap<string, UnitRecord>): { id: string; text: string }[] {
  const out = new Map<string, string>()
  for (const { chunk } of pool) {
    const known = unitsOf(chunk, units)
    if (known.length < 2) continue
    for (const u of known) {
      if (out.has(u.id)) continue
      const whole = unitText(u)
      out.set(u.id, searchForm(`${u.title}\n${whole.length <= WHOLE_UNIT_CHARS ? whole : chunk.text}`))
    }
  }
  return [...out].map(([id, text]) => ({ id, text }))
}

/**
 * From windows in their final order (hybrid search, then the reranker) to units: each window
 * contributes its unit — or, when it spans several, all of them, best first by `unitScores`
 * (the reranker's, for English) or else by BM25 against the question. A unit whose title holds
 * the question's content words moves up TITLE_SLOTS places; TOC units are kept out of the
 * first TOP_SLOTS. One window per unit, its chunk carrying that unit's id. A pool without
 * units is returned as ranked, so documents read before v1.7 rank exactly as before.
 */
export function rankUnits(
  windows: readonly ScoredChunk<ChunkRecord>[],
  units: ReadonlyMap<string, UnitRecord>,
  question: string,
  topK: number,
  unitScores?: ReadonlyMap<string, number>,
): ScoredChunk<ChunkRecord>[] {
  if (!windows.some(({ chunk }) => unitsOf(chunk, units).length > 0)) return windows.slice(0, topK)
  // Each unit's score: its window's, when the window is its alone; its own text's, when it
  // shares the window (a shared window's score says nothing about which of its units matched).
  // Without reranker scores (non-English): window order, siblings by BM25.
  const best = new Map<string, { hit: ScoredChunk<ChunkRecord>; unit?: UnitRecord; score: number; i: number }>()
  let i = 0
  // Without scores, a shared window's other units come after every window's best unit.
  const deferred: { hit: ScoredChunk<ChunkRecord>; unit: UnitRecord }[] = []
  for (const hit of windows) {
    let known = unitsOf(hit.chunk, units)
    if (known.length === 0) {
      if (!best.has(hit.chunk.id)) best.set(hit.chunk.id, { hit, score: unitScores ? hit.score : -i, i: i++ })
      continue
    }
    if (known.length > 1 && !unitScores) {
      const bm = new Map(bm25Score(question, known.map((u) => ({ id: u.id, text: `${u.title} ${unitText(u)}` }))).map((r) => [r.id, r.score]))
      known = [...known].sort((a, b) => (bm.get(b.id) ?? 0) - (bm.get(a.id) ?? 0))
    }
    if (!unitScores) {
      const fresh = known.filter((u) => !best.has(u.id))
      fresh.slice(1).forEach((unit) => deferred.push({ hit, unit }))
      known = fresh.slice(0, 1)
    }
    for (const unit of known) {
      const score = unitScores ? (known.length > 1 ? (unitScores.get(unit.id) ?? -Infinity) : hit.score) : -i
      const prev = best.get(unit.id)
      if (!prev || score > prev.score) best.set(unit.id, { hit: { chunk: { ...hit.chunk, unitId: unit.id }, score: unitScores ? score : hit.score }, unit, score, i: prev?.i ?? i })
      i++
    }
  }
  for (const { hit, unit } of deferred) {
    if (!best.has(unit.id)) best.set(unit.id, { hit: { chunk: { ...hit.chunk, unitId: unit.id }, score: hit.score }, unit, score: -i, i: i++ })
  }
  const list = [...best.values()].sort((a, b) => b.score - a.score || a.i - b.i)
  const placed = list.map((g, k) => {
    const u = g.unit
    const boost = u && u.kind !== 'toc' ? Math.max(coverage(question, u.title), 0.5 * coverage(question, u.headings.join(' '))) : 0
    return { ...g, k, place: k - TITLE_SLOTS * boost }
  })
  const order = placed.sort((a, b) => a.place - b.place || a.k - b.k)
  const toc = order.filter((g) => g.unit?.kind === 'toc')
  const rest = order.filter((g) => g.unit?.kind !== 'toc')
  const out = [...rest.slice(0, TOP_SLOTS), ...[...rest.slice(TOP_SLOTS), ...toc].sort((a, b) => a.place - b.place || a.k - b.k)]
  return out.slice(0, topK).map((g) => g.hit)
}

export type RerankFn = (question: string, items: { id: string; text: string }[]) => Promise<{ id: string; score: number }[]>

/**
 * QueryPanel's ranking, shared with the evals: hybrid `candidates` (window order) → the
 * reranker, when given, over the windows plus the units that share a window (one call) →
 * rankUnits. A reranker failure keeps hybrid order. `onRerankError` sees the error.
 */
export async function rankWithUnits(
  candidates: readonly ScoredChunk<ChunkRecord>[],
  units: ReadonlyMap<string, UnitRecord>,
  question: string,
  topK: number,
  rerank?: RerankFn,
): Promise<ScoredChunk<ChunkRecord>[]> {
  let windows: ScoredChunk<ChunkRecord>[] = [...candidates]
  let unitScores: Map<string, number> | undefined
  // v1.8: the reranker is English-only; callers check the question (shouldRerank), this checks
  // the passages (an English question about Spanish notes ranked worse with it).
  if (rerank && candidates.length > topK && shouldRerankPassages(candidates.map(({ chunk }) => chunk.text))) {
    const shared = sharedWindowUnits(candidates, units)
    try {
      const scores = await rerank(question, [
        ...candidates.map(({ chunk }) => ({ id: chunk.id, text: chunk.text })),
        ...shared.map((u) => ({ id: `unit:${u.id}`, text: u.text })),
      ])
      windows = applyRerank(
        scores,
        candidates.map(({ chunk }) => chunk),
        candidates.length,
      )
      unitScores = new Map(scores.filter((x) => x.id.startsWith('unit:')).map((x) => [x.id.slice(5), x.score]))
    } catch {
      // Reranking failed (e.g. model load/inference error): hybrid order, not a failed query.
      windows = [...candidates]
    }
  }
  return rankUnits(windows, units, question, topK, unitScores)
}

/**
 * v2.0: the windows to look for the user's own question in (sourceMatch.ts). A unit is ranked by
 * one window, and that can be its tail, shared with the next example, while the one holding the
 * example's question lies before it; so each ranked unit brings its other candidate windows.
 * Numbered problems and questions don't: their own statement decides (isUnitMethod), and a
 * window of theirs holds several.
 */
export function sourceWindows(
  ranked: readonly ScoredChunk<ChunkRecord>[],
  candidates: readonly ScoredChunk<ChunkRecord>[],
  units: ReadonlyMap<string, UnitRecord>,
): ScoredChunk<ChunkRecord>[] {
  return ranked.flatMap((hit) => {
    const unitId = hit.chunk.unitId
    const kind = unitId ? units.get(unitId)?.kind : undefined
    if (!unitId || !kind || kind === 'problem' || kind === 'question' || kind === 'toc') return [hit]
    const others = candidates.filter(({ chunk }) => chunk.id !== hit.chunk.id && unitsOf(chunk, units).some((u) => u.id === unitId))
    return [hit, ...others.map(({ chunk }) => ({ chunk: { ...chunk, unitId }, score: hit.score }))]
  })
}

export interface UnitHit {
  chunk: ChunkRecord
  score: number
  unit?: UnitRecord
}

export interface UnitContext {
  hits: UnitHit[]
  /** Linked units (solutions of problems, problems of solutions), by id. */
  linked: Map<string, UnitRecord>
  /** The second hop: a solution found for the top problem when it has no link. */
  hop: UnitRecord | null
}

/** The partner shown and sent with the top unit: its link, or the second hop. */
export function partnerOf(ctx: UnitContext): UnitRecord | null {
  const top = ctx.hits[0]?.unit
  if (!top) return null
  return (top.linkedUnitId ? ctx.linked.get(top.linkedUnitId) : undefined) ?? ctx.hop
}

/**
 * Second hop (ponytail: BM25 only): the top unit is a numbered problem with no linked
 * solution — the solution unit of the same document with the same number whose text best
 * matches the problem's. Context for the model only; it never becomes a link.
 */
export function secondHop(problem: UnitRecord, candidates: readonly UnitRecord[]): UnitRecord | null {
  if (!problem.number || (problem.kind !== 'problem' && problem.kind !== 'question')) return null
  const pool = candidates.filter((u) => u.kind === 'solution' && u.number === problem.number && u.id !== problem.id)
  if (pool.length === 0) return null
  const text = (u: UnitRecord) => u.parts.map((p) => p.text).join(' ')
  const scores = bm25Score(text(problem), pool.map((u) => ({ id: u.id, text: text(u) })))
  const best = scores.reduce((a, b) => (b.score > a.score ? b : a))
  return best.score > 0 ? (pool.find((u) => u.id === best.id) ?? null) : null
}

/** The units behind these hits, their links, and the second hop (IndexedDB). */
export async function resolveUnits(chunks: readonly ScoredChunk<ChunkRecord>[]): Promise<UnitContext> {
  const ids = chunks.flatMap(({ chunk }) => (chunk.unitId ? [chunk.unitId] : []))
  const units = ids.length > 0 ? await getUnitsByIds(ids) : new Map<string, UnitRecord>()
  const hits = chunks.map(({ chunk, score }) => ({ chunk, score, unit: chunk.unitId ? units.get(chunk.unitId) : undefined }))
  const linkIds = [...units.values()].flatMap((u) => (u.linkedUnitId ? [u.linkedUnitId] : []))
  const linked = linkIds.length > 0 ? await getUnitsByIds(linkIds) : new Map<string, UnitRecord>()
  const top = hits[0]?.unit
  let hop: UnitRecord | null = null
  if (top && !top.linkedUnitId && top.number && (top.kind === 'problem' || top.kind === 'question')) {
    hop = secondHop(top, await getUnitsForDocument(top.documentId))
  }
  return { hits, linked, hop }
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** `text` within `max` characters: whole, or a window around `focus` with markers. */
export function clip(text: string, max: number, focus?: string): string {
  if (text.length <= max) return text
  const room = max - TRUNCATED.length - 4
  let start = 0
  if (focus) {
    const at = text.indexOf(squash(focus).slice(0, 60))
    if (at > 0) start = Math.max(0, Math.min(at - Math.floor(room / 4), text.length - room))
  }
  const end = Math.min(text.length, start + room)
  return `${start > 0 ? '[…] ' : ''}${text.slice(start, end)}${end < text.length ? TRUNCATED : ''}`
}

/** Splits `text` into pieces of at most `max` characters, at spaces where it can. */
export function segments(text: string, max: number): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max)
    if (cut < max / 2) cut = max
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

/**
 * A unit as at most `max` passages of ≤2,000 characters, in reading order, page by page (a
 * long page takes more than one). When it doesn't fit, the run of passages holding the matched
 * window is kept, with "[…]" where earlier text was left out and a marker where later text was.
 */
function unitPages(unit: UnitRecord, max: number, score: number, focus: ChunkRecord | null, lead = ''): Passage[] {
  const room = MAX_PASSAGE_CHARS - CONTINUES.length - lead.length - 4
  const pieces = unit.parts.flatMap((part) => segments(part.text, room).map((text) => ({ page: part.page, text })))
  let from = 0
  if (pieces.length > max && focus) {
    const needle = squash(focus.text).slice(0, 60)
    const at = pieces.findIndex((p) => p.page === focus.page && p.text.includes(needle))
    const onPage = pieces.findIndex((p) => p.page === focus.page)
    const hit = at >= 0 ? at : Math.max(0, onPage)
    from = Math.max(0, Math.min(hit, pieces.length - max))
  }
  const kept = pieces.slice(from, from + max)
  return kept.map((p, i) => {
    const before = i === 0 && from > 0 ? '[…] ' : ''
    const after = i === kept.length - 1 && from + max < pieces.length ? (kept[i].page === pieces[from + max].page ? TRUNCATED : CONTINUES) : ''
    return { text: `${i === 0 ? lead : ''}${before}${p.text}${after}`, page: p.page, score, documentId: unit.documentId }
  })
}

// A heading-delimited section can be shorter than the window that matched it (a page of short
// headed sections): the window is sent too, so the model never sees less than v1.6 sent. A
// numbered problem, question or solution is exact and is sent alone.
const withWindow = (unit: UnitRecord, window: ChunkRecord) =>
  unit.kind === 'section' && !squash(unitText(unit)).includes(squash(window.text).slice(0, 200))

/**
 * What the model is sent: the top unit (≤3 passages, a long page split in two), its linked
 * solution or problem (≤2), then each other hit's unit page holding its best window — up to 5
 * passages of ≤2,000 characters. Pages stay PDF page indices, so citations resolve as before.
 */
export function unitPassages(ctx: UnitContext): Passage[] {
  const out: Passage[] = []
  const used = new Set<string>()
  const sentWindows = new Set<string>()
  const window = (c: ChunkRecord, score: number) => {
    if (sentWindows.has(c.id)) return
    sentWindows.add(c.id)
    out.push({ text: clip(c.text, MAX_PASSAGE_CHARS), page: c.page, score, documentId: c.documentId })
  }
  const [top, ...rest] = ctx.hits
  if (!top) return out
  if (top.unit) {
    out.push(...unitPages(top.unit, TOP_UNIT_PASSAGES, top.score, top.chunk))
    used.add(top.unit.id)
    const partner = partnerOf(ctx)
    if (partner && !used.has(partner.id)) {
      const lead =
        top.unit.kind === 'solution'
          ? `(The problem this answer belongs to: ${partner.title.slice(0, 80)}) `
          : `(The book's answer for this problem${partner.number ? `, entry ${partner.number}` : ''}${partner.section ? ` under "${partner.section}"` : ''}) `
      out.push(...unitPages(partner, LINKED_PASSAGES, top.score, null, lead).slice(0, MAX_PASSAGES - out.length))
      used.add(partner.id)
    }
    if (out.length < MAX_PASSAGES && withWindow(top.unit, top.chunk)) window(top.chunk, top.score)
  } else window(top.chunk, top.score)
  for (const hit of rest) {
    if (out.length >= MAX_PASSAGES) break
    if (!hit.unit) {
      window(hit.chunk, hit.score)
      continue
    }
    if (used.has(hit.unit.id)) continue
    used.add(hit.unit.id)
    const part = hit.unit.parts.find((p) => p.page === hit.chunk.page) ?? hit.unit.parts[0]
    if (withWindow(hit.unit, hit.chunk) && (!part || part.text.length < hit.chunk.text.length)) window(hit.chunk, hit.score)
    else if (part) out.push({ text: clip(part.text, MAX_PASSAGE_CHARS, hit.chunk.text), page: part.page, score: hit.score, documentId: hit.unit.documentId })
  }
  return out.slice(0, MAX_PASSAGES)
}

/** v1.8: one whole unit as up to 5 passages (≤10,000 characters, the Worker's cap) — what
 * "Explain this" sends. */
export function wholeUnitPassages(unit: UnitRecord): Passage[] {
  return unitPages(unit, MAX_PASSAGES, 1, null)
}
