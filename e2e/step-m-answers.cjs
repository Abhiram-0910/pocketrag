// Step M (v1.8, Phase 12) answer engine, in a real browser against the production headers and the
// deployed Worker (live shared-tier calls, ~12 of the 50/day). Uses the two local, gitignored
// real-world PDFs (eval/fixtures/ids.pdf, eval/fixtures/math.pdf). Checks the Phase 12
// acceptance list:
//   1. ids "Describe about Data Cube Aggregation": instant notes answer (Q1, Figs 1–3, status
//      "Answered from your notes", nothing sent); "Explain this" covers every heading of the unit.
//   2. math problem 3 instant (book 3/4); f′(3) variant labelled "Your notes' method, your
//      numbers" with 8/9; problem 10 instant (120); with "Check book answers" on, problem 9
//      shows the Check line (9 vs 8) and problems 3 and 10 don't.
//   3. A topic absent from ids.pdf: "Not in your notes — answered by AI", no notes labels.
//   4. (a) gibberish with Let AI fill gaps on: never "Answered from your notes" or a notes label;
//      (b) an off-topic question with it off: "Nothing found".
//   6. Maths renders as MathML ($f^\prime(2)$, \frac{1}{x}: one mocked answer, exact strings);
//      0 inline style attributes in the DOM at every step; 0 CSP console errors.
//   9. The Receipt line of one real answer (passages, pages, characters).
// Desktop (1280×1000) and mobile (Pixel 7 emulation) screenshots go to $OUT. Screenshots use
// caret: 'initial': Playwright's default caret hiding writes an inline style onto every input
// (and trips the CSP), which the inline-style check would then count as the app's.
//
//   npm run build && npx wrangler pages dev dist --port 4173 --compatibility-date=2026-07-29 &
//   NODE_PATH=$(npm root -g) node e2e/step-m-answers.cjs
//
// Against a local Worker (`wrangler dev`, no shared quota; no CSP headers either):
//   VITE_API_BASE_URL=http://localhost:8787 npx vite build --outDir /tmp/dist-local
//   npx vite preview --outDir /tmp/dist-local --port 4173 &
//   API_URL=http://localhost:8787 NODE_PATH=$(npm root -g) node e2e/step-m-answers.cjs
//
// MODE=csp: no live calls at all — the production build under public/_headers, every answer a
// mocked event stream full of maths (half-written formulas arrive mid-stream), checked for CSP
// violations and inline styles on desktop and mobile.
//
// Port 4173 is one of the Worker's allowed dev origins (worker/src/cors.ts).
const pw = require('playwright')
const fs = require('fs')
const os = require('os')
const path = require('path')

// v1.9: BYOK, the answer switches and Delete everything live in the Settings drawer (a modal
// <dialog>, so the composer is inert behind it); these open or close it as a step needs.
async function openSettings(page) {
  if (await page.locator('dialog[data-settings][open]').count()) return
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('dialog[data-settings][open]').waitFor()
}
async function closeSettings(page) {
  if (await page.locator('dialog[data-settings][open]').count()) await page.getByRole('button', { name: 'Close settings' }).click()
}


const APP = (process.env.APP_URL || 'http://localhost:4173').replace(/\/$/, '')
// The Worker the build talks to (VITE_API_BASE_URL); mocks are routed there.
const API = (process.env.API_URL || 'https://pocketrag-answer.abhiram-dev.workers.dev').replace(/\/$/, '')
const OUT = process.env.OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'step-m-'))
const PROFILE = process.env.PROFILE || path.join(os.tmpdir(), 'pocketrag-step-m-profile')
const FIX = path.join(__dirname, '..', 'eval', 'fixtures')
const results = []
const report = {}
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`)
}

const Q = {
  cube: 'Describe about Data Cube Aggregation',
  p3: "Use the definition of derivative to find f'(2) for f(x) = x + 1/x",
  p3v: "Use the definition of derivative to find f'(3) for f(x) = x + 1/x",
  p9: "Suppose that f(x) and g(x) are differentiable functions and that h(x) = f(x)g(x). Using the table of values h(1) = 24, g(1) = 6, f'(1) = -2, h'(1) = 20, find g'(1).",
  p10: "Given F(x) = f^2(g(x)), g(1) = 2, g'(1) = 3, f(2) = 4, and f'(2) = 5, find F'(1).",
  absent: 'What is a blockchain consensus algorithm such as proof of stake?',
  gibberish: 'qwzx plorb vrenk tamsul?',
  offTopic: 'Who won the 2018 FIFA World Cup final?',
}

async function setup(context) {
  await context.addInitScript(() => {
    // Which element a CSP violation came from (logged by the styles check on failure).
    window.__csp = []
    window.__muts = []
    new MutationObserver((ms) => ms.forEach((m) => window.__muts.length < 20 && window.__muts.push(`${m.target.tagName}.${String(m.target.className).slice(0, 30)} style=${m.target.getAttribute('style')} @${Math.round(performance.now())}`))).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] })
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.sample} ${e.target && e.target.outerHTML ? e.target.outerHTML.slice(0, 200) : e.target}`))
    localStorage.setItem('pocketrag:has-visited-app', 'true')
    localStorage.setItem('pocketrag:device-only', 'false')
  })
}

function helpers(page, consoleLines) {
  page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`))
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message}`))
  const styleCount = () => page.evaluate(() => document.querySelectorAll('[style]').length)
  const styles = []
  const upload = async (file) => {
    await page.setInputFiles('input[type="file"][accept="application/pdf"]', path.join(FIX, file))
    await page.waitForFunction((n) => [...document.querySelectorAll('li[data-document]')].some((li) => li.textContent.includes(n) && li.querySelector('[aria-label^="Options for"]')), file, { timeout: 900_000 })
  }
  const fresh = async () => {
    const btn = page.getByRole('button', { name: 'New chat' }).first()
    // v1.9: below 1024px the sidebar is a drawer; open it first.
    if (!(await btn.isVisible())) await page.getByRole('button', { name: /sidebar/i }).first().click()
    await btn.click()
  }
  // Ask on a fresh conversation; resolves when the leaf is settled (instant, answered, local).
  const ask = async (q) => {
    await closeSettings(page)
    await fresh()
    await page.locator('#question-input').fill(q)
    await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await page.waitForFunction(
      () => {
        const area = document.querySelector('#answer-area')
        if (!area) return false
        const settled = area.querySelector('[data-instant-turn], [data-answer-status], [data-local-turn], [role="alert"]')
        return settled && !document.querySelector('[data-streamed-answer]') && !document.querySelector('[data-answer-progress]')
      },
      null,
      { timeout: 180_000 },
    )
    await page.waitForTimeout(300)
    const n = await styleCount()
    styles.push(n)
    if (n > 0) console.log('STYLED', q.slice(0, 30), JSON.stringify(await page.evaluate(() => ({ els: [...document.querySelectorAll('[style]')].slice(0, 3).map((e) => e.outerHTML.slice(0, 300)), csp: window.__csp.slice(0, 3), muts: window.__muts }))))
  }
  const status = () => page.locator('#answer-area [data-answer-status]').first().getAttribute('data-answer-status').catch(() => null)
  const kinds = () => page.locator('#answer-area [data-provenance]').evaluateAll((els) => els.map((e) => e.getAttribute('data-provenance')))
  const latestTurn = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const r = indexedDB.open('pocketrag-history')
          r.onsuccess = () => {
            const tx = r.result.transaction('turns')
            const all = tx.objectStore('turns').getAll()
            all.onsuccess = () => resolve(all.result.sort((a, b) => b.createdAt - a.createdAt)[0])
          }
        }),
    )
  return { upload, ask, status, kinds, latestTurn, styles, styleCount }
}

async function main() {
  for (const f of ['ids.pdf', 'math.pdf']) if (!fs.existsSync(path.join(FIX, f))) throw new Error(`missing eval/fixtures/${f}`)
  if (process.env.MOBILE_ONLY) return mobileOnly()
  if (process.env.MODE === 'csp') return cspOnly()
  const context = await pw.chromium.launchPersistentContext(PROFILE, { viewport: { width: 1280, height: 1000 } })
  await setup(context)
  const page = context.pages()[0] ?? (await context.newPage())
  const consoleLines = []
  const h = helpers(page, consoleLines)
  await page.goto(APP)
  await page.evaluate(async () => {
    for (const name of ['pocketrag', 'pocketrag-history'])
      await new Promise((resolve) => {
        const r = indexedDB.deleteDatabase(name)
        r.onsuccess = r.onerror = r.onblocked = () => resolve()
      })
  })
  await page.reload()

  // 1. ids.pdf
  await h.upload('ids.pdf')
  await h.ask(Q.cube)
  check('1 instant notes answer shown', (await page.locator('[data-instant-turn]').count()) === 1)
  check('1 status "Answered from your notes"', (await h.status()) === 'notes', await page.locator('#answer-area [data-answer-status]').first().textContent())
  const top = page.locator('#answer-area [data-matched-unit] [data-unit]').first()
  check('1 unit is Q1 (PDF 18–19)', (await top.getAttribute('data-unit-pages')) === '18-19')
  await page.locator('#answer-area [data-answer-figures] figure').first().waitFor({ timeout: 60_000 })
  const captions = await page.locator('#answer-area [data-answer-figures] figcaption').allTextContents()
  check('1 Figs 1–3', captions.length === 3 && captions.every((c, i) => c.startsWith(`Fig. ${i + 1} `)), captions.map((c) => c.slice(0, 12)).join(' | '))
  const instantTurn = await h.latestTurn()
  check('1 nothing sent for the instant answer', instantTurn.egress.length === 0 && instantTurn.status === 'local', `${instantTurn.egress.length} requests`)
  await page.screenshot({ path: path.join(OUT, 'desktop-1-instant.png'), fullPage: true, caret: 'initial' })

  // Explain this → whole unit, every heading covered.
  const headings = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const r = indexedDB.open('pocketrag')
        r.onsuccess = () => {
          const all = r.result.transaction('units').objectStore('units').getAll()
          all.onsuccess = () => resolve(all.result.find((u) => u.title.startsWith('Q1.'))?.headings ?? [])
        }
      }),
  )
  await page.getByRole('button', { name: 'Explain this' }).click()
  // The instant block gives way to the answered card once the model's answer has settled.
  await page.waitForFunction(() => !document.querySelector('[data-instant-turn]') && document.querySelector('#answer-area [data-answer-text]') && !document.querySelector('[data-streamed-answer]'), null, { timeout: 180_000 })
  const explained = await h.latestTurn()
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const answerNorm = norm(explained.answer ?? '')
  const missing = headings.filter((x) => !answerNorm.includes(norm(x)))
  report.explainHeadings = { headings, missing, status: await h.status(), kinds: await h.kinds() }
  check('1 Explain this covers every unit heading', headings.length > 0 && missing.length === 0, `${headings.length} headings [${headings.join(' | ')}]; missing: ${missing.join(' | ') || 'none'}`)
  check('1 Explain request sent the whole unit (wholeUnit)', explained.egress.length === 1, explained.egress.map((r) => `${r.counts['passage-text']} passages, ${r.passageChars} chars, ${r.passagePages} pages`).join('; '))
  // 9. Receipt line, as shown.
  await page.locator('#answer-area details summary', { hasText: 'Receipt' }).first().click()
  const receiptText = await page.locator('#answer-area details[open]').first().textContent()
  report.receiptLine = (/[^·]*passages? from \d+ pages? of your documents \([\d,]+ characters\)/.exec(receiptText) ?? [''])[0].trim()
  check('9 Receipt names passages, pages and characters', report.receiptLine.length > 0, report.receiptLine)
  await page.screenshot({ path: path.join(OUT, 'desktop-1-explain.png'), fullPage: true, caret: 'initial' })

  // 3. absent topic, AI fill on.
  await h.ask(Q.absent)
  const k3 = await h.kinds()
  report.absent = { status: await h.status(), kinds: k3 }
  check('3 "Not in your notes — answered by AI"', (await h.status()) === 'ai', JSON.stringify(report.absent))
  check('3 no notes/method labels', !k3.some((k) => k === 'notes' || k === 'method'))
  await page.screenshot({ path: path.join(OUT, 'desktop-3-absent.png'), fullPage: true, caret: 'initial' })

  // 4a. gibberish, AI fill on.
  await h.ask(Q.gibberish)
  report.gibberish = { status: await h.status(), kinds: await h.kinds(), answer: ((await h.latestTurn()).answer ?? '').slice(0, 200) }
  check('4a gibberish: never "Answered from your notes"', report.gibberish.status !== 'notes' && !report.gibberish.kinds.some((k) => k === 'notes' || k === 'method'), JSON.stringify(report.gibberish))

  // 4b. off-topic, AI fill off.
  await openSettings(page)
  await page.locator('[data-ai-fill-toggle] input').uncheck()
  await h.ask(Q.offTopic)
  report.offTopic = { status: await h.status(), answer: ((await h.latestTurn()).answer ?? '').slice(0, 200) }
  check('4b off-topic with AI fill off: "Nothing found"', report.offTopic.status === 'nothing', JSON.stringify(report.offTopic))
  await page.screenshot({ path: path.join(OUT, 'desktop-4b-nothing.png'), fullPage: true, caret: 'initial' })
  await openSettings(page)
  await page.locator('[data-ai-fill-toggle] input').check()
  await closeSettings(page)

  // 2. math.pdf
  await h.upload('math.pdf')
  // v1.9: search only math.pdf (the composer's scope chip). "Check book answers" is gone from
  // the UI (lib/featureFlags.ts VERIFY_UI), so no Check line is expected any more.
  await page.locator('[data-scope-chip]').click()
  await page.getByRole('checkbox', { name: 'math.pdf' }).check()
  await page.keyboard.press('Escape')
  check('2 Check book answers control removed', (await page.locator('[data-verify-toggle]').count()) === 0)
  for (const [key, book] of [['p3', /\(3\)\/\(4\s*\)/], ['p10', /= 120/], ['p9', /g\^\(′\)\(1\) = 9/]]) {
    await h.ask(Q[key])
    const units = page.locator('#answer-area [data-matched-unit] [data-unit]')
    const sol = (await units.count()) > 1 ? await units.nth(1).textContent() : ''
    check(`2 ${key} instant notes answer`, (await page.locator('[data-instant-turn]').count()) === 1 && (await h.status()) === 'notes')
    check(`2 ${key} book answer in the linked solution`, book.test(sol), sol.slice(0, 120))
    const turn = await h.latestTurn()
    check(`2 ${key} nothing sent (instant, verify off)`, turn.egress.length === 0, turn.egress.map((r) => r.note ?? 'answer').join(','))
    await page.screenshot({ path: path.join(OUT, `desktop-2-${key}.png`), fullPage: true, caret: 'initial' })
  }
  await h.ask(Q.p3v)
  const v = await h.latestTurn()
  const k2 = await h.kinds()
  report.variant = { status: await h.status(), kinds: k2, has89: /8\s*\/\s*9|\\frac\{8\}\{9\}|\\dfrac\{8\}\{9\}/.test(v.answer ?? ''), math: await page.locator('#answer-area [data-math] math').count() }
  check('2 variant f′(3) labelled "Your notes\' method, your numbers"', k2.includes('method') && (await page.getByText("Your notes' method, your numbers").count()) > 0, JSON.stringify(report.variant))
  check('2 variant gives 8/9', report.variant.has89, (v.answer ?? '').slice(-300))
  check('6 live maths rendered as MathML', report.variant.math > 0, `${report.variant.math} math elements`)
  await page.screenshot({ path: path.join(OUT, 'desktop-2-variant.png'), fullPage: true, caret: 'initial' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: path.join(OUT, 'narrow-2-variant.png'), fullPage: true, caret: 'initial' })
  await page.setViewportSize({ width: 1280, height: 1000 })

  // 6. Exact strings from the acceptance list, through a mocked Worker answer (JSON fallback).
  const mockAnswerDesktop = 'The derivative at 2 is $f^\\prime(2) = \\frac{3}{4}$ (Doc 1, page 104).\n\nAlso \\frac{1}{x} tends to 0.\n\n$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$'
  await page.route(`${API}/answer`, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } })
      : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': APP }, body: JSON.stringify({ answer: mockAnswerDesktop, groundingWarning: false, docLabels: [], provider: 'gemini', model: 'gemini-3.5-flash-lite' }) }),
  )
  await h.ask('What is the derivative of x squared plus one over x at two?')
  const maths = await page.evaluate(() => {
    const els = [...document.querySelectorAll('#answer-area [data-math]')]
    return { count: els.length, mathml: els.filter((e) => e.querySelector('math')).length, msup: !!document.querySelector('#answer-area math msup'), mfrac: document.querySelectorAll('#answer-area math mfrac').length, leakedTex: els.some((e) => /\\(prime|frac)/.test(e.textContent)) }
  })
  report.mathRender = maths
  check('6 $f^\\prime(2)$ and \\frac{1}{x} render as MathML', maths.count === 3 && maths.mathml === 3 && maths.msup && maths.mfrac >= 3 && !maths.leakedTex, JSON.stringify(maths))
  await page.screenshot({ path: path.join(OUT, 'desktop-6-math.png'), fullPage: true, caret: 'initial' })
  await page.unroute(`${API}/answer`)

  check('6 0 inline style attributes in the DOM (every step)', h.styles.every((n) => n === 0), h.styles.join(','))
  const csp = consoleLines.filter((l) => /Content Security Policy|Refused to/i.test(l))
  check('6 0 CSP console errors', csp.length === 0, csp.join(' | ').slice(0, 300))
  await context.close()

  await mobileOnly()
}

const mockAnswer = 'The derivative at 2 is $f^\\prime(2) = \\frac{3}{4}$ (Doc 1, page 104).\n\nAlso \\frac{1}{x} tends to 0.\n\n$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$'

async function mobileOnly() {
  // Mobile emulation: ids.pdf, the instant answer and the mocked maths answer.
  const mobile = await pw.chromium.launchPersistentContext(`${PROFILE}-mobile`, { ...pw.devices['Pixel 7'] })
  await setup(mobile)
  const mpage = mobile.pages()[0] ?? (await mobile.newPage())
  const mconsole = []
  const m = helpers(mpage, mconsole)
  await mpage.goto(APP)
  await mpage.evaluate(async () => {
    for (const name of ['pocketrag', 'pocketrag-history'])
      await new Promise((resolve) => {
        const r = indexedDB.deleteDatabase(name)
        r.onsuccess = r.onerror = r.onblocked = () => resolve()
      })
  })
  await mpage.reload()
  await m.upload('ids.pdf')
  await m.ask(Q.cube)
  check('mobile instant answer', (await m.status()) === 'notes')
  await mpage.screenshot({ path: path.join(OUT, 'mobile-1-instant.png'), fullPage: true, caret: 'initial' })
  await mpage.route(`${API}/answer`, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } })
      : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': APP }, body: JSON.stringify({ answer: mockAnswer, groundingWarning: false, docLabels: [], provider: 'gemini', model: 'gemini-3.5-flash-lite' }) }),
  )
  await m.ask('What is the derivative of x squared plus one over x at two?')
  const overflow = await mpage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check('mobile maths as MathML, no horizontal page scroll', (await mpage.locator('#answer-area [data-math] math').count()) === 3 && overflow <= 0, `overflow ${overflow}px`)
  await mpage.screenshot({ path: path.join(OUT, 'mobile-6-math.png'), fullPage: true, caret: 'initial' })
  check('mobile 0 inline styles, 0 CSP errors', m.styles.every((n) => n === 0) && !mconsole.some((l) => /Content Security Policy|Refused to/i.test(l)), m.styles.join(','))
  await mobile.close()
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, report, consoleErrors: mconsole.filter((l) => l.startsWith('error')) }, null, 2))
  console.log(`screenshots and results: ${OUT}`)
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

// ---- MODE=csp ------------------------------------------------------------------------------
const STREAMED = [
  'To find $f\'(3)$ we use $$f\'(a) = \\lim_{x \\to a} \\frac{f(x) - f(a)}{x - a}$$ (Doc 1, page 18).\n\n',
  '<ai>Substituting gives $\\frac{3x^2 - 10x + 3}{3x(x - 3)}$ and then \\frac{1}{x}',
  ' tends to $\\frac{1}{3}$.</ai>\n\n| a | b |\n|---|---|\n| $x^2$ | $\\sqrt{2}$ |\n\n$$\\int_0^1 x\\,dx = \\frac{1}{2}$$',
]
function sse(chunks) {
  const ev = (e, d) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`
  return ev('meta', { provider: 'gemini', model: 'gemini-3.5-flash-lite' }) + chunks.map((t) => ev('delta', { t })).join('') + ev('done', { groundingWarning: false, docLabels: [] })
}
async function mockStream(page) {
  await page.route(`${API}/answer`, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } })
      : route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Access-Control-Allow-Origin': APP }, body: sse(STREAMED) }),
  )
}

async function cspOnly() {
  for (const [name, opts] of [['desktop', { viewport: { width: 1280, height: 1000 } }], ['mobile', { ...pw.devices['Pixel 7'] }]]) {
    const context = await pw.chromium.launchPersistentContext(`${PROFILE}-csp-${name}`, opts)
    await setup(context)
    const page = context.pages()[0] ?? (await context.newPage())
    const lines = []
    const h = helpers(page, lines)
    await mockStream(page)
    await page.goto(APP)
    const headers = (await page.request.get(APP)).headers()
    check(`${name}: served with the production CSP`, /style-src 'self'/.test(headers['content-security-policy'] || ''), (headers['content-security-policy'] || '').slice(0, 80))
    await page.evaluate(async () => {
      for (const n of ['pocketrag', 'pocketrag-history'])
        await new Promise((resolve) => {
          const r = indexedDB.deleteDatabase(n)
          r.onsuccess = r.onerror = r.onblocked = () => resolve()
        })
    })
    await page.reload()
    await h.upload('ids.pdf')
    await h.ask(Q.cube)
    await page.getByRole('button', { name: 'Explain this' }).click()
    await page.waitForFunction(() => !document.querySelector('[data-instant-turn]') && document.querySelector('#answer-area [data-answer-text]') && !document.querySelector('[data-streamed-answer]'), null, { timeout: 120_000 })
    h.styles.push(await h.styleCount())
    await h.ask('What is the derivative of x plus one over x at three?')
    const maths = await page.locator('#answer-area [data-math] math').count()
    await page.screenshot({ path: path.join(OUT, `csp-${name}.png`), fullPage: true, caret: 'initial' })
    const csp = lines.filter((l) => /Content Security Policy|Refused to/i.test(l))
    check(`${name}: streamed maths rendered (MathML)`, maths >= 6, `${maths} math elements`)
    check(`${name}: 0 inline style attributes`, h.styles.every((n) => n === 0), h.styles.join(','))
    check(`${name}: 0 CSP console errors`, csp.length === 0, csp.join(' | ').slice(0, 300))
    await context.close()
  }
  console.log(`screenshots: ${OUT}`)
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}
