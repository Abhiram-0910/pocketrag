// v1.7 regression check on the generated fixtures (the 44 English + Hindi/Spanish questions of
// eval/fixtures.ts): v1.6 retrieval (windows: hybrid → reranker → top 3) against v1.7 (the
// windows' units: hybrid → candidates → reranker over units → title boost / TOC rule → top 3).
// A hit holds the answer when the text sent to the model for it (v1.6: the window; v1.7:
// unitPassages for that hit) contains the expected passage (the retrieval eval's 4-gram rule).
// Writes eval/results/units.json. Models download to eval/.cache on first run.
import { it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AutoModelForSequenceClassification, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import { chunkText } from '../src/lib/chunker'
import type { ChunkRecord, UnitRecord } from '../src/lib/db'
import { searchForm } from '../src/lib/mathText'
import { analyzeDocument, unitsOfRange } from '../src/lib/pageStructure'
import { hybridRankChunks, type ScoredChunk } from '../src/lib/retrieval'
import { applyRerank } from '../src/lib/reranker'
import { EMBEDDING_MODEL, RERANK_BATCH, RERANK_MODEL, shouldRerank } from '../src/lib/searchModels'
import { rankWithUnits, unitPassages } from '../src/lib/units'
import { DOCS, QUERIES, type FixtureQuery } from './fixtures'
import { loadGeometry } from './structureLoad'

const ROOT = new URL('..', import.meta.url).pathname
env.cacheDir = join(ROOT, 'eval/.cache')
env.allowLocalModels = false

// The retrieval eval's labelling (eval/retrieval.eval.ts), repeated here.
const strip = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&gt;/g, '>').replaceAll('\0', '').replace(/\s+/g, '').toLowerCase()
function grams(s: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i + 4 <= s.length; i++) out.add(s.slice(i, i + 4))
  return out
}
const PASSAGE_GRAMS = new Map(DOCS.flatMap((d) => d.pages.flat().map((p) => [p.id, grams(strip(p.html))] as const)))
const PAGE_PASSAGES = new Map(DOCS.map((d) => [d.id, d.pages.map((page) => page.map((p) => p.id))]))
function labels(docId: string, page: number, text: string): string[] {
  const g = grams(strip(text))
  if (g.size === 0) return []
  return (PAGE_PASSAGES.get(docId)?.[page - 1] ?? []).filter((id) => {
    const passage = PASSAGE_GRAMS.get(id) as Set<string>
    const shared = [...g].filter((x) => passage.has(x)).length
    return shared / g.size >= 0.3 || shared / passage.size >= 0.5
  })
}
const group = (q: FixtureQuery) => (q.doc === 'scanned-lab' ? 'scanned' : q.kind === 'cross' ? 'cross' : q.lang)

it('compares v1.6 windows with v1.7 units', async () => {
  const extractor = await pipeline('feature-extraction', EMBEDDING_MODEL.id, { dtype: 'q8', revision: EMBEDDING_MODEL.revision })
  const tok = await AutoTokenizer.from_pretrained(EMBEDDING_MODEL.id, { revision: EMBEDDING_MODEL.revision })
  const countTokens = (text: string) => tok(searchForm(text), { add_special_tokens: false }).input_ids.data.length
  const embed = async (text: string) => ((await extractor([text], { pooling: 'mean', normalize: true })).tolist() as number[][])[0]
  const rrTok = await AutoTokenizer.from_pretrained(RERANK_MODEL.id, { revision: RERANK_MODEL.revision })
  const rrModel = await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL.id, { dtype: 'q8', revision: RERANK_MODEL.revision })
  const rerank = async (query: string, cands: { id: string; text: string }[]) => {
    const scores: { id: string; score: number }[] = []
    for (let i = 0; i < cands.length; i += RERANK_BATCH) {
      const batch = cands.slice(i, i + RERANK_BATCH)
      const inputs = rrTok(batch.map(() => query), { text_pair: batch.map((c) => c.text), padding: true, truncation: true })
      const logits = ((await rrModel(inputs)) as { logits: { tolist(): number[][] } }).logits.tolist()
      batch.forEach((c, j) => scores.push({ id: c.id, score: logits[j][0] }))
    }
    return scores
  }

  const chunks: ChunkRecord[] = []
  const units = new Map<string, UnitRecord>()
  for (const d of DOCS) {
    const { pages, labels: pdfLabels } = await loadGeometry(join(ROOT, 'eval/fixtures', `${d.id}.pdf`))
    const s = analyzeDocument(pages, pdfLabels)
    const uid = (n: number) => `${d.id}:u${n}`
    s.units.forEach((u, n) => units.set(uid(n), { ...u, id: uid(n), documentId: d.id, ...(u.linked !== undefined ? { linkedUnitId: uid(u.linked) } : {}) } as UnitRecord))
    for (const p of pages) {
      for (const c of chunkText(p.layout.text, { countTokens })) {
        const all = unitsOfRange(s.charUnit[p.page - 1], c.start, c.end)
        chunks.push({
          id: `${d.id}#${chunks.length}`,
          documentId: d.id,
          index: chunks.length,
          text: c.text,
          tokenCount: c.tokenCount,
          page: p.page,
          embedding: await embed(EMBEDDING_MODEL.passagePrefix + searchForm(c.text)),
          hasImage: false,
          ...(all.length > 0 ? { unitId: uid(all[0]) } : {}),
          ...(all.length > 1 ? { unitIds: all.map(uid) } : {}),
        })
      }
    }
  }

  const holds = (hit: ScoredChunk<ChunkRecord>, expect: string, v17: boolean) => {
    if (!v17) return labels(hit.chunk.documentId, hit.chunk.page, hit.chunk.text).includes(expect)
    const unit = hit.chunk.unitId ? units.get(hit.chunk.unitId) : undefined
    const linked = new Map<string, UnitRecord>()
    if (unit?.linkedUnitId && units.has(unit.linkedUnitId)) linked.set(unit.linkedUnitId, units.get(unit.linkedUnitId) as UnitRecord)
    return unitPassages({ hits: [{ ...hit, unit }], linked, hop: null }).some((p) => labels(p.documentId, p.page, p.text).includes(expect))
  }

  const rows: { id: string; group: string; scope: string; v16: number | null; v17: number | null; v17top: string }[] = []
  for (const scope of ['doc', 'all'] as const) {
    for (const q of QUERIES) {
      const pool = scope === 'doc' ? chunks.filter((c) => c.documentId === q.doc) : chunks
      const qEmb = await embed(EMBEDDING_MODEL.queryPrefix + searchForm(q.q))
      const candidates = hybridRankChunks(qEmb, q.q, pool, 15)
      const english = shouldRerank(q.q)
      // v1.6
      let old = candidates.slice(0, 3)
      if (english && candidates.length > 3) {
        old = applyRerank(await rerank(q.q, candidates.map(({ chunk }) => ({ id: chunk.id, text: chunk.text }))), candidates.map(({ chunk }) => chunk), 3)
      }
      // v1.7
      const fresh = await rankWithUnits(candidates, units, q.q, 3, english ? rerank : undefined)
      const rank = (hits: ScoredChunk<ChunkRecord>[], v17: boolean) => {
        const i = hits.findIndex((h) => holds(h, q.expect, v17))
        return i === -1 ? null : i + 1
      }
      if (process.env.DEBUG?.split(',').includes(q.id) && scope === 'doc') {
        const dbg = {
          q: q.q,
          expect: q.expect,
          v16: old.map((h) => ({ id: h.chunk.id, page: h.chunk.page, labels: labels(h.chunk.documentId, h.chunk.page, h.chunk.text), unitId: h.chunk.unitId, unitIds: h.chunk.unitIds })),
          v17: fresh.map((h) => {
            const u = units.get(h.chunk.unitId ?? '')
            return { id: h.chunk.id, unit: u?.id, title: u?.title, pages: u && [u.startPage, u.endPage], partLens: u?.parts.map((p) => p.text.length), sent: unitPassages({ hits: [{ ...h, unit: u }], linked: new Map(), hop: null }).map((p) => [p.page, p.text.length, labels(p.documentId, p.page, p.text)]) }
          }),
        }
        writeFileSync(join(ROOT, `eval/results/debug-${q.id}.json`), JSON.stringify(dbg, null, 1))
      }
      rows.push({ id: q.id, group: group(q), scope, v16: rank(old, false), v17: rank(fresh, true), v17top: fresh.map((h) => units.get(h.chunk.unitId ?? '')?.title.slice(0, 40) ?? h.chunk.id).join(' | ') })
    }
  }
  const summary: Record<string, unknown> = {}
  for (const scope of ['doc', 'all']) {
    for (const g of [...new Set(rows.map((r) => r.group))]) {
      const rs = rows.filter((r) => r.scope === scope && r.group === g)
      const pct = (f: (r: (typeof rs)[number]) => boolean) => Math.round((rs.filter(f).length / rs.length) * 1000) / 10
      summary[`${scope}:${g}`] = {
        n: rs.length,
        v16: { r1: pct((r) => r.v16 === 1), r3: pct((r) => r.v16 !== null) },
        v17: { r1: pct((r) => r.v17 === 1), r3: pct((r) => r.v17 !== null) },
      }
    }
  }
  const changed = rows.filter((r) => (r.v16 === 1) !== (r.v17 === 1) || (r.v16 === null) !== (r.v17 === null))
  writeFileSync(join(ROOT, 'eval/results/units.json'), `${JSON.stringify({ summary, changed }, null, 2)}\n`)
})
