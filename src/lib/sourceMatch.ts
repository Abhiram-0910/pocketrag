import { searchForm } from './mathText'
import { cosineSimilarity } from './similarity'

// Worked-example fidelity (v1.1), client-side and deterministic — no model call:
//  - 'verbatim': a top passage contains the question almost word for word, numbers included.
//    The UI shows the source's own solution ("From your notes (page N)").
//  - 'method': the question's wording matches a worked example but its numbers differ. The
//    answer request asks the model to follow that example's method (followMethod), and the
//    UI shows the example beside the answer with an arithmetic warning.

export interface SourceMatch {
  kind: 'verbatim' | 'method'
  chunkId: string
  documentId: string
  page: number
}

export interface MatchFeatures {
  // Share of the question's words found in the passage, each word weighted by how rare it
  // is in the searched pool (IDF), so a missing "compound" costs far more than a missing "the".
  wordCover: number
  // Share of the question's numbers that appear in the passage (1 when it has none).
  numberCover: number
  questionNumbers: number
  // Cosine similarity of the question and passage vectors (the same model as retrieval).
  cosine: number
}

// Thresholds from eval/ (`npm run eval`; per-question features in eval/results/after.json →
// sourceMatch). Exact copies of a document's question score wordCover 1.0; the closest
// wrong-example near-copy (compound-interest wording, simple-interest numbers) scored 0.89,
// hence 0.95. Changed-number questions on the right example scored 0.78-1.0, while
// wrong-example method candidates reached 0.76, hence 0.80 (the 0.78 one falls back to a
// normal answer). e5 cosines sit in a narrow 0.7-0.92 band, so MIN_COSINE is only a floor.
export const VERBATIM_MIN_WORD_COVER = 0.95
export const METHOD_MIN_WORD_COVER = 0.8
export const MIN_COSINE = 0.8
// A question of a word or two ("osmosis?") would count as contained in almost anything.
// Numbers count: "Solve 2x² − 7x + 3 = 0" is two words and four numbers.
const MIN_QUESTION_TERMS = 4

const WORD = /[\p{L}\p{M}]+/gu
const NUMBER = /\p{Nd}+(?:[.,]\p{Nd}+)*/gu

// Both sides in searchForm (v1.5.1): "x²" and "x^2", "(r)/(100)" and "r/100" compare equal.
const words = (text: string) => new Set(searchForm(text).toLowerCase().match(WORD) ?? [])
// "₹12,000", "12000" and "12.000" are the same number; "1.08" becomes "108" on both sides.
const numbers = (text: string) => new Set((searchForm(text).match(NUMBER) ?? []).map((n) => n.replace(/[.,]/g, '')))

/** Inverse document frequency over a pool of passages: ln(1 + N / (1 + df)). */
export function buildIdf(pool: { text: string }[]): (word: string) => number {
  const df = new Map<string, number>()
  for (const { text } of pool) for (const w of words(text)) df.set(w, (df.get(w) ?? 0) + 1)
  return (word) => Math.log(1 + pool.length / (1 + (df.get(word) ?? 0)))
}

export function matchFeatures(
  question: string,
  passage: { text: string; embedding: number[] },
  queryEmbedding: number[],
  idf: (word: string) => number,
): MatchFeatures {
  const qWords = words(question)
  const pWords = words(passage.text)
  let total = 0
  let found = 0
  for (const w of qWords) {
    total += idf(w)
    if (pWords.has(w)) found += idf(w)
  }
  const qNums = numbers(question)
  // v1.8: a passage's list or problem markers ("3. Use the definition…") are not its values; a
  // question about f′(3) must not read as the example's own numbers because problem 3 is near.
  const pNums = numbers(passage.text.replace(/(^|\n)\s*\d{1,3}[.)](?=\s)/g, '$1'))
  const sharedNums = [...qNums].filter((n) => pNums.has(n)).length
  return {
    wordCover: total === 0 ? 0 : found / total,
    numberCover: qNums.size === 0 ? 1 : sharedNums / qNums.size,
    questionNumbers: qNums.size,
    cosine: cosineSimilarity(queryEmbedding, passage.embedding),
  }
}

export function classifyMatch(question: string, f: MatchFeatures): SourceMatch['kind'] | null {
  if (words(question).size + f.questionNumbers < MIN_QUESTION_TERMS || f.cosine < MIN_COSINE) return null
  if (f.wordCover >= VERBATIM_MIN_WORD_COVER && f.numberCover === 1) return 'verbatim'
  if (f.wordCover >= METHOD_MIN_WORD_COVER && f.questionNumbers > 0 && f.numberCover < 1) return 'method'
  return null
}

interface MatchChunk {
  id: string
  documentId: string
  page: number
  text: string
  embedding: number[]
}

/**
 * Checks the top passages in rank order and returns the first that matches either way, so
 * a better-ranked method match beats a lower-ranked near-copy of a different example.
 * `pool` is everything searched (for IDF).
 */
export function findSourceMatch(
  question: string,
  queryEmbedding: number[],
  ranked: MatchChunk[],
  pool: { text: string }[],
): SourceMatch | null {
  const idf = buildIdf(pool)
  for (const chunk of ranked) {
    const kind = classifyMatch(question, matchFeatures(question, chunk, queryEmbedding, idf))
    if (kind) return { kind, chunkId: chunk.id, documentId: chunk.documentId, page: chunk.page }
  }
  return null
}

// The chunker overlaps consecutive chunks by ~40 tokens; a shorter shared edge is chance.
const MIN_OVERLAP = 8

/** Joins two consecutive chunks of one page, dropping the chunker's overlap (the longest). */
export function mergeOverlap(a: string, b: string): string {
  for (let i = a.indexOf(b[0]); i !== -1 && a.length - i >= MIN_OVERLAP; i = a.indexOf(b[0], i + 1)) {
    if (b.startsWith(a.slice(i))) return a.slice(0, i) + b
  }
  return `${a} ${b}`
}

interface PassageChunk {
  id: string
  page: number
  index: number
  text: string
}

const join = (chunks: PassageChunk[]) => chunks.map((c) => c.text).reduce((acc, text) => mergeOverlap(acc, text))

/**
 * The matched chunk's whole page, so a solution is never shown cut off mid-way — plus the
 * next page's first chunk when the match ends its page (the solution may run on).
 * `docChunks`: every chunk of the matched document.
 */
export function expandToPage(chunkId: string, docChunks: PassageChunk[]): { text: string; pages: number[] } | null {
  const match = docChunks.find((c) => c.id === chunkId)
  if (!match) return null
  const byIndex = [...docChunks].sort((a, b) => a.index - b.index)
  const page = byIndex.filter((c) => c.page === match.page)
  let text = join(page)
  const pages = [match.page]
  const next = byIndex.find((c) => c.page > match.page)
  if (page.at(-1)?.id === match.id && next) {
    text += `\n\n${next.text}`
    pages.push(next.page)
  }
  return { text, pages }
}

// The Worker's per-passage cap (worker/src/validate.ts MAX_CHUNK_TEXT_LENGTH).
export const MAX_PASSAGE_CHARS = 2000

/**
 * What's sent as the matched passage when the model must follow its method: the matched
 * chunk joined with the next chunk on the same page (a worked example usually runs on past
 * one chunk), capped at the Worker's 2,000-character passage limit.
 */
export function exampleForRequest(chunkId: string, docChunks: PassageChunk[]): string | null {
  const byIndex = [...docChunks].sort((a, b) => a.index - b.index)
  const i = byIndex.findIndex((c) => c.id === chunkId)
  if (i === -1) return null
  const next = byIndex[i + 1]
  const parts = next && next.page === byIndex[i].page ? [byIndex[i], next] : [byIndex[i]]
  return join(parts).slice(0, MAX_PASSAGE_CHARS)
}

// ---------------------------------------------------------------------------------------
// v1.8 instant notes answer: the question asks for a unit itself — its title ("Describe about
// Data Cube Aggregation" → Q1) or its problem statement, word for word or close to it. The
// unit is then shown at once (crops, figures), with no model call. Both directions must
// cover: the unit's words in the question (it names this unit) AND the question's words in
// the unit (it asks nothing more — "Compare data cube aggregation with PCA" fails here).
// Instruction words carry no topic and are left out on both sides. Numbers must match
// exactly both ways (a changed value is the worked-example path, never instant).

const INSTRUCTION = new Set(
  'a an the of on in to for and or is are was were be what which who how why when where do does did can could would should explain describe description about define definition write short note notes briefly brief discuss give tell me please detail detailed elaborate state list mention outline answer question find use using compute calculate determine evaluate show solve that this with by its it'.split(' '),
)

export interface InstantFeatures {
  // IDF-weighted share of the unit's topic words found in the question.
  unitCover: number
  // IDF-weighted share of the question's topic words found in the unit's title/statement.
  questionCover: number
  // Numbers equal both ways (1) or not (0).
  numbersMatch: number
  topicWords: number
  numbers: number
}

const topicWords = (text: string) => [...words(text)].filter((w) => !INSTRUCTION.has(w) && w.length > 1)
const weighted = (from: string[], into: Set<string>, idf: (w: string) => number) => {
  const total = from.reduce((n, w) => n + idf(w), 0)
  return total === 0 ? 0 : from.reduce((n, w) => n + (into.has(w) ? idf(w) : 0), 0) / total
}

/** What a unit is asked by: a problem or question by its statement (marker removed), any
 * other unit by its title ("Q1." markers removed). */
export function unitStatement(unit: { kind: string; title: string; parts: { text: string }[] }): string {
  const text = unit.kind === 'problem' ? unit.parts.map((p) => p.text).join(' ') : unit.title
  return text.replace(/^\s*(?:Q\s*)?\d{1,3}[.)]\s*/i, '')
}

export function instantFeatures(question: string, statement: string, idf: (word: string) => number): InstantFeatures {
  const q = topicWords(question)
  const u = topicWords(statement)
  // As a multiset: "x^2 + 1/x" is not "x + 1/x" even though both hold a 1 and a 2.
  const list = (t: string) => (searchForm(t).match(NUMBER) ?? []).map((n) => n.replace(/[.,]/g, '')).sort().join(' ')
  return {
    unitCover: weighted(u, new Set(q), idf),
    questionCover: weighted(q, new Set(u), idf),
    numbersMatch: list(question) === list(statement) ? 1 : 0,
    topicWords: q.length,
    numbers: list(question) ? list(question).split(' ').length : 0,
  }
}

// Set from data (eval/answer.eval.ts → eval/results/answer.json; AGENTS.md v1.8). Positives
// (12 unit-asking questions, 6 paraphrases) and 10 near-misses on ids.pdf and math.pdf. The
// near-misses fail on questionCover (max 0.64: they ask something the unit doesn't hold) or on
// numbers (changed values), never on unitCover, which only has to admit paraphrases (lowest
// 0.582) and keep out broad questions on part of a unit (highest 0.536). questionCover: every
// positive scored 1.0.
export const INSTANT_MIN_UNIT_COVER = 0.55
export const INSTANT_MIN_QUESTION_COVER = 0.8
// Topic words plus numbers: "find f'(2) for f(x) = x + 1/x" is one topic word and three numbers.
const INSTANT_MIN_TERMS = 3

export function isInstant(f: InstantFeatures): boolean {
  return (
    f.numbersMatch === 1 &&
    f.topicWords + f.numbers >= INSTANT_MIN_TERMS &&
    f.unitCover >= INSTANT_MIN_UNIT_COVER &&
    f.questionCover >= INSTANT_MIN_QUESTION_COVER
  )
}

/** v1.8: the question restates a problem unit's statement with different numbers (f′(3) for a
 * problem asking f′(2)): the same coverage both ways as the instant path, numbers not equal.
 * The answer then follows that problem's linked solution (followMethod). */
export function isUnitMethod(question: string, unit: { kind: string; title: string; parts: { text: string }[] } | undefined, idf: (word: string) => number): boolean {
  if (!unit || unit.kind !== 'problem') return false
  const f = instantFeatures(question, unitStatement(unit), idf)
  return f.numbersMatch === 0 && f.numbers > 0 && f.unitCover >= INSTANT_MIN_UNIT_COVER && f.questionCover >= INSTANT_MIN_QUESTION_COVER
}

/** The first of the top units the question asks for itself, or null. TOC and BITS-style
 * catch-all sections never qualify (only questions, problems and headed sections do). */
export function findInstantUnit<U extends { id: string; kind: string; title: string; parts: { text: string }[] }>(
  question: string,
  topUnits: readonly (U | undefined)[],
  idf: (word: string) => number,
): U | null {
  for (const unit of topUnits) {
    if (!unit || (unit.kind !== 'question' && unit.kind !== 'problem' && unit.kind !== 'section')) continue
    if (isInstant(instantFeatures(question, unitStatement(unit), idf))) return unit
  }
  return null
}
