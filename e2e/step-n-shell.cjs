// Step N (v1.9, Phase 13a) app shell acceptance, in Chromium against the production headers
// (`wrangler pages dev dist`), every /answer mocked (no Worker call). Uses the local, gitignored
// eval/fixtures/ids.pdf. Checks:
//   2. a 3-question thread in order; turn 1's crops and figures still drawn after turn 3
//   3. composer: Enter sends, Shift+Enter adds a line, Stop mid-stream, sticky at 390 with the
//      keyboard emulated (viewport height 844 → 420)
//   4. a citation opens the source panel at its page with the highlight; bottom sheet at 390
//      (≤ 85% of the viewport); Esc closes it and focus returns to the citation
//   5. axe-core (temporary install, injected with page.evaluate so the CSP doesn't apply to
//      the test's own script): 0 serious/critical on six states; keyboard-only ask → cite →
//      settings → close
//   8. input latency typing in a 20-turn thread; long tasks while an answer streams
//   +  the thread follows each new question (also one asked while scrolled up), and leaves a
//      reader who scrolls up mid-answer where they are
//   7. 0 CSP violations, 0 page errors, 0 inline style attributes
//
//   npm run build && npx wrangler pages dev dist --port 8788 --compatibility-date=2026-07-29 &
//   npx npm@11 install --no-save axe-core   # removed again afterwards
//   NODE_PATH=$(npm root -g) AXE=$PWD/node_modules/axe-core/axe.min.js node e2e/step-n-shell.cjs
const pw = require('playwright')
const fs = require('fs')
const path = require('path')

const APP = (process.env.APP_URL || 'http://localhost:8788').replace(/\/$/, '')
const API = (process.env.API_URL || 'https://pocketrag-answer.abhiram-dev.workers.dev').replace(/\/$/, '')
const IDS = path.join(__dirname, '../eval/fixtures/ids.pdf')
const AXE = process.env.AXE ? fs.readFileSync(process.env.AXE, 'utf8') : null
const OUT = process.env.OUT || path.join(__dirname, '../eval/screens')
fs.mkdirSync(OUT, { recursive: true })

const results = []
const report = {}
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`)
}
const ev = (e, d) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`
const CORS = { 'Access-Control-Allow-Origin': APP, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }

// The answer cites the first passage sent, in words taken from it (so it labels as notes).
function answerBody(body, n) {
  const c = body.chunks[0]
  const words = c.text.replace(/\s+/g, ' ').split(' ').slice(0, 28).join(' ')
  const text = `Answer ${n}: ${words} (Doc 1, page ${c.page}).\n\n<ai>A short general remark ${n}.</ai>`
  return { text, docLabels: [{ label: 1, documentId: c.documentId }] }
}

async function main() {
  const browser = await pw.chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('pocketrag:has-visited-app', 'true')
    localStorage.setItem('pocketrag:device-only', 'false')
    window.__csp = []
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.sample}`))
    window.__long = []
    new PerformanceObserver((list) => list.getEntries().forEach((e) => window.__long.push({ t: e.startTime, d: e.duration }))).observe({ type: 'longtask', buffered: true })
  })
  const page = await context.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  let n = 0
  let mode = 'stream' // 'stream' | 'slow' | 'hang'
  const hung = []
  await page.route(`${API}/answer`, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    n++
    const { text, docLabels } = answerBody(JSON.parse(route.request().postData()), n)
    const pieces = text.match(/.{1,24}/gs)
    const meta = ev('meta', { provider: 'gemini', model: 'gemini-3.5-flash-lite' })
    if (mode === 'hang') {
      hung.push(route)
      return // never answered: Stop aborts it
    }
    if (mode === 'slow') await new Promise((r) => setTimeout(r, 1500))
    route.fulfill({ status: 200, headers: { ...CORS, 'Content-Type': 'text/event-stream; charset=utf-8' }, body: meta + pieces.map((t) => ev('delta', { t })).join('') + ev('done', { groundingWarning: false, docLabels }) })
  })

  const axe = async (state) => {
    if (!AXE) return check(`5 axe: ${state}`, false, 'AXE not set')
    await page.evaluate(AXE)
    const r = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }))
    const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    report[`axe_${state}`] = r.violations.map((v) => `${v.impact} ${v.id} ×${v.nodes.length}`)
    check(`5 axe: ${state} — 0 serious/critical`, bad.length === 0, bad.map((v) => `${v.id}: ${v.nodes[0]?.target}`).join(' | ') || `${r.violations.length} minor`)
  }
  const settle = () =>
    page.waitForFunction(() => document.querySelector('#answer-area [data-answer-status]') && !document.querySelector('[data-answer-progress]'), null, { timeout: 120_000 })
  const ask = async (q) => {
    const before = await page.locator('[data-turn]').count()
    await page.locator('#question-input').fill(q)
    // Enter only sends when Ask is enabled (not while the previous answer is still finishing).
    await page.waitForFunction(() => !document.querySelector('button[aria-label="Ask"]')?.disabled, null, { timeout: 60_000 })
    await page.locator('#question-input').press('Enter')
    await page.waitForFunction((b) => document.querySelectorAll('[data-turn]').length > b, before, { timeout: 120_000 })
    await settle()
  }

  await page.goto(APP)
  await axe('empty shell')
  await page.locator('dialog[data-add-documents] input[type="file"][accept="application/pdf"][multiple]').setInputFiles(IDS)
  await page.waitForFunction(() => document.querySelector('li[data-document] [aria-label^="Options for"]'), null, { timeout: 900_000 })

  // 2. Three questions; turn 1 is the instant notes answer with crops and figures.
  const qs = ['Describe about Data Cube Aggregation', 'What is data mining?', 'What is a data warehouse?']
  for (const q of qs) await ask(q)
  const order = await page.locator('[data-question]').allTextContents()
  check('2 all three questions shown, in order', JSON.stringify(order) === JSON.stringify(qs), order.join(' | '))
  const answers = await page.locator('[data-turn]').count()
  check('2 three turns rendered (no collapsed section)', answers === 3 && (await page.locator('summary', { hasText: /^Conversation/ }).count()) === 0, `${answers} turns`)
  const first = page.locator('[data-turn]').first()
  await first.scrollIntoViewIfNeeded()
  await page.waitForTimeout(800)
  const turn1 = await first.evaluate((el) =>
    [...el.querySelectorAll('canvas')].map((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let ink = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 600) ink++
      return { w: c.width, ink }
    }),
  )
  report.turn1Canvases = turn1
  check('2 turn 1 crops and figures still drawn after turn 3', turn1.length >= 4 && turn1.every((c) => c.w > 200 && c.ink > 200), JSON.stringify(turn1))
  await axe('thread')

  // 4. Citation → source panel at its page, highlighted; Esc closes; focus back on the citation.
  const cite = page.locator('#answer-area').getByRole('button', { name: /Doc 1, page/ }).first()
  const citeName = await cite.getAttribute('aria-label')
  await cite.click()
  const panel = page.locator('[data-source-panel]')
  const status = await panel.locator('[data-verify-status]').getAttribute('data-verify-status', { timeout: 90_000 })
  const label = await panel.locator('h2 + p').innerText()
  const citedPage = /page (\d+)/.exec(citeName)[1]
  check('4 citation opens the panel at its page with the highlight', status === 'highlight' && label.includes(`PDF page ${citedPage}`), `${citeName} → ${label}, ${status}`)
  await page.screenshot({ path: path.join(OUT, 'n-source-1440.png'), caret: 'initial' })
  await axe('source panel')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  const sheet = await panel.evaluate((el) => ({ h: el.getBoundingClientRect().height, bottom: el.getBoundingClientRect().bottom, vh: innerHeight, w: el.getBoundingClientRect().width }))
  check('4 bottom sheet at 390 (≤ 85% of the viewport, full width)', sheet.h <= sheet.vh * 0.85 + 1 && Math.round(sheet.bottom) === sheet.vh && sheet.w === 390, JSON.stringify(sheet))
  await page.screenshot({ path: path.join(OUT, 'n-sheet-390.png'), caret: 'initial' })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  const afterEsc = await page.evaluate(() => ({ open: !!document.querySelector('[data-source-panel]'), focus: document.activeElement?.getAttribute('aria-label') }))
  check('4 Esc closes the panel; focus returns to the citation', !afterEsc.open && afterEsc.focus === citeName, JSON.stringify(afterEsc))

  // 3. Composer at 390: sticky with the keyboard emulated (viewport shrinks to 420px tall).
  const box = async () => page.locator('#question-input').evaluate((el) => {
    const r = el.closest('form').getBoundingClientRect()
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }
  })
  const tall = await box()
  await page.setViewportSize({ width: 390, height: 420 })
  await page.locator('#question-input').focus()
  await page.waitForTimeout(300)
  const short = await box()
  check('3 composer sticky at 390, also with the keyboard up', tall.bottom <= tall.vh && tall.vh - tall.bottom < 40 && short.bottom <= short.vh && short.vh - short.bottom < 40 && short.top > 48, JSON.stringify({ tall, short }))
  await page.screenshot({ path: path.join(OUT, 'n-keyboard-390.png'), caret: 'initial' })
  await page.setViewportSize({ width: 390, height: 844 })
  await axe('mobile thread')

  // Every popover opens whole (corners on top, inside the window): tips, menus, Receipt.
  const cut = []
  const popovers = async (scope) => {
    const triggers = page.locator(`${scope} [aria-expanded][aria-controls], ${scope} details[data-receipt] > summary`)
    for (let i = 0; i < (await triggers.count()); i++) {
      const t = triggers.nth(i)
      if (!(await t.isVisible())) continue
      await t.click()
      await page.waitForTimeout(100)
      const r = await t.evaluate((el) => {
        const panel = el.closest('details')?.querySelector('summary + div') ?? document.getElementById(el.getAttribute('aria-controls'))
        if (!panel || !(panel.hasAttribute('popover') || el.closest('details[data-receipt]'))) return null
        const b = panel.getBoundingClientRect()
        const on = [[b.left + 6, b.top + 6], [b.right - 6, b.top + 6], [b.left + 6, b.bottom - 6], [b.right - 6, b.bottom - 6]]
        return { name: el.getAttribute('aria-label') ?? el.textContent.slice(0, 30), whole: on.every(([x, y]) => panel.contains(document.elementFromPoint(x, y))) }
      })
      if (r) (report.popovers ??= []).push(r.name)
      if (r && !r.whole) cut.push(`${scope} ${r.name}`)
      if (r) await page.keyboard.press('Escape')
    }
  }
  await popovers('main')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await popovers('dialog[data-settings]')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  await popovers('aside[aria-label="Chats and documents"]')
  check('1 every popover opens whole (thread and settings at 390, sidebar at 1440)', cut.length === 0 && report.popovers.length >= 10, cut.join(' | ') || `${report.popovers.length} opened`)

  // 3. Shift+Enter adds a line and sends nothing; Enter sends (used above for every question).
  await page.setViewportSize({ width: 1440, height: 900 })
  const turnsBefore = await page.locator('[data-turn]').count()
  await page.locator('#question-input').fill('')
  await page.locator('#question-input').type('first line')
  await page.keyboard.press('Shift+Enter')
  await page.locator('#question-input').type('second line')
  const value = await page.locator('#question-input').inputValue()
  const rows = await page.locator('#question-input').evaluate((el) => el.getBoundingClientRect().height)
  check('3 Shift+Enter adds a line (no send), the box grows', value === 'first line\nsecond line' && (await page.locator('[data-turn]').count()) === turnsBefore && rows > 40, `${JSON.stringify(value)} ${rows}px`)

  // 3. Stop mid-stream.
  mode = 'hang'
  await page.keyboard.press('Enter')
  const stop = page.getByRole('button', { name: 'Stop' })
  await stop.waitFor({ timeout: 60_000 })
  await stop.click()
  await page.locator('#answer-area [data-interrupted="stopped"]').waitFor({ timeout: 30_000 })
  for (const r of hung.splice(0)) await r.abort().catch(() => {})
  check('3 Stop mid-stream: the turn ends "Stopped"', true)
  mode = 'stream'

  // 5. Settings, then the dark thread.
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('dialog[data-settings][open]').waitFor()
  await page.screenshot({ path: path.join(OUT, 'n-settings-1440.png'), caret: 'initial' })
  await axe('settings')
  await page.keyboard.press('Escape')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(200)
  await page.screenshot({ path: path.join(OUT, 'n-thread-dark-1440.png'), caret: 'initial' })
  await axe('dark thread')
  await page.emulateMedia({ colorScheme: 'light' })

  // 5. Keyboard only: New chat, ask, cite, settings, close.
  const tabTo = async (test, max = 250) => {
    for (let i = 0; i < max; i++) {
      await page.keyboard.press('Tab')
      if (await page.evaluate(test)) return true
    }
    return false
  }
  // Start from the top of the tab order (a mouse click here could land on a crop or a button).
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  const reachedNew = await tabTo(() => document.activeElement?.textContent?.trim() === 'New chat')
  await page.keyboard.press('Enter')
  const inComposer = await page.evaluate(() => document.activeElement?.id === 'question-input')
  await page.keyboard.type('What is data mining?')
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Ask"]')?.disabled, null, { timeout: 60_000 })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('[data-turn]').length > 0, null, { timeout: 120_000 })
  await settle()
  const reachedCite = await tabTo(() => /Doc 1, page/.test(document.activeElement?.getAttribute('aria-label') || ''))
  report.keyboardCite = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  await page.keyboard.press('Enter')
  const panelOpen = await page.locator('[data-source-panel] [data-verify-status]').waitFor({ timeout: 20_000 }).then(() => true, () => false)
  report.keyboardPanel = (await page.locator('[data-source-panel]').innerText().catch(() => 'no panel')).replace(/\s+/g, ' ').slice(0, 300)
  await page.keyboard.press('Escape')
  const reachedSettings = await tabTo(() => document.activeElement?.getAttribute('aria-label') === 'Settings')
  await page.keyboard.press('Enter')
  const settingsOpen = await page.locator('dialog[data-settings][open]').count()
  await page.keyboard.press('Escape')
  const back = await page.evaluate(() => ({ open: !!document.querySelector('dialog[data-settings][open]'), focus: document.activeElement?.getAttribute('aria-label') }))
  report.keyboard = { reachedNew, inComposer, reachedCite, panelOpen, reachedSettings, settingsOpen, back }
  check('4 the cited page has its place among the cited pages (n/m)', /PDF page \d+ \d+\/\d+ /.test(report.keyboardPanel), report.keyboardPanel.slice(0, 60))
  check('5 keyboard only: New chat → ask → cite → settings → close', reachedNew && inComposer && reachedCite && panelOpen && reachedSettings && settingsOpen === 1 && !back.open && back.focus === 'Settings', JSON.stringify(report.keyboard))

  // 8. A 20-turn thread: typing latency (keydown → next frame) and long tasks while streaming.
  // Following: crops drawn late used to stop it, leaving the newest question out of view.
  const gap = () => page.locator('[data-turn]').last().evaluate((el) => {
    let s = el.parentElement
    while (s && getComputedStyle(s).overflowY !== 'auto') s = s.parentElement
    return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight)
  })
  const gaps = []
  while ((await page.locator('[data-turn]').count()) < 20) {
    if ((await page.locator('[data-turn]').count()) === 19) {
      await page.locator('[data-turn]').last().hover()
      await page.mouse.wheel(0, -20_000)
      await page.waitForTimeout(400)
      report.scrolledUpBy = await gap()
    }
    await ask(`Question ${await page.locator('[data-turn]').count() + 1} about data cubes and aggregation?`)
    await page.waitForTimeout(1200)
    gaps.push(await gap())
  }
  check('2 the thread follows every new question, also one asked while scrolled up', gaps.every((g) => g < 120) && report.scrolledUpBy > 1000, JSON.stringify({ gaps, scrolledUpBy: report.scrolledUpBy }))
  await page.locator('#question-input').evaluate((el) => {
    window.__lat = []
    el.addEventListener('keydown', (e) => {
      const t = e.timeStamp
      requestAnimationFrame(() => requestAnimationFrame(() => window.__lat.push(performance.now() - t)))
    })
  })
  await page.locator('#question-input').click()
  await page.keyboard.type('How does roll-up differ from drill-down in a data cube, and when would each be used?', { delay: 40 })
  await page.waitForTimeout(300)
  const lat = (await page.evaluate(() => window.__lat)).sort((a, b) => a - b)
  const pct = (p) => Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * p))])
  report.typingLatencyMs = { keys: lat.length, p50: pct(0.5), p95: pct(0.95), max: Math.round(lat.at(-1)) }
  check('8 typing in a 20-turn thread: keydown → painted frame p95 < 50 ms', report.typingLatencyMs.p95 < 50, JSON.stringify(report.typingLatencyMs))
  mode = 'slow'
  const t0 = await page.evaluate(() => performance.now())
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  await settle()
  const longs = (await page.evaluate((t) => window.__long.filter((l) => l.t >= t), t0)).map((l) => Math.round(l.d))
  report.longTasksDuringAnswer = { count: longs.length, maxMs: longs.length ? Math.max(...longs) : 0, all: longs }
  check('8 long tasks while an answer streams (reported)', true, JSON.stringify(report.longTasksDuringAnswer))

  // Scrolling up while an answer is on its way is respected.
  await page.locator('#question-input').fill('What is OLAP?')
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Ask"]')?.disabled, null, { timeout: 60_000 })
  await page.locator('#question-input').press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('[data-turn]').length > 21, null, { timeout: 120_000 })
  await page.locator('[data-turn]').last().hover()
  await page.mouse.wheel(0, -3000)
  await page.waitForTimeout(200)
  const upBefore = await gap()
  await settle()
  await page.waitForTimeout(1200)
  const upAfter = await gap()
  check('2 scrolling up mid-answer is left alone', upBefore > 1000 && upAfter > 1000, JSON.stringify({ upBefore, upAfter }))

  // 7. Hygiene.
  const csp = await page.evaluate(() => window.__csp)
  const styled = await page.evaluate(() => document.querySelectorAll('[style]').length)
  check('7 0 CSP violations, 0 page errors, 0 inline style attributes', csp.length === 0 && pageErrors.length === 0 && styled === 0, JSON.stringify({ csp, pageErrors, styled }))

  fs.writeFileSync(path.join(OUT, 'n-results.json'), JSON.stringify({ results, report }, null, 2))
  await browser.close()
  console.log(JSON.stringify(report, null, 1))
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
