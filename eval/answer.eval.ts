// v1.8 answer engine calibration on the two real-world PDFs (gitignored, never committed):
//  1. Instant notes answer (sourceMatch.findInstantUnit): features for unit-asking questions
//     (each ids question unit's own title, math problems 3/9/10), 3 paraphrases per fixture,
//     and 5 near-misses per fixture that must never take the instant path.
//  2. Lexical support (provenance.lexicalSupport): live answers through the local Worker
//     (`wrangler dev`, allowGeneral), every cited paragraph scored against the page it cites
//     (positives) and against a wrong-topic page of the same document (negatives).
// The app's retrieval end to end (as reading.eval.ts). Writes eval/results/answer.json with
// scores and our own question strings only — no document text.
import { describe, it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AutoModelForSequenceClassification, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import { chunkText } from '../src/lib/chunker'
import type { ChunkRecord, UnitRecord } from '../src/lib/db'
import { searchForm } from '../src/lib/mathText'
import { analyzeDocument, unitsOfRange } from '../src/lib/pageStructure'
import { analyseAnswer, assignDocLabels, lexicalSupport, neutralizePassage, splitAnswer } from '../src/lib/provenance'
import { hybridRankChunks } from '../src/lib/retrieval'
import { EMBEDDING_MODEL, RERANK_BATCH, RERANK_MODEL, shouldRerank } from '../src/lib/searchModels'
import { buildIdf, findInstantUnit, instantFeatures, unitStatement } from '../src/lib/sourceMatch'
import { rankWithUnits, secondHop, unitPassages, type UnitContext } from '../src/lib/units'
import { loadGeometry } from './structureLoad'
import { callWorker } from './worker'

const ROOT = new URL('..', import.meta.url).pathname
env.cacheDir = join(ROOT, 'eval/.cache')
env.allowLocalModels = false
const POOL = 15
const TOP_K = 3
const LIVE = process.env.LIVE === '1'

const MATH_POSITIVES = [
  "Use the definition of derivative to find f'(2) for f(x) = x + 1/x",
  "Suppose that f(x) and g(x) are differentiable functions and that h(x) = f(x)g(x). Using the table of values h(1) = 24, g(1) = 6, f'(1) = -2, h'(1) = 20, find g'(1).",
  "Given F(x) = f^2(g(x)), g(1) = 2, g'(1) = 3, f(2) = 4, and f'(2) = 5, find F'(1).",
]
const PARAPHRASES = {
  ids: ['Data cube aggregation', 'Explain Principal Component Analysis (PCA)', 'What are mathematical functions in R? Short notes'],
  math: [
    "Find f'(2) for f(x) = x + 1/x using the definition of the derivative",
    "If F(x) = f^2(g(x)) with g(1) = 2, g'(1) = 3, f(2) = 4 and f'(2) = 5, what is F'(1)?",
    "h(x) = f(x)g(x) for differentiable functions f and g. With h(1) = 24, g(1) = 6, f'(1) = -2 and h'(1) = 20, find g'(1) using the table of values.",
  ],
}
const NEAR_MISSES = {
  ids: [
    'What are the disadvantages of data cube aggregation?',
    'Compare data cube aggregation with principal component analysis',
    'Write R code that performs data cube aggregation on a data frame',
    'What is factor analysis in statistics?',
    'How do you merge two data frames in R?',
  ],
  math: [
    "Use the definition of derivative to find f'(3) for f(x) = x + 1/x",
    "Use the definition of derivative to find f'(2) for f(x) = x + 2/x",
    "Use the definition of derivative to find f'(2) for f(x) = x^2 + 1/x",
    "Given F(x) = f^2(g(x)), g(1) = 2, g'(1) = 3, f(2) = 4, and f'(2) = 6, find F'(1).",
    "Given F(x) = f^3(g(x)), g(1) = 2, g'(1) = 3, f(2) = 4, and f'(2) = 5, find F'(1).",
  ],
}
// The reading eval's ten ids questions, reported for information (not positives or negatives).
const IDS_GENERAL = [
  'What is a factor in R and how do you summarize it?',
  'How do you merge two lists in R?',
  'Explain relational and logical operators in R',
  'What is function scoping in R?',
  'Which mathematical functions does R provide?',
  'What are the steps of Principal Component Analysis?',
  'What is data visualization?',
  'Explain pixel-oriented visualization techniques',
  'What is an apex cuboid?',
]

// The PDF's own question titles are used, never written: results carry this label instead.
const TITLE_LABEL = 'ids.pdf question-unit title (PDF text, not stored)'

type Loaded = { units: Map<string, UnitRecord>; chunks: ChunkRecord[]; idf: (w: string) => number }

describe('v1.8 answer engine calibration', () => {
  const have = ['ids', 'math'].every((f) => existsSync(join(ROOT, `eval/fixtures/${f}.pdf`)))
  it.skipIf(!have)('instant thresholds and lexical support', async () => {
    const extractor = await pipeline('feature-extraction', EMBEDDING_MODEL.id, { dtype: 'q8', revision: EMBEDDING_MODEL.revision })
    const tok = await AutoTokenizer.from_pretrained(EMBEDDING_MODEL.id, { revision: EMBEDDING_MODEL.revision })
    const countTokens = (text: string) => tok(searchForm(text), { add_special_tokens: false }).input_ids.data.length
    const embed = async (text: string) => ((await extractor([text], { pooling: 'mean', normalize: true })).tolist() as number[][])[0]!
    const rrTok = await AutoTokenizer.from_pretrained(RERANK_MODEL.id, { revision: RERANK_MODEL.revision })
    const rrModel = await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL.id, { dtype: 'q8', revision: RERANK_MODEL.revision })
    const rerank = async (query: string, cands: { id: string; text: string }[]) => {
      const scores: { id: string; score: number }[] = []
      for (let i = 0; i < cands.length; i += RERANK_BATCH) {
        const batch = cands.slice(i, i + RERANK_BATCH)
        const inputs = rrTok(batch.map(() => query), { text_pair: batch.map((c) => c.text), padding: true, truncation: true })
        const logits = ((await rrModel(inputs)) as { logits: { tolist(): number[][] } }).logits.tolist()
        batch.forEach((c, j) => scores.push({ id: c.id, score: logits[j]![0]! }))
      }
      return scores
    }

    async function load(name: string): Promise<Loaded> {
      const { pages, labels } = await loadGeometry(join(ROOT, `eval/fixtures/${name}.pdf`))
      const structure = analyzeDocument(pages, labels)
      const unitId = (n: number) => `${name}:u${n}`
      const units = new Map<string, UnitRecord>(
        structure.units.map((u, n) => [unitId(n), { ...u, id: unitId(n), documentId: name, ...(u.linked !== undefined ? { linkedUnitId: unitId(u.linked) } : {}) } as UnitRecord]),
      )
      const chunks: ChunkRecord[] = []
      for (const p of pages) {
        for (const c of chunkText(p.layout.text, { countTokens })) {
          const all = unitsOfRange(structure.charUnit[p.page - 1]!, c.start, c.end)
          chunks.push({
            id: `${name}:${chunks.length}`,
            documentId: name,
            index: chunks.length,
            text: c.text,
            tokenCount: c.tokenCount,
            page: p.page,
            embedding: await embed(EMBEDDING_MODEL.passagePrefix + searchForm(c.text)),
            hasImage: false,
            ...(all.length > 0 ? { unitId: unitId(all[0]!) } : {}),
            ...(all.length > 1 ? { unitIds: all.map(unitId) } : {}),
          } as ChunkRecord)
        }
      }
      return { units, chunks, idf: buildIdf(chunks) }
    }

    async function ask(doc: Loaded, question: string): Promise<UnitContext> {
      const q = await embed(EMBEDDING_MODEL.queryPrefix + searchForm(question))
      const candidates = hybridRankChunks(q, question, doc.chunks, POOL)
      const ranked = await rankWithUnits(candidates, doc.units, question, TOP_K, shouldRerank(question) ? rerank : undefined)
      const hits = ranked.map(({ chunk, score }) => ({ chunk, score, unit: chunk.unitId ? doc.units.get(chunk.unitId) : undefined }))
      const top = hits[0]?.unit
      const linked = new Map<string, UnitRecord>()
      for (const h of hits) if (h.unit?.linkedUnitId) linked.set(h.unit.linkedUnitId, doc.units.get(h.unit.linkedUnitId)!)
      const hop = top && !top.linkedUnitId ? secondHop(top, [...doc.units.values()]) : null
      return { hits, linked, hop }
    }

    const docs = { ids: await load('ids'), math: await load('math') }
    const r3 = (n: number) => Math.round(n * 1000) / 1000

    // 1. Instant path.
    const idsTitles = [...docs.ids.units.values()].filter((u) => u.kind === 'question').map((u) => unitStatement(u))
    const sets = {
      positive: [...idsTitles.map((q) => ({ doc: 'ids' as const, q, label: TITLE_LABEL })), ...MATH_POSITIVES.map((q) => ({ doc: 'math' as const, q }))],
      paraphrase: [...PARAPHRASES.ids.map((q) => ({ doc: 'ids' as const, q })), ...PARAPHRASES.math.map((q) => ({ doc: 'math' as const, q }))],
      nearMiss: [...NEAR_MISSES.ids.map((q) => ({ doc: 'ids' as const, q })), ...NEAR_MISSES.math.map((q) => ({ doc: 'math' as const, q }))],
      general: IDS_GENERAL.map((q) => ({ doc: 'ids' as const, q })),
    }
    const instant: Record<string, unknown[]> = {}
    for (const [name, list] of Object.entries(sets)) {
      instant[name] = []
      for (const item of list) {
        const { doc, q } = item
        const ctx = await ask(docs[doc], q)
        const top = ctx.hits.map((h) => h.unit)
        // Best features over the top units (what the threshold has to separate).
        const feats = top.filter(Boolean).map((u) => ({ unit: `${u!.kind} ${u!.number ?? ''}`.trim(), ...instantFeatures(q, unitStatement(u!), docs[doc].idf) }))
        const best = feats.reduce((b, f) => (Math.min(f.unitCover, f.questionCover) * f.numbersMatch > Math.min(b.unitCover, b.questionCover) * b.numbersMatch ? f : b), feats[0]!)
        const hit = findInstantUnit(q, [top[0]], docs[doc].idf) // the app checks the rank-1 unit only
        instant[name]!.push({ doc, q: 'label' in item ? item.label : q, instant: hit ? `${hit.kind} ${hit.number ?? ''}`.trim() : null, best: { ...best, unitCover: r3(best.unitCover), questionCover: r3(best.questionCover) } })
      }
    }

    // 2. Lexical support on live answers.
    let lexical: unknown = 'skipped (LIVE=1 with wrangler dev on :8787 to run)'
    if (LIVE) {
      const positives: number[] = []
      const negatives: number[] = []
      const answers: unknown[] = []
      const questions = [
        ...idsTitles.map((q) => ({ doc: 'ids' as const, q, label: TITLE_LABEL })),
        ...IDS_GENERAL.map((q) => ({ doc: 'ids' as const, q })),
        ...MATH_POSITIVES.map((q) => ({ doc: 'math' as const, q })),
      ]
      for (const item of questions) {
        const { doc, q } = item
        const ctx = await ask(docs[doc], q)
        const passages = unitPassages(ctx)
        const labels = assignDocLabels(passages)
        const sent = passages.map((p) => ({ label: labels.find((l) => l.documentId === p.documentId)!.label, page: p.page, text: neutralizePassage(p.text) }))
        const { answer } = await callWorker({ question: q, chunks: passages.map((p) => ({ ...p, text: neutralizePassage(p.text) })), allowGeneral: true })
        const { infos } = analyseAnswer(answer, true, { sent, idf: docs[doc].idf, minSupport: 0 })
        // A wrong-topic page: same document, a unit none of the sent passages belong to.
        const sentPages = new Set(sent.map((s) => s.page))
        const others = [...docs[doc].units.values()].filter((u) => u.kind !== 'toc' && !u.parts.some((p) => sentPages.has(p.page)) && u.parts.join('').length >= 0)
        const paragraphs = splitAnswer(answer, true)
        let cited = 0
        paragraphs.forEach((p, i) => {
          const info = infos[i]
          if (!info || (info.kind !== 'notes' && info.kind !== 'method')) return
          const own = p.runs.filter((r) => !r.ai).map((r) => r.text).join('')
          const cites = [...own.matchAll(/Doc\s+(\d+)[\s,]*page\s+(\d+)/gi)].map((m) => ({ label: Number(m[1]), page: Number(m[2]) }))
          const support = sent.filter((s) => cites.some((c) => c.label === s.label && c.page === s.page)).map((s) => s.text).join('\n')
          positives.push(lexicalSupport(own, support, docs[doc].idf))
          // Deterministic wrong-topic pick: the longest other unit text, rotated per paragraph.
          const wrong = others.sort((a, b) => b.parts.map((x) => x.text).join(' ').length - a.parts.map((x) => x.text).join(' ').length)[(i + cited) % Math.min(5, others.length)]!
          negatives.push(lexicalSupport(own, wrong.parts.map((x) => x.text).join(' '), docs[doc].idf))
          cited++
        })
        answers.push({ doc, q: 'label' in item ? item.label : q, paragraphs: paragraphs.length, citedSupported: cited, kinds: infos.map((i) => i?.kind) })
      }
      const sortedP = [...positives].sort((a, b) => a - b)
      const sortedN = [...negatives].sort((a, b) => a - b)
      const pct = (xs: number[], p: number) => r3(xs[Math.min(xs.length - 1, Math.floor(p * xs.length))] ?? NaN)
      lexical = {
        positives: positives.length,
        negatives: negatives.length,
        positive: { min: pct(sortedP, 0), p05: pct(sortedP, 0.05), p10: pct(sortedP, 0.1), median: pct(sortedP, 0.5) },
        negative: { max: pct(sortedN, 0.9999), p95: pct(sortedN, 0.95), p90: pct(sortedN, 0.9), median: pct(sortedN, 0.5) },
        histogram: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((lo) => ({
          bin: lo,
          positive: positives.filter((x) => x >= lo && x < lo + 0.1 + (lo === 0.9 ? 0.01 : 0)).length,
          negative: negatives.filter((x) => x >= lo && x < lo + 0.1 + (lo === 0.9 ? 0.01 : 0)).length,
        })),
        answers,
      }
    }

    writeFileSync(join(ROOT, 'eval/results/answer.json'), `${JSON.stringify({ instant, lexical }, null, 2)}\n`)
  })
})
