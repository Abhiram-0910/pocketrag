// Step O (v2.0, Phase 13b) acceptance, in a real browser against the production headers
// (wrangler pages dev) with the API forwarded to a local Worker: export (print to PDF and
// Markdown), empty states and "Try asking" chips, the landing page, AI blocks, screenshots.
// Uses the two local, gitignored books (eval/fixtures/ids.pdf, math.pdf); up to 3 live answers.
//
//   (cd worker && node_modules/.bin/wrangler dev --port 8787)
//   npm run build && npx wrangler pages dev dist --port 8788 --compatibility-date=2026-07-29
//   NODE_PATH=$(npm root -g) OUT=/tmp/step-o node e2e/step-o-finish.cjs
//
// PROFILE keeps the browser profile (documents and answers) between runs; ONLY=export|chips|
// landing|shots runs one part. Exits 1 on any failed check.
const pw = require('playwright')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const APP = (process.env.APP_URL || 'http://localhost:8788').replace(/\/$/, '')
const API = 'https://pocketrag-answer.abhiram-dev.workers.dev'
const LOCAL_API = process.env.API_URL || 'http://localhost:8787'
const OUT = process.env.OUT || '/tmp/step-o'
const PROFILE = process.env.PROFILE || path.join(OUT, 'profile')
const ONLY = process.env.ONLY
const FIX = path.join(__dirname, '../eval/fixtures')
fs.mkdirSync(OUT, { recursive: true })

const QUESTIONS = [
  { q: 'Describe about Data Cube Aggregation', doc: 'ids.pdf' },
  { q: 'Use the definition of derivative to find f′(2) for f(x) = x + 1/x', doc: 'math.pdf' },
  { q: '¿Qué son los pasos típicos del preprocesamiento de datos − y por qué π no aparece?', doc: 'ids.pdf' },
  { q: 'Use the definition of derivative to find f′(3) for f(x) = x + 1/x', doc: 'math.pdf' },
]

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` :: ${String(detail).slice(0, 500)}`}`)
}

async function main() {
  const context = await pw.chromium.launchPersistentContext(PROFILE, { viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  await context.addInitScript(() => {
    // Headless has no print dialog: count the calls and leave the print view up for page.pdf().
    window.__prints = 0
    window.print = () => window.__prints++
  })
  const apiCalls = []
  await context.route(`${API}/**`, async (route) => {
    const req = route.request()
    apiCalls.push(`${req.method()} ${new URL(req.url()).pathname}`)
    const res = await route.fetch({ url: req.url().replace(API, LOCAL_API), headers: { ...req.headers(), origin: 'http://localhost:5173' } })
    await route.fulfill({ response: res, headers: { ...res.headers(), 'access-control-allow-origin': APP } })
  })
  const page = context.pages()[0] ?? (await context.newPage())
  const csp = []
  page.on('console', (m) => /Content Security Policy|Refused to/i.test(m.text()) && csp.push(m.text()))
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  const upload = async (file) => {
    const row = page.locator('li[data-document]', { hasText: file })
    if (!(await row.count())) await page.setInputFiles('dialog[data-add-documents] input[type="file"][accept="application/pdf"]', path.join(FIX, file))
    await page.waitForFunction((n) => [...document.querySelectorAll('li[data-document]')].some((li) => li.textContent.includes(n) && li.querySelector('[aria-label^="Options for"]')), file, { timeout: 900_000 })
  }
  const scopeTo = async (file) => {
    await page.locator('[data-scope-chip]').click()
    for (const f of ['ids.pdf', 'math.pdf']) await page.getByRole('checkbox', { name: f }).setChecked(f === file)
    await page.keyboard.press('Escape')
  }
  const settled = () =>
    page.waitForFunction(
      () => {
        const area = document.querySelector('#answer-area')
        return !!area && !!area.querySelector('[data-instant-turn], [data-answer-status], [data-local-turn], [role="alert"]') && !document.querySelector('[data-streamed-answer], [data-answer-progress]')
      },
      null,
      { timeout: 180_000 },
    )
  const ask = async (q) => {
    const turns = await page.locator('[data-turn]').count()
    await page.locator('#question-input').fill(q)
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await page.waitForFunction((n) => document.querySelectorAll('[data-turn]').length > n, turns, { timeout: 120_000 })
    await page.waitForTimeout(500)
    await settled()
  }
  const latestTurns = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const r = indexedDB.open('pocketrag-history')
          r.onsuccess = () => {
            const all = r.result.transaction('turns').objectStore('turns').getAll()
            all.onsuccess = () => resolve(all.result.sort((a, b) => a.createdAt - b.createdAt))
          }
        }),
    )
  const exportAs = async (item) => {
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    await page.getByRole('menuitem', { name: item }).click()
  }

  const ctx = { page, context, apiCalls, csp, upload, scopeTo, ask, settled, latestTurns, exportAs }
  await page.goto(APP)
  await page.evaluate(() => localStorage.setItem('pocketrag:has-visited-app', 'true'))
  await page.reload()
  await upload('ids.pdf')
  await upload('math.pdf')

  if (!ONLY || ONLY === 'export') await exportPart(ctx)
  if (!ONLY || ONLY === 'chips') await chipsPart(ctx)
  if (!ONLY || ONLY === 'shots') await shotsPart(ctx)
  if (!ONLY || ONLY === 'landing') await landingPart()

  check('0 CSP console errors', csp.length === 0, csp.join(' | '))
  check('0 page errors', errors.length === 0, errors.join(' | '))
  await context.close()
  const failed = results.filter((r) => !r.ok)
  console.log(`${results.length - failed.length}/${results.length} passed`)
  if (failed.length) process.exit(1)
}

async function exportPart({ page, scopeTo, ask, latestTurns, exportAs }) {
  if ((await page.locator('[data-turn]').count()) !== QUESTIONS.length) {
    await page.getByRole('button', { name: 'New chat' }).first().click()
    for (const { q, doc } of QUESTIONS) {
      await scopeTo(doc)
      await ask(q)
    }
  }
  const turns = (await latestTurns()).slice(-QUESTIONS.length)
  check('export: four turns', turns.map((t) => t.question).join() === QUESTIONS.map((x) => x.q).join(), turns.map((t) => `${t.status}:${t.question}`).join(' | '))
  console.log('statuses', turns.map((t) => `${t.status}${t.instantUnitId ? ' (instant)' : ''}`).join(', '))

  await exportAs(/PDF/)
  const preparing = await page.locator('[data-export-status]').textContent()
  await page.waitForFunction(() => window.__prints > 0, null, { timeout: 180_000 })
  check('export: "Preparing…" while the crops are drawn', preparing === 'Preparing…', preparing)
  const shown = await page.locator('[data-print-view]').isVisible()
  check('export: the print view is never on screen', !shown)
  const dom = await page.evaluate(() =>
    [...document.querySelectorAll('[data-print-turn]')].map((t) => ({
      question: t.querySelector('h2').textContent,
      figures: [...t.querySelectorAll('[data-print-figure]')].map((f) => ({ caption: f.querySelector('figcaption').textContent, w: f.querySelector('canvas').width, h: f.querySelector('canvas').height })),
      missing: t.querySelectorAll('[data-print-missing]').length,
      chips: t.querySelectorAll('[data-ai-chip]').length,
      blocks: t.querySelectorAll('[data-ai-block]').length,
    })),
  )
  fs.writeFileSync(path.join(OUT, 'print-dom.json'), JSON.stringify(dom, null, 2))
  await page.emulateMedia({ media: 'print' })
  await page.setViewportSize({ width: 794, height: 1123 })
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ media: 'print', colorScheme: scheme })
    await page.screenshot({ path: path.join(OUT, `export-794-${scheme}.png`), fullPage: true })
  }
  await page.emulateMedia({ media: null, colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 900 })
  const pdf = path.join(OUT, 'conversation.pdf')
  await page.pdf({ path: pdf, format: 'A4', printBackground: false, preferCSSPageSize: true })
  const text = execFileSync('pdftotext', ['-layout', pdf, '-']).toString()
  const flat = text.replace(/\s+/g, ' ')
  fs.writeFileSync(path.join(OUT, 'conversation.txt'), text)
  const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf]).toString())[1])
  console.log('PDF pages', pages)
  for (const { q } of QUESTIONS) check(`export PDF: question exactly: ${q.slice(0, 40)}`, flat.includes(q), flat.slice(0, 300))
  // Order in the paper: each figure's caption sits between its own question and the next.
  let misplaced = 0
  dom.forEach((t, i) => {
    const from = flat.indexOf(QUESTIONS[i].q)
    const to = i + 1 < dom.length ? flat.indexOf(QUESTIONS[i + 1].q) : flat.indexOf('What was sent to the AI')
    const part = flat.slice(from, to)
    for (const f of t.figures) if (!part.includes(f.caption.replace(/\s+/g, ' ').slice(0, 60))) misplaced++
  })
  check('export PDF: every figure under its own question', misplaced === 0, `${misplaced} misplaced`)
  check('export PDF: the instant turns carry their crops', dom[0].figures.length > 0 && dom[1].figures.length > 0 && dom.every((t) => t.missing === 0), JSON.stringify(dom))
  check('export PDF: one chip per AI block', dom.every((t) => t.chips === t.blocks), JSON.stringify(dom))
  const chunks = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const r = indexedDB.open('pocketrag')
        r.onsuccess = () => {
          const all = r.result.transaction('chunks').objectStore('chunks').getAll()
          all.onsuccess = () => resolve(all.result.map((c) => ({ id: c.id, text: c.text })))
        }
      }),
  )
  // Any 80 characters of a cited passage in a row, outside the answers themselves, would be raw text.
  const answers = turns.map((t) => (t.answer ?? '').replace(/\s+/g, ' ')).join(' ')
  const cited = new Set(turns.flatMap((t) => t.citations.map((c) => c.chunkId)))
  const squash = (s) => s.replace(/\s+/g, ' ')
  const raw = chunks.filter((c) => cited.has(c.id)).filter(({ text: t }) => {
    const s = squash(t)
    for (let i = 0; i + 80 <= s.length; i += 20) if (flat.includes(s.slice(i, i + 80)) && !answers.includes(s.slice(i, i + 80))) return true
    return false
  })
  check('export PDF: no raw chunk text', cited.size > 0 && raw.length === 0, raw.map((c) => c.text.slice(0, 100)).join(' | '))
  check('export PDF: no scores', !/\bscore\b|\b0\.\d{3}\b/i.test(flat), (flat.match(/.{40}(?:\bscore\b|\b0\.\d{3}\b).{20}/i) || [''])[0])
  check('export PDF: ends with what was sent', /What was sent to the AI.*(passages? from|Nothing was sent)/.test(flat), flat.slice(-400))
  // The dialog closing takes the print view away again (page.pdf fires afterprint itself).
  await page.waitForFunction(() => !document.querySelector('[data-print-view]'), null, { timeout: 5000 }).catch(() => {})
  check('export: the print view is gone afterwards', (await page.locator('[data-print-view]').count()) === 0 && (await page.locator('[data-export-status]').textContent()) === '')

  const [download] = await Promise.all([page.waitForEvent('download'), exportAs(/Markdown/)])
  const mdFile = path.join(OUT, 'conversation.md')
  await download.saveAs(mdFile)
  const md = fs.readFileSync(mdFile, 'utf8')
  check('export Markdown: every question exactly', QUESTIONS.every(({ q }) => md.includes(q)))
  check('export Markdown: figure placeholders', /\[Figure: ids\.pdf, .*\]/.test(md) && /\[Figure: math\.pdf, .*\]/.test(md))
  check('export Markdown: maths as LaTeX source', /\$[^$]*\\frac|\$[^$]+\$/.test(md), md.slice(0, 600))
  check('export Markdown: no tags, no scores, no images', !/<\/?ai>|\bscore\b|!\[/.test(md))
  check('export Markdown: file name', /^[\p{L}\p{N}-]+\.md$/u.test(download.suggestedFilename()), download.suggestedFilename())
}

// "Try asking": from the stored units, with no request at all; clicking one asks it.
async function chipsPart({ page, scopeTo, settled, latestTurns }) {
  const sent = []
  const onRequest = (r) => sent.push(r.url())
  const units = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const r = indexedDB.open('pocketrag')
        r.onsuccess = () => {
          const all = r.result.transaction('units').objectStore('units').getAll()
          all.onsuccess = () => resolve(all.result.map((u) => `${u.title} ${u.parts.map((p) => p.text).join(' ')}`.replace(/\s+/g, ' ')))
        }
      }),
  )
  await page.getByRole('button', { name: 'New chat' }).first().click()
  page.on('request', onRequest)
  for (const doc of ['ids.pdf', 'math.pdf', null]) {
    if (doc) await scopeTo(doc)
    else {
      await page.locator('[data-scope-chip]').click()
      await page.getByRole('checkbox', { name: 'All documents' }).check()
      await page.keyboard.press('Escape')
    }
    await page.waitForTimeout(800)
    const chips = await page.locator('[data-try-asking] button').allTextContents()
    console.log(`chips ${doc ?? 'all documents'}:`, JSON.stringify(chips))
    check(`chips: 1 to 4 for ${doc ?? 'all documents'}`, chips.length > 0 && chips.length <= 4)
    check(`chips: each is the document's own text (${doc ?? 'all documents'})`, chips.every((c) => units.some((u) => u.replace(/ ([.?])/g, '$1').includes(c.replace(/ ([.?])/g, '$1')))), JSON.stringify(chips))
  }
  page.off('request', onRequest)
  check('chips: 0 network calls', sent.length === 0, sent.join(' '))
  const first = page.locator('[data-try-asking] button').first()
  const text = await first.textContent()
  await first.click()
  await page.waitForFunction(() => document.querySelectorAll('[data-turn]').length === 1, null, { timeout: 120_000 })
  await settled()
  check('chips: clicking one asks it', (await latestTurns()).at(-1).question === text, text)
}

async function bothSchemes(page, name) {
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(OUT, `${name}-${colorScheme}.png`), fullPage: name === 'landing' || name === 'export' })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

// The thread with an AI block and the export preview, light and dark.
async function shotsPart({ page, exportAs }) {
  await page.locator('[data-conversation], nav li button', { hasText: QUESTIONS[0].q.slice(0, 20) }).last().click()
  await page.waitForFunction((n) => document.querySelectorAll('[data-turn]').length === n, QUESTIONS.length)
  const block = page.locator('[data-ai-block]').first()
  await block.waitFor({ timeout: 30_000 })
  check('labels: one chip per AI block, none on notes-backed text', await page.evaluate(() => [...document.querySelectorAll('[data-ai-block]')].every((b) => b.querySelectorAll('[data-ai-chip]').length === 1) && [...document.querySelectorAll('[data-ai-chip]')].every((c) => c.closest('[data-ai-block]'))))
  await block.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(1500)
  await bothSchemes(page, 'thread')
  await exportAs(/PDF/)
  await page.waitForFunction((n) => window.__prints > n, await page.evaluate(() => window.__prints), { timeout: 180_000 }).catch(() => {})
  await page.locator('[data-print-view]').waitFor({ state: 'attached' })
  await page.setViewportSize({ width: 794, height: 1123 })
  await page.emulateMedia({ media: 'print' })
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ media: 'print', colorScheme })
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(OUT, `export-${colorScheme}.png`), fullPage: true })
  }
  await page.emulateMedia({ media: 'screen', colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
}

// A first visit in a fresh profile: the landing page, then the app with no documents.
async function landingPart() {
  const browser = await pw.chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  const csp = []
  page.on('console', (m) => /Content Security Policy|Refused to/i.test(m.text()) && csp.push(m.text()))
  await page.goto(APP)
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  for (const t of ['Your own page, not a paraphrase', 'AI-written text is always marked', 'Nothing uploaded unless you ask', 'Who it is for', 'This device only', 'your own paid API key']) check(`landing: ${t}`, text.includes(t))
  check('landing: one action', (await page.getByRole('button').count()) === 1 && (await page.getByRole('button', { name: 'Open the app' }).count()) === 1)
  check('landing: footer has Privacy and GitHub', (await page.locator('footer a').allTextContents()).join() === 'Privacy,GitHub')
  check('landing: the page crop loads', await page.locator('main img').evaluate((i) => i.complete && i.naturalWidth > 0))
  check('landing: no compliance claims', !/HIPAA|GDPR|SOC ?2|ISO ?27|compliant|certified/i.test(text))
  await bothSchemes(page, 'landing')
  await page.setViewportSize({ width: 375, height: 800 })
  check('landing: no sideways scroll at 375px', await page.evaluate(() => document.documentElement.scrollWidth <= 375))
  await page.screenshot({ path: path.join(OUT, 'landing-375.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('button', { name: 'Open the app' }).click()
  await page.locator('[data-empty-documents]').waitFor()
  check('empty: one dropzone in the thread', (await page.locator('[data-empty-documents] input[type="file"]').count()) === 1)
  await bothSchemes(page, 'empty')
  await page.getByRole('button', { name: 'Your files stay on this device' }).click()
  check('empty: the InfoTip says files are never uploaded', (await page.locator('[data-infotip]:visible').innerText()).includes('never uploaded'))
  await page.keyboard.press('Escape')
  // Adding from the centred dropzone works, and the thread says what is happening.
  await page.setInputFiles('[data-empty-documents] input[type="file"]', path.join(FIX, 'figures-notes.pdf'))
  await page.locator('[data-empty-reading]').waitFor({ timeout: 15_000 })
  await page.locator('[data-try-asking]').waitFor({ timeout: 300_000 })
  await bothSchemes(page, 'chips')
  check('landing/empty: 0 CSP console errors', csp.length === 0, csp.join(' | '))
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
