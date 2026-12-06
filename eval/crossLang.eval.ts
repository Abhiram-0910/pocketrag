// v1.8 step H: why the cross-lingual question x5 (English question, Spanish notes) fell out of the
// top 3 in v1.7. Traces one question through each stage: hybrid order, the reranker over the
// windows, the shared-window unit scores, and rankUnits — with and without the reranker.
// Writes eval/results/crosslang.json (generated fixtures only; their text is ours).
import { it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AutoModelForSequenceClassification, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import { chunkText } from '../src/lib/chunker'
import type { ChunkRecord, UnitRecord } from '../src/lib/db'
import { searchForm } from '../src/lib/mathText'
import { analyzeDocument, unitsOfRange } from '../src/lib/pageStructure'
import { hybridRankChunks } from '../src/lib/retrieval'
import { EMBEDDING_MODEL, RERANK_BATCH, RERANK_MODEL } from '../src/lib/searchModels'
import { rankWithUnits, unitPassages, resolveUnits as _unused } from '../src/lib/units'
import { QUERIES } from './fixtures'
import { loadGeometry } from './structureLoad'

void _unused
const ROOT = new URL('..', import.meta.url).pathname
env.cacheDir = join(ROOT, 'eval/.cache')
env.allowLocalModels = false

it('traces the cross-lingual questions', async () => {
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

  const out: Record<string, unknown> = {}
  for (const docId of ['spanish-notes', 'hindi-notes']) {
    const { pages, labels } = await loadGeometry(join(ROOT, 'eval/fixtures', `${docId}.pdf`))
    const s = analyzeDocument(pages, labels)
    const uid = (n: number) => `${docId}:u${n}`
    const units = new Map<string, UnitRecord>(s.units.map((u, n) => [uid(n), { ...u, id: uid(n), documentId: docId } as UnitRecord]))
    const chunks: ChunkRecord[] = []
    for (const p of pages) {
      for (const c of chunkText(p.layout.text, { countTokens })) {
        const all = unitsOfRange(s.charUnit[p.page - 1]!, c.start, c.end)
        chunks.push({
          id: `${docId}#${chunks.length}`,
          documentId: docId,
          index: chunks.length,
          text: c.text,
          tokenCount: c.tokenCount,
          page: p.page,
          embedding: await embed(EMBEDDING_MODEL.passagePrefix + searchForm(c.text)),
          hasImage: false,
          ...(all.length > 0 ? { unitId: uid(all[0]!) } : {}),
          ...(all.length > 1 ? { unitIds: all.map(uid) } : {}),
        } as ChunkRecord)
      }
    }
    for (const q of QUERIES.filter((x) => x.kind === 'cross' && x.doc === docId)) {
      const qe = await embed(EMBEDDING_MODEL.queryPrefix + searchForm(q.q))
      const candidates = hybridRankChunks(qe, q.q, chunks, 15)
      const brief = (c: ChunkRecord) => `p${c.page}:${c.unitId ?? '-'}${c.unitIds ? `(+${c.unitIds.length - 1})` : ''}`
      const withRr = await rankWithUnits(candidates, units, q.q, 3, rerank)
      const without = await rankWithUnits(candidates, units, q.q, 3)
      const rrWindows = (await rerank(q.q, candidates.map(({ chunk }) => ({ id: chunk.id, text: chunk.text })))).sort((a, b) => b.score - a.score)
      out[q.id] = {
        expect: q.expect,
        units: s.units.length,
        hybridTop5: candidates.slice(0, 5).map(({ chunk }) => brief(chunk)),
        rerankWindowsTop5: rrWindows.slice(0, 5).map((r) => brief(chunks.find((c) => c.id === r.id)!)),
        withReranker: withRr.map(({ chunk }) => brief(chunk)),
        withoutReranker: without.map(({ chunk }) => brief(chunk)),
        expectedPage: pages.findIndex((p) => searchForm(p.layout.text).toLowerCase().includes(q.expect.split('-')[1] ?? '')) + 1,
        passagesSent: unitPassages({ hits: withRr.map(({ chunk, score }) => ({ chunk, score, unit: chunk.unitId ? units.get(chunk.unitId) : undefined })), linked: new Map(), hop: null }).map((p) => `p${p.page}`),
      }
    }
  }
  writeFileSync(join(ROOT, 'eval/results/crosslang.json'), `${JSON.stringify(out, null, 2)}\n`)
})
