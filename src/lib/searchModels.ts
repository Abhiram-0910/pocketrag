// The two local search models, pinned to exact Hugging Face commits so a re-upload under the
// same name can't change what users download (or what eval/ measured). The embedding worker
// and eval/retrieval.eval.ts both read these.

// Multilingual (about 100 languages), chosen on eval/ (v1.1): English recall held, Hindi and
// Spanish rose. e5 models expect the "query: " / "passage: " prefixes.
export const EMBEDDING_MODEL = {
  id: 'Xenova/multilingual-e5-small',
  revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  queryPrefix: 'query: ',
  passagePrefix: 'passage: ',
} as const

// Stored on each document: vectors from another model must never be compared with this one's.
// `+sf1` (v1.5.1): passages are embedded in mathText's searchForm; older vectors are re-made
// once from the stored text (reindex.ts). Bump it whenever searchForm changes.
export const EMBEDDING_MODEL_KEY = `${EMBEDDING_MODEL.id}@${EMBEDDING_MODEL.revision}+sf1`

// English-only cross-encoder (MS MARCO). On eval/ it lifted English but cut Hindi recall@1
// from 100% to 24% on clean text, so it only reranks English questions (shouldRerank).
export const RERANK_MODEL = {
  id: 'Xenova/ms-marco-MiniLM-L-2-v2',
  revision: 'b84c4fa7efd7b4801931e75773c940f002a494f5',
} as const

// v1.5.1: query/passage pairs per cross-encoder call (the worker and eval/ both batch so).
export const RERANK_BATCH = 5

const ENGLISH_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'what', 'which', 'who', 'why', 'when', 'where', 'how',
  'does', 'do', 'did', 'of', 'and', 'to', 'in', 'for', 'with', 'from', 'by', 'this', 'that',
  'it', 'be', 'can', 'find', 'solve', 'calculate', 'explain', 'show',
])

// ponytail: a word list, not language detection. Any non-Latin letter → not English; a
// Latin-script question needs one common English word. A German "in" slips through (it
// gets reranked, as every question did before v1.1). Upgrade path: a multilingual reranker,
// once one fits the download budget (the smallest found is ~118 MB).
export function shouldRerank(question: string): boolean {
  if (/[^\P{L}\p{Script=Latin}]/u.test(question)) return false
  const words = question.toLowerCase().match(/\p{L}+/gu) ?? []
  return words.some((word) => ENGLISH_WORDS.has(word))
}

// v1.8 (step H): an English question about Spanish or Hindi notes passed shouldRerank, and the
// English-only reranker then scored those passages as noise — from v1.7 also each unit sharing a
// window, by its own text, which pushed the right Spanish unit out of the top 3 (x5,
// eval/results/crosslang.json). Passages count as English when common English words make up at
// least ENGLISH_SHARE of their words (English prose is ~20-25%, Spanish ~0-2%).
// ponytail: a word share, not language detection; a multilingual reranker is the real fix.
const ENGLISH_SHARE = 0.08
export function isEnglishText(text: string): boolean {
  if (/[^\P{L}\p{Script=Latin}]/u.test(text.slice(0, 2000))) return false
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  if (words.length === 0) return true
  return words.filter((w) => ENGLISH_WORDS.has(w)).length / words.length >= ENGLISH_SHARE
}

/** Rerank only an English question over passages that are mostly English (of the top 5). */
export function shouldRerankPassages(texts: readonly string[]): boolean {
  const top = texts.slice(0, 5)
  return top.filter(isEnglishText).length * 2 > top.length
}
