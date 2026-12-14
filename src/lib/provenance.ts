import { searchForm } from './mathText'

// v1.8 answer provenance, pure and deterministic. The model is asked (worker/src/prompt.ts,
// allowGeneral) to cite every claim taken from a passage as "(Doc N, page M)" and to wrap
// everything from general knowledge in <ai>…</ai>. Nothing here trusts that: a paragraph is
// NOTES only when it cites a page that was actually sent for this answer AND its words are
// found on that page; anything unproven falls to UNCITED, never to NOTES.
//
//   notes    cites a sent page, its content words are on that page, no new numbers
//   method   as notes, but with numbers the cited page doesn't have (the notes' method, the
//            question's values)
//   ai       only <ai>…</ai> text (plus at most a short plain lead-in)
//   uncited  anything else: no citation, a citation to a page that wasn't sent, too little
//            lexical support, or malformed tags
//   plain    a heading or a short line with no claim and no citation: no label, no effect
//            on the answer's status

export type Provenance = 'notes' | 'method' | 'ai' | 'uncited' | 'plain'

export interface Run {
  text: string
  ai: boolean
}

export interface Paragraph {
  runs: Run[]
  // Ended by a blank line, or the stream is over. An incomplete paragraph gets no label yet.
  complete: boolean
  // A stray </ai>, a nested <ai>, or an <ai> still open when the answer ended.
  malformed: boolean
}

export interface ParagraphInfo {
  kind: Provenance
  // Some of the paragraph is <ai> text (shown inline as AI even when the rest is notes).
  hasAi: boolean
}

export interface SentPassage {
  label: number
  page: number
  text: string
}

// "(Doc N, page M)", as worker/src/grounding.ts reads it — plus a list of pages in one citation
// ("Doc 1, pages 26, 104", "Doc 1, page 26 and 104"), which the model writes too. Every page
// listed must have been sent, or the paragraph is demoted.
const CITATION = /Doc\s+(\d+)[\s,]*pages?\s+(\d+(?:\s*(?:,|and|&)\s*\d+)*)/gi

/** Every (label, page) a text cites. */
function citationsIn(text: string): { label: number; page: number }[] {
  return [...text.matchAll(CITATION)].flatMap((m) => (m[2]!.match(/\d+/g) ?? []).map((page) => ({ label: Number(m[1]), page: Number(page) })))
}
const TAG = /<\s*(\/?)\s*ai\s*>/gi
// The start of a tag still arriving: "<", "</", "<a", "</ai"… held back so it never flashes.
const PARTIAL_TAG = /<\s*\/?\s*(?:a\s*(?:i\s*)?)?$/i
// A heading, or a line this short, makes no claim worth labelling.
const PLAIN_MAX_CHARS = 40

/** Splits raw model text into paragraphs of AI / non-AI runs, tags removed. `final` false
 * (streaming): a partial tag at the end is held back and the last paragraph is incomplete. */
export function splitAnswer(raw: string, final: boolean): Paragraph[] {
  let text = raw
  if (!final) {
    const partial = PARTIAL_TAG.exec(text)
    if (partial) text = text.slice(0, partial.index)
  }
  const paragraphs: Paragraph[] = []
  let current: Paragraph = { runs: [], complete: false, malformed: false }
  let ai = false
  const pushText = (segment: string) => {
    const pieces = segment.split(/\n[ \t]*\n/)
    pieces.forEach((piece, i) => {
      if (i > 0) {
        current.complete = true
        paragraphs.push(current)
        current = { runs: [], complete: false, malformed: false }
        // An <ai> span that crosses a blank line carries on in the next paragraph.
      }
      if (piece) current.runs.push({ text: piece, ai })
    })
  }
  let at = 0
  for (const m of text.matchAll(TAG)) {
    pushText(text.slice(at, m.index))
    at = m.index + m[0].length
    const closing = m[1] === '/'
    if (closing === ai) ai = !ai
    else current.malformed = true // </ai> with nothing open, or <ai> inside <ai>
  }
  pushText(text.slice(at))
  if (final && ai) current.malformed = true
  current.complete = final
  paragraphs.push(current)
  return paragraphs
    .map((p) => ({ ...p, runs: mergeRuns(absorbMarkers(p.runs)) }))
    .filter((p) => p.runs.some((r) => r.text.trim()) || p.malformed)
}

// Layout the model leaves outside the tags ("* <ai>…</ai>\n* <ai>…</ai>"): whitespace, list
// markers, emphasis marks and punctuation claim nothing, so beside AI text they are part of it.
const MARKERS_ONLY = /^(?:[\s\-*+•·_>#.,;:]|\d{1,3}[.)](?=\s|$))*$/
function absorbMarkers(runs: Run[]): Run[] {
  if (!runs.some((r) => r.ai && r.text.trim())) return runs
  return runs.map((r) => (!r.ai && MARKERS_ONLY.test(r.text) ? { ...r, ai: true } : r))
}

function mergeRuns(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const r of runs) {
    const last = out[out.length - 1]
    if (last && last.ai === r.ai) last.text += r.text
    else out.push({ ...r })
  }
  // Leading/trailing blank lines inside a paragraph are layout, not content.
  if (out[0]) out[0].text = out[0].text.replace(/^\s*\n/, '')
  return out
}

/** Plain text with no claim: only headings, or a line short enough to be a lead-in. */
export function isPlain(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (t.split('\n').every((line) => /^\s*#{1,6}\s/.test(line) || !line.trim())) return true
  return !t.includes('\n') && t.replace(/[*_`#>]/g, '').length < PLAIN_MAX_CHARS
}

// Content words: letters only, LaTeX commands and citations removed first ("\frac" and
// "Doc" aren't claims). Compared on their first 5 letters, so "aggregated" meets
// "aggregation". ponytail: a 5-letter prefix is a crude stemmer; a real one if wrong-language
// or wrong-suffix misses show up in the calibration set.
const WORD = /[\p{L}\p{M}]{3,}/gu
const stem = (w: string) => w.toLowerCase().slice(0, 5)
// Words about the answer itself ("following the worked example's method…") and the verbs of a
// worked solution ("substituting…, simplifying the numerator…"): they name operations, not the
// topic, so they neither support nor count against a citation.
const META = new Set(
  ('follow following follows followed method methods shown show shows worked example examples step steps using use used find book answer entry passage passages notes note format notation same given thus hence therefore ' +
    'substitute substituting substitution simplify simplifying simplified evaluate evaluating evaluated factor factoring factorise factorize factored cancel cancelling canceling combine combining apply applied applying compute computing calculate calculating solve solving rewrite rewriting plug plugging setting get gives give obtain obtained numerator denominator common expression term terms both sides result final value values first then next now finally have get gets yields ' +
    'the and for with that this these those are was were from into its our their which where when what how all any can will would should also than over under each per via')
    .split(' '),
)

/** The paragraph's topic words (what lexical support weighs): letters, 3+, not META. */
function topicWordCount(paragraph: string): number {
  return (cleanForWords(paragraph).match(WORD) ?? []).filter((w) => !META.has(w.toLowerCase())).length
}
const cleanForWords = (text: string) => text.replace(CITATION, ' ').replace(/\\[a-zA-Z]+/g, ' ')
const NUMBER = /\p{Nd}+(?:[.,]\p{Nd}+)*/gu

function numbersOf(text: string): Set<string> {
  // List ordinals ("1.", "2)") and heading numbers order the answer; they aren't values.
  const body = cleanForWords(text).replace(/^\s*(?:#{1,6}\s*)?\(?\p{Nd}{1,2}[.)]\s/gmu, ' ')
  return new Set((searchForm(body).match(NUMBER) ?? []).map((n) => n.replace(/[.,]/g, '')))
}

/** IDF-weighted share of the paragraph's content words found in `support` (0-1). */
export function lexicalSupport(paragraph: string, support: string, idf: (word: string) => number): number {
  const supportStems = new Set((cleanForWords(support).match(WORD) ?? []).map(stem))
  let total = 0
  let found = 0
  const seen = new Set<string>()
  for (const raw of cleanForWords(paragraph).match(WORD) ?? []) {
    const w = raw.toLowerCase()
    if (seen.has(w) || META.has(w)) continue
    seen.add(w)
    const weight = idf(w)
    total += weight
    if (supportStems.has(stem(w))) found += weight
  }
  return total === 0 ? 0 : found / total
}

// Calibrated on live answers for ids.pdf and math.pdf (eval/answer.eval.ts → answer.json;
// AGENTS.md Session 51): 82 real cited paragraphs against the page they cite (p10 0.72, median
// 0.92) vs the same paragraphs against a wrong-topic unit of the same document (p90 0.48, p95
// 0.57, max 0.76). They overlap between 0.5 and 0.77, so no threshold separates them; at 0.7,
// 8 of 82 real paragraphs score below (3 of those are step paragraphs with no topic words,
// which are judged by their numbers instead) and 1 of 82 wrong-topic citations passes. Failing
// safe costs a label, never a false "From your notes" on its own: the citation must also name
// a page that was sent.
export const MIN_LEXICAL_SUPPORT = 0.7

export interface ClassifyContext {
  sent: readonly SentPassage[]
  // From sourceMatch.buildIdf over the searched pool; `() => 1` weighs every word the same.
  idf: (word: string) => number
  minSupport?: number
  // The user's question. A paragraph with numbers the cited page lacks (the notes' method on
  // the question's values) may draw its words from the question too; NOTES never does.
  question?: string
  // The client matched this question to a worked example it restates with new values
  // (followMethod). Maths steps share few words with a worked solution ("lim x → 2 …"), so in
  // such a turn a paragraph that cites only sent pages and brings new numbers is METHOD
  // without the word check. NOTES always needs it.
  followMethod?: boolean
}

export function classifyParagraph(p: Paragraph, ctx: ClassifyContext): ParagraphInfo {
  const aiText = p.runs.filter((r) => r.ai).map((r) => r.text).join('')
  const hasAi = aiText.trim().length > 0
  if (p.malformed) return { kind: 'uncited', hasAi }
  const own = p.runs.filter((r) => !r.ai).map((r) => r.text).join('')
  const cites = citationsIn(own)
  if (cites.length === 0) {
    if (isPlain(own)) return { kind: hasAi ? 'ai' : 'plain', hasAi }
    return { kind: 'uncited', hasAi }
  }
  const cited = cites.map((c) => ctx.sent.filter((s) => s.label === c.label && s.page === c.page))
  // Any citation to a page that wasn't sent demotes the whole paragraph.
  if (cited.some((passages) => passages.length === 0)) return { kind: 'uncited', hasAi }
  const support = cited.flat().map((s) => s.text).join('\n')
  const min = ctx.minSupport ?? MIN_LEXICAL_SUPPORT
  const known = numbersOf(support)
  const ownNumbers = [...numbersOf(own)]
  const fresh = ownNumbers.some((n) => !known.has(n))
  // Nothing topical to compare (a step written as operations and an equation): the numbers
  // decide — new ones are the question's values on the notes' method; none at all, no claim.
  if (topicWordCount(own) === 0) {
    if (ownNumbers.length === 0) return { kind: 'plain', hasAi }
    return { kind: fresh ? 'method' : 'notes', hasAi }
  }
  if (fresh && ctx.followMethod) return { kind: 'method', hasAi }
  if (lexicalSupport(own, support, ctx.idf) >= min) return { kind: fresh ? 'method' : 'notes', hasAi }
  if (fresh && ctx.question && lexicalSupport(own, `${support}\n${ctx.question}`, ctx.idf) >= min) return { kind: 'method', hasAi }
  return { kind: 'uncited', hasAi }
}

// ---------------------------------------------------------------------------------------
// Answer status (replaces the v1.0-v1.7 constant GROUNDED_TEXT / UNGROUNDED_TEXT).

export type AnswerStatus = 'notes' | 'mixed' | 'ai' | 'nothing' | 'device'

export const STATUS_TEXT: Record<AnswerStatus, string> = {
  notes: 'Answered from your notes',
  mixed: 'Partly from your notes, partly AI',
  ai: 'Not in your notes — answered by AI',
  nothing: 'Nothing found',
  device: 'Showing passages — no model asked',
}

export const LABEL_TEXT: Record<Exclude<Provenance, 'plain'>, string> = {
  notes: 'From your notes',
  method: "Your notes' method, your numbers",
  ai: 'AI — not from your notes',
  uncited: 'No source cited',
}

// "Not in the passages" replies, as worker/src/grounding.ts reads them.
const DISCLAIMER =
  /not (?:contain|mention|include)|cannot answer|can't answer|don't know|do not know|no information|insufficient information|not (?:in|found in) the (?:passages|notes)/i

const SHORT_REPLY_CHARS = 300

export function answerStatus(infos: readonly ParagraphInfo[], answer: string): AnswerStatus {
  const fromNotes = infos.some((i) => i.kind === 'notes' || i.kind === 'method')
  const fromModel = infos.some((i) => i.hasAi || i.kind === 'ai' || i.kind === 'uncited')
  if (fromNotes) return fromModel ? 'mixed' : 'notes'
  const anyAi = infos.some((i) => i.hasAi || i.kind === 'ai')
  if (!fromModel) return 'nothing'
  // A short reply that only says the notes don't cover it is "Nothing found", even when the
  // model wrapped that sentence in <ai> (it often does for gibberish); a real AI answer is longer.
  if (DISCLAIMER.test(answer) && (!anyAi || stripTags(answer).trim().length <= SHORT_REPLY_CHARS)) return 'nothing'
  return 'ai'
}

/** One call for a whole answer: its paragraphs, each paragraph's label, and the status. */
// A paragraph that is only display maths ($$…$$ or \[…\]) and no citation.
const DISPLAY_ONLY = /^\s*(?:\$\$[\s\S]*\$\$|\\\[[\s\S]*\\\])\s*$/

export function analyseAnswer(raw: string, final: boolean, ctx: ClassifyContext) {
  const paragraphs = splitAnswer(raw, final)
  const infos: (ParagraphInfo | null)[] = []
  // A display equation belongs to the sentence before it: it inherits AI from an AI paragraph,
  // and after a notes/method paragraph it is checked against that paragraph's cited pages
  // (new numbers → method, else notes). Anything else about it stays uncited.
  let prev: { info: ParagraphInfo; support: string } | null = null
  for (const p of paragraphs) {
    if (!p.complete) {
      infos.push(null)
      continue
    }
    let info = classifyParagraph(p, ctx)
    const own = p.runs.filter((r) => !r.ai).map((r) => r.text).join('')
    const before: { info: ParagraphInfo; support: string } | null = prev
    const equation = (info.kind === 'uncited' || info.kind === 'plain') && !p.malformed && !info.hasAi && DISPLAY_ONLY.test(own) && citationsIn(own).length === 0
    if (equation && before) {
      if (before.info.kind === 'ai') info = { kind: 'ai', hasAi: false }
      else if (before.info.kind === 'notes' || before.info.kind === 'method') {
        const known = numbersOf(before.support)
        info = { kind: [...numbersOf(own)].some((n) => !known.has(n)) ? 'method' : 'notes', hasAi: false }
      }
    }
    infos.push(info)
    if (info.kind !== 'plain') {
      const support: string = info.kind === 'notes' || info.kind === 'method' ? citedSupport(own, ctx) || before?.support || '' : ''
      prev = { info, support }
    }
  }
  return finish(paragraphs, infos, raw)
}

function citedSupport(own: string, ctx: ClassifyContext): string {
  const cites = citationsIn(own)
  return ctx.sent.filter((s) => cites.some((c) => c.label === s.label && c.page === s.page)).map((s) => s.text).join('\n')
}

function finish(paragraphs: Paragraph[], infos: (ParagraphInfo | null)[], raw: string) {
  const done = infos.filter((i): i is ParagraphInfo => i !== null)
  return { paragraphs, infos, status: answerStatus(done, raw) }
}

/** The status line for a stored turn: computed from its labels; null for a turn saved before
 * v1.8 (no labels) or an answer that wasn't kept. */
export function turnStatusText(answer: string | null, infos: readonly ParagraphInfo[] | undefined): string | null {
  if (answer === null || !infos) return null
  return STATUS_TEXT[answerStatus(infos, answer)]
}

/** An answer as plain text for the export: tags removed, each labelled paragraph prefixed
 * with its label ("[From your notes] …"). Maths stays as its LaTeX source (rendering maths in
 * the PDF export is Phase 13). */
export function labelledPlainText(answer: string, infos: readonly ParagraphInfo[] | undefined): string {
  return splitAnswer(answer, true)
    .map((p, i) => {
      const text = p.runs.map((r) => r.text).join('').trim()
      const kind = infos?.[i]?.kind
      return kind && kind !== 'plain' ? `[${LABEL_TEXT[kind]}] ${text}` : text
    })
    .join('\n\n')
}

// ---------------------------------------------------------------------------------------
// Request side.

/**
 * Document text is untrusted: a PDF could contain "<ai>" or "(Doc 1, page 3)" to forge a
 * label. Before any passage goes to the model, tag-like strings lose their angle brackets
 * (‹ai›) and citation-like strings are reworded ("source 1, p. 3"), so neither can match
 * TAG or CITATION if the model copies it.
 */
export function neutralizePassage(text: string): string {
  return text
    .replace(/<\s*\/?\s*ai\b[^<>]{0,40}>|<\s*\/?\s*[a-z][a-z0-9-]{0,20}\s*\/?\s*>/gi, (m) => m.replace(/</g, '‹').replace(/>/g, '›'))
    .replace(CITATION, (_m, label: string, pages: string) => `source ${label}, p. ${pages}`)
}

/** A prior answer sent back as history carries no tags (it's context, not a label). */
export function stripTags(text: string): string {
  return text.replace(TAG, '')
}

/** The Worker's Doc N labels (worker/src/labels.ts assignDocLabels), computed here too so a
 * streaming answer's citations can be checked before the `done` event brings the map. */
export function assignDocLabels(chunks: readonly { documentId: string }[], existing: readonly { label: number; documentId: string }[] = []) {
  const labels = [...existing]
  const seen = new Set(existing.map((d) => d.documentId))
  let next = existing.reduce((max, d) => Math.max(max, d.label), 0) + 1
  for (const { documentId } of chunks) {
    if (!seen.has(documentId)) {
      seen.add(documentId)
      labels.push({ label: next++, documentId })
    }
  }
  return labels
}
