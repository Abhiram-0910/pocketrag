// Step L (v1.7, Phase 11) reading engine, in a real browser against the production headers.
// Uses the two local, gitignored real-world PDFs (eval/fixtures/ids.pdf, eval/fixtures/math.pdf)
// in "This device only" mode, so no answer request is made at all. Checks:
//   1. ids.pdf "Describe about Data Cube Aggregation": the matched unit is Q1 on PDF pages 18–19,
//      drawn as crops; exactly three figures, captioned Fig. 1/2/3; no banner among them.
//   2. A crop opens the whole page in the citation dialog.
//   3. math.pdf problem 3: the problem plus its linked solution, labelled "p. 98 (PDF page 104)".
//   4. No page of either PDF is offered OCR as "read poorly".
//   5. A document stripped of its units (as if read by v1.6) shows one "Re-read" line, and
//      re-reading restores its units.
//   6. No console error mentions a source map; no CSP violation.
// Screenshots go to $OUT (default: a temp dir).
//
//   npm run build && npx wrangler pages dev dist --port 8788 --compatibility-date=2026-07-29 &
//   NODE_PATH=$(npm root -g) node e2e/step-l-reading.cjs
//
// Model downloads (Hugging Face / jsDelivr) are real; a persistent profile in $PROFILE caches them.
const pw = require('playwright')
const fs = require('fs')
const os = require('os')
const path = require('path')

// v1.9: BYOK, the answer switches and Delete everything live in the Settings drawer (a modal
// <dialog>, so the composer is inert behind it); these open or close it as a step needs.
async function closeSettings(page) {
  if (await page.locator('dialog[data-settings][open]').count()) await page.getByRole('button', { name: 'Close settings' }).click()
}


const APP = (process.env.APP_URL || 'http://localhost:8788').replace(/\/$/, '')
const OUT = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'step-l-'))
const PROFILE = process.env.PROFILE || path.join(os.tmpdir(), 'pocketrag-step-l-profile')
const FIX = path.join(__dirname, '..', 'eval', 'fixtures')
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function main() {
  for (const f of ['ids.pdf', 'math.pdf']) if (!fs.existsSync(path.join(FIX, f))) throw new Error(`missing eval/fixtures/${f}`)
  const context = await pw.chromium.launchPersistentContext(PROFILE, { viewport: { width: 1280, height: 1000 } })
  await context.addInitScript(() => {
    localStorage.setItem('pocketrag:has-visited-app', 'true')
    localStorage.setItem('pocketrag:device-only', 'true')
  })
  const page = context.pages()[0] ?? (await context.newPage())
  const consoleLines = []
  page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`))
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message}`))
  await page.goto(APP)
  // Start clean: delete every stored document from a previous run.
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      const r = indexedDB.deleteDatabase('pocketrag')
      r.onsuccess = r.onerror = r.onblocked = () => resolve()
    })
  })
  await page.reload()

  const upload = async (file) => {
    const t = Date.now()
    await page.setInputFiles('dialog[data-add-documents] input[type="file"][accept="application/pdf"]', path.join(FIX, file))
    await page.waitForFunction((n) => [...document.querySelectorAll('li[data-document]')].some((li) => li.textContent.includes(n) && li.querySelector('[aria-label^="Options for"]')), file, { timeout: 900_000 })
    return Date.now() - t
  }
  const ask = async (q, file) => {
    await closeSettings(page)
    await page.locator('#question-input').fill(q)
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    // The new turn's unit (an earlier answer's block may still be on screen).
    // v1.9: every turn shows its unit; the new turn's is the one in #answer-area (the leaf).
    await page.waitForFunction((f) => document.querySelector('#answer-area [data-matched-unit]')?.textContent.includes(f), file, { timeout: 120_000 })
    await page.waitForFunction(() => !document.querySelector('#answer-area [data-matched-unit] [role="status"]'), null, { timeout: 60_000 })
  }

  // 1–2. ids.pdf
  const idsMs = await upload('ids.pdf')
  check('ids.pdf indexed', true, `${idsMs} ms`)
  await ask('Describe about Data Cube Aggregation', 'ids.pdf')
  const top = page.locator('#answer-area [data-matched-unit] [data-unit]').first()
  check('ids: top unit is Q1 on PDF 18–19', (await top.getAttribute('data-unit-pages')) === '18-19' && (await top.textContent()).includes('Q1. Describe about Data Cube Aggregation'), await top.getAttribute('data-unit-pages'))
  const crops = await top.locator('canvas').count()
  check('ids: unit drawn as crops', crops >= 2, `${crops} crops`)
  await page.locator('#answer-area [data-answer-figures] figure').first().waitFor({ timeout: 60_000 })
  const captions = await page.locator('#answer-area [data-answer-figures] figcaption').allTextContents()
  check(
    'ids: exactly Figs 1, 2, 3 with captions',
    captions.length === 3 && /^Fig\. 1 /.test(captions[0]) && /^Fig\. 2 /.test(captions[1]) && /^Fig\. 3 /.test(captions[2]),
    captions.map((c) => c.slice(0, 40)).join(' | '),
  )
  const sizes = await page.locator('#answer-area [data-answer-figures] canvas').evaluateAll((cs) => cs.map((c) => `${c.width}x${c.height}`))
  check('ids: no banner-shaped figure', sizes.every((s) => Number(s.split('x')[1]) > 120), sizes.join(', '))
  check('ids: no page text dumped beside the unit', !(await page.locator('#answer-area [data-source-match]').count()))
  check('ids: text view collapsed', (await top.locator('details[data-unit-text]').getAttribute('open')) === null)
  await page.screenshot({ path: path.join(OUT, 'ids-q1.png'), fullPage: true })
  // v1.9: a crop opens its page in the source panel.
  await top.locator('button[aria-label$="open the whole page"]').first().click()
  const dialog = page.locator('[data-source-panel]')
  await dialog.locator('canvas').waitFor({ timeout: 30_000 })
  const pageLabel = await dialog.locator('h2 + p').textContent()
  check('ids: crop opens the whole page', pageLabel.includes('page 18'), pageLabel.trim())
  await page.screenshot({ path: path.join(OUT, 'ids-panel.png') })
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()

  // 3. math.pdf
  const mathMs = await upload('math.pdf')
  check('math.pdf indexed', true, `${mathMs} ms`)
  // v1.9: search only math.pdf (the composer's scope chip).
  await page.locator('[data-scope-chip]').click()
  await page.getByRole('checkbox', { name: 'math.pdf' }).check()
  await page.keyboard.press('Escape')
  await ask("Use the definition of derivative to find f'(2) for f(x) = x + 1/x", 'math.pdf')
  const units = page.locator('#answer-area [data-matched-unit] [data-unit]')
  const problemText = await units.nth(0).textContent()
  const solutionText = (await units.count()) > 1 ? await units.nth(1).textContent() : ''
  check('math: problem 3 on p. 20 (PDF page 26)', /3\. Use the definition of derivative/.test(problemText) && problemText.includes('p. 20 (PDF page 26)'), problemText.slice(0, 120))
  check('math: linked solution on p. 98 (PDF page 104)', solutionText.includes('Its solution in the book') && solutionText.includes('p. 98 (PDF page 104)'), solutionText.slice(0, 120))
  await page.screenshot({ path: path.join(OUT, 'math-p3.png'), fullPage: true })

  // 4. No "read poorly" pages.
  const poor = await page.locator('[data-low-confidence]').evaluateAll((els) => els.map((e) => e.getAttribute('data-low-confidence')))
  check('no page flagged as read poorly', poor.length === 0, poor.join(' / ') || 'none')

  // 5. Simulate a v1.6 document: drop ids.pdf's units and structure stamp, reload.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('pocketrag')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const tx = db.transaction(['documents', 'units', 'chunks'], 'readwrite')
    const docs = await new Promise((r) => (tx.objectStore('documents').getAll().onsuccess = (e) => r(e.target.result)))
    const ids = docs.find((d) => d.fileName === 'ids.pdf')
    delete ids.structure
    tx.objectStore('documents').put(ids)
    const units = tx.objectStore('units')
    const keys = await new Promise((r) => (units.index('documentId').getAllKeys(ids.id).onsuccess = (e) => r(e.target.result)))
    keys.forEach((k) => units.delete(k))
    await new Promise((r) => (tx.oncomplete = r))
    db.close()
  })
  await page.reload()
  // v1.9: the row says "Can be read better"; its menu opens the Re-read panel.
  const hint = page.locator('li[data-document]', { hasText: 'Can be read better' })
  await hint.first().waitFor({ timeout: 30_000 })
  check('old document shows one Re-read hint', (await hint.count()) === 1 && (await hint.first().textContent()).includes('ids.pdf'), (await hint.first().textContent()).trim())
  await hint.first().getByRole('button', { name: /^Options for/ }).click()
  await page.getByRole('menuitem', { name: 'Re-read for better results' }).click()
  const line = page.locator('[data-reread]')
  await page.screenshot({ path: path.join(OUT, 'reread.png') })
  const reread = line.getByRole('button', { name: 'Re-read for better results' })
  if (await reread.count()) {
    await reread.click()
    await hint.first().waitFor({ state: 'detached', timeout: 600_000 })
    check('re-read restores units (hint gone)', (await page.locator('li[data-document]', { hasText: 'Can be read better' }).count()) === 0)
  } else check('re-read restores units (hint gone)', false, 'PDF not kept: no Re-read button')

  // 6. Console.
  const sourceMap = consoleLines.filter((l) => /source ?map/i.test(l))
  const csp = consoleLines.filter((l) => /Content Security Policy|Refused to/i.test(l))
  check('no source-map console error', sourceMap.length === 0, sourceMap.join(' | ').slice(0, 200))
  check('no CSP violation', csp.length === 0, csp.join(' | ').slice(0, 200))

  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, consoleErrors: consoleLines.filter((l) => l.startsWith('error')) }, null, 2))
  console.log(`screenshots and results: ${OUT}`)
  await context.close()
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
