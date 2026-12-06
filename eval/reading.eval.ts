// v1.7 reading engine acceptance, on two real-world PDFs kept locally (gitignored, never
// committed): eval/fixtures/ids.pdf ("IDS_Unit3-5_Answers.pdf", 28 pages) and
// eval/fixtures/math.pdf (SFU "A Collection of Problems in Differential Calculus", 159 pages).
// The app's pipeline end to end, in Node: pdf.js geometry → pageStructure units → per-page
// windows (chunker, searchForm) embedded with the app's model → hybrid BM25 + cosine → the
// reranker (English) → units.ts rankUnits → unitPassages. Writes eval/results/reading.json.
// Skips when the PDFs aren't there. Models download to eval/.cache on first run.
import { describe, it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AutoModelForSequenceClassification, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import { chunkText } from '../src/lib/chunker'
import type { ChunkRecord, UnitRecord } from '../src/lib/db'
import { searchForm, pageQuality } from '../src/lib/mathText'
import { analyzeDocument, type DocStructure, unitsOfRange } from '../src/lib/pageStructure'
import { hybridRankChunks } from '../src/lib/retrieval'
import { EMBEDDING_MODEL, RERANK_BATCH, RERANK_MODEL, shouldRerank } from '../src/lib/searchModels'
import { partnerOf, rankWithUnits, secondHop, unitPassages, type UnitContext } from '../src/lib/units'
import { loadGeometry } from './structureLoad'

const ROOT = new URL('..', import.meta.url).pathname
env.cacheDir = join(ROOT, 'eval/.cache')
env.allowLocalModels = false
const POOL = 15 // QueryPanel's RERANK_POOL_SIZE
const TOP_K = 3

const IDS_QUESTIONS = [
  'Describe about Data Cube Aggregation',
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
const MATH_QUESTIONS = [
  { problem: '3', q: "Use the definition of derivative to find f'(2) for f(x) = x + 1/x", expect: /\(3\)\/\(4\s*\)|3\/4/ },
  {
    problem: '9',
    q: "Suppose that f(x) and g(x) are differentiable functions and that h(x) = f(x)g(x). Using the table of values h(1) = 24, g(1) = 6, f'(1) = -2, h'(1) = 20, find g'(1).",
    expect: /g\^\(′\)\(1\) = 9/,
  },
  { problem: '10', q: "Given F(x) = f^2(g(x)), g(1) = 2, g'(1) = 3, f(2) = 4, and f'(2) = 5, find F'(1).", expect: /= 120/ },
]

type Loaded = { structure: DocStructure; units: Map<string, UnitRecord>; chunks: ChunkRecord[]; poorPages: number[]; ms: number }

describe('v1.7 reading engine on real PDFs', () => {
  const have = ['ids', 'math'].every((f) => existsSync(join(ROOT, `eval/fixtures/${f}.pdf`)))
  it.skipIf(!have)('meets the acceptance checks', async () => {
    const extractor = await pipeline('feature-extraction', EMBEDDING_MODEL.id, { dtype: 'q8', revision: EMBEDDING_MODEL.revision })
    const tok = await AutoTokenizer.from_pretrained(EMBEDDING_MODEL.id, { revision: EMBEDDING_MODEL.revision })
    const countTokens = (text: string) => tok(searchForm(text), { add_special_tokens: false }).input_ids.data.length
    const embed = async (text: string) => ((await extractor([text], { pooling: 'mean', normalize: true })).tolist() as number[][])[0]
    const rr = {
      tokenizer: await AutoTokenizer.from_pretrained(RERANK_MODEL.id, { revision: RERANK_MODEL.revision }),
      model: await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL.id, { dtype: 'q8', revision: RERANK_MODEL.revision }),
    }
    const rerank = async (query: string, cands: { id: string; text: string }[]) => {
      const scores: { id: string; score: number }[] = []
      for (let i = 0; i < cands.length; i += RERANK_BATCH) {
        const batch = cands.slice(i, i + RERANK_BATCH)
        const inputs = rr.tokenizer(batch.map(() => query), { text_pair: batch.map((c) => c.text), padding: true, truncation: true })
        const logits = ((await rr.model(inputs)) as { logits: { tolist(): number[][] } }).logits.tolist()
        batch.forEach((c, j) => scores.push({ id: c.id, score: logits[j][0] }))
      }
      return scores
    }

    async function load(name: string): Promise<Loaded> {
      const { pages, labels } = await loadGeometry(join(ROOT, `eval/fixtures/${name}.pdf`))
      const t = performance.now()
      const structure = analyzeDocument(pages, labels)
      const ms = performance.now() - t
      const unitId = (n: number) => `${name}:u${n}`
      const units = new Map<string, UnitRecord>(
        structure.units.map((u, n) => [
          unitId(n),
          { ...u, id: unitId(n), documentId: name, ...(u.linked !== undefined ? { linkedUnitId: unitId(u.linked) } : {}) } as UnitRecord,
        ]),
      )
      const chunks: ChunkRecord[] = []
      for (const p of pages) {
        for (const c of chunkText(p.layout.text, { countTokens })) {
          const all = unitsOfRange(structure.charUnit[p.page - 1], c.start, c.end)
          chunks.push({
            id: `${name}:${chunks.length}`,
            documentId: name,
            index: chunks.length,
            text: c.text,
            tokenCount: c.tokenCount,
            page: p.page,
            embedding: await embed(EMBEDDING_MODEL.passagePrefix + searchForm(c.text)),
            hasImage: false,
            ...(all.length > 0 ? { unitId: unitId(all[0]) } : {}),
            ...(all.length > 1 ? { unitIds: all.map(unitId) } : {}),
          })
        }
      }
      const poorPages = pages
        .filter((p) => pageQuality(p.layout.text, p.images.some((b) => (b[2] - b[0]) * (b[3] - b[1]) >= 0.8 * (p.view[2] - p.view[0]) * (p.view[3] - p.view[1]))).poor)
        .map((p) => p.page)
      return { structure, units, chunks, poorPages, ms }
    }

    async function ask(doc: Loaded, question: string): Promise<UnitContext> {
      const q = await embed(EMBEDDING_MODEL.queryPrefix + searchForm(question))
      // As QueryPanel.ask (v1.7): the windows' units are the candidates; the reranker scores them.
      const candidates = hybridRankChunks(q, question, doc.chunks, POOL)
      const ranked = await rankWithUnits(candidates, doc.units, question, TOP_K, shouldRerank(question) ? rerank : undefined)
      const hits = ranked.map(({ chunk, score }) => ({ chunk, score, unit: chunk.unitId ? doc.units.get(chunk.unitId) : undefined }))
      const top = hits[0]?.unit
      const linked = new Map<string, UnitRecord>()
      for (const h of hits) if (h.unit?.linkedUnitId) linked.set(h.unit.linkedUnitId, doc.units.get(h.unit.linkedUnitId) as UnitRecord)
      const hop = top && !top.linkedUnitId ? secondHop(top, [...doc.units.values()]) : null
      return { hits, linked, hop }
    }
    const brief = (u?: UnitRecord) => (u ? `${u.kind} ${u.number ?? ''} "${u.title.slice(0, 24)}…" PDF ${u.startPage}-${u.endPage}` : 'no unit')

    const ids = await load('ids')
    const math = await load('math')

    // 1. ids.pdf, Data Cube Aggregation.
    const a1 = await ask(ids, IDS_QUESTIONS[0])
    const q1 = a1.hits[0]?.unit
    const q1Line = [...ids.units.values()].find((u) => u.kind === 'question' && u.number === '1')
    const acceptance1 = {
      topUnit: brief(q1),
      pages: q1 ? [q1.startPage, q1.endPage] : null,
      // Only the "Fig. N" of each caption: the PDFs are third-party and not committed, nor is their text.
      figures: q1?.figures.map((f) => ({ page: f.page, caption: /^\S+\s*\d+/.exec(f.caption)?.[0] ?? '', box: f.box.map(Math.round) })) ?? [],
      bannerAmongFigures: (q1?.figures ?? []).some((f) => f.box[3] - f.box[1] < 40 && f.caption === ''),
      sameUnitAsQ1: q1?.id === q1Line?.id,
    }

    // 2. math.pdf problems 3, 9, 10 → problem + linked solution, with the book's answers.
    const acceptance2 = []
    for (const m of MATH_QUESTIONS) {
      const ctx = await ask(math, m.q)
      const top = ctx.hits[0]?.unit
      const partner = partnerOf(ctx)
      const problem = top?.kind === 'solution' ? partner : top
      const solution = top?.kind === 'solution' ? top : partner
      const passages = unitPassages(ctx)
      acceptance2.push({
        problem: m.problem,
        top: brief(top),
        problemUnit: brief(problem ?? undefined),
        solutionUnit: brief(solution ?? undefined),
        linked: Boolean(problem?.linkedUnitId && problem.linkedUnitId === solution?.id),
        solutionPages: solution ? [solution.startPage, solution.endPage] : null,
        bookAnswerInSolution: m.expect.test(solution?.parts.map((p) => p.text).join(' ') ?? ''),
        passagesSent: passages.map((p) => `PDF ${p.page}: ${p.text.length} chars`),
      })
    }

    // 3. Ten ids.pdf questions: the TOC page never in the top 3.
    const acceptance3 = []
    for (const q of IDS_QUESTIONS) {
      const ctx = await ask(ids, q)
      acceptance3.push({ q, top3: ctx.hits.map((h) => brief(h.unit)), tocInTop3: ctx.hits.some((h) => h.unit?.kind === 'toc' || ids.structure.tocPages.includes(h.chunk.page)) })
    }

    // 4. No blank page flagged as read poorly.
    const acceptance4 = { mathPoorPages: math.poorPages, idsPoorPages: ids.poorPages, falsePositivesFixed: [2, 5, 6, 8, 158].filter((p) => !math.poorPages.includes(p)) }

    const result = {
      structureMs: { ids: Math.round(ids.ms), math: Math.round(math.ms) },
      units: { ids: ids.units.size, math: math.units.size },
      links: { math: [...math.units.values()].filter((u) => u.linkedUnitId && u.kind !== 'solution').length },
      tocPages: { ids: ids.structure.tocPages, math: math.structure.tocPages },
      pageLabels: { math26: math.structure.pageLabels[25], math104: math.structure.pageLabels[103], ids18: ids.structure.pageLabels[17] },
      acceptance1,
      acceptance2,
      acceptance3: { tocInTop3: acceptance3.filter((a) => a.tocInTop3).length, of: acceptance3.length, detail: acceptance3 },
      acceptance4,
    }
    writeFileSync(join(ROOT, 'eval/results/reading.json'), `${JSON.stringify(result, null, 2)}\n`)
  })
})
