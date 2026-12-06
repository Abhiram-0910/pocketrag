// v1.8 verify sweep (Phase 12 step E gate): every linked problem in math.pdf whose problem is
// single-part and whose book solution has one plain final value, solved again by the model
// through the real Worker prompt (`verify: true`, problem statement only, never the solution).
// Needs `wrangler dev` on :8787 (worker/.dev.vars key). Writes eval/results/verify.json with
// problem numbers and values only (the PDF is third-party; no text is written).
import { it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { analyzeDocument } from '../src/lib/pageStructure'
import { bookValue, disagrees, modelValue } from '../src/lib/verify'
import { loadGeometry } from './structureLoad'
import { callWorker, sleep } from './worker'

const ROOT = new URL('..', import.meta.url).pathname
it.skipIf(!existsSync(join(ROOT, 'eval/fixtures/math.pdf')))('verify sweep over math.pdf linked problems', async () => {
  const { pages, labels } = await loadGeometry(join(ROOT, 'eval/fixtures/math.pdf'))
  const s = analyzeDocument(pages, labels)
  const text = (n: number) => s.units[n]!.parts.map((p) => p.text).join(' ')
  const pairs = s.units.flatMap((u, n) => {
    if (u.kind !== 'problem' || u.linked === undefined) return []
    const problem = text(n)
    if (/\(\s*[ab]\s*\)/.test(problem)) return []
    const book = bookValue(text(u.linked))
    return book === null ? [] : [{ n, number: u.number, page: u.startPage, problem, book }]
  })
  const linkedTotal = s.units.filter((u) => u.kind === 'problem' && u.linked !== undefined).length
  const rows = []
  for (const p of pairs) {
    // As the app (QueryPanel.runVerify): two independent solves; a disagreement only when both
    // agree with each other and not with the book.
    const body = { question: 'Solve this problem.', chunks: [{ text: p.problem.slice(0, 2000), page: p.page, score: 1, documentId: 'math' }], verify: true }
    const [a, b] = await Promise.all([callWorker(body), callWorker(body)])
    const m1 = modelValue(a.answer)
    const m2 = modelValue(b.answer)
    const model = m1 !== null && m2 !== null && !disagrees(m1, m2) ? m1 : null
    rows.push({ unit: p.n, problem: p.number, page: p.page, book: p.book, solves: [m1, m2], model, disagree: disagrees(p.book, model), noFinal: model === null })
    console.log(JSON.stringify(rows[rows.length - 1]))
    await sleep(1500)
  }
  const checked = rows.filter((r) => !r.noFinal)
  const result = {
    linkedProblems: linkedTotal,
    paired: pairs.length,
    modelGaveNoValue: rows.length - checked.length,
    agree: checked.filter((r) => !r.disagree).length,
    disagree: checked.filter((r) => r.disagree).length,
    disagreeShare: checked.length ? checked.filter((r) => r.disagree).length / checked.length : 0,
    rows,
  }
  writeFileSync(join(ROOT, 'eval/results/verify.json'), `${JSON.stringify(result, null, 2)}\n`)
})
