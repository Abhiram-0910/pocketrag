// Step L (v1.7) indexing time and peak memory: a 50-page text PDF made by Chromium (about 250
// windows) is dropped into the app; Chromium's memory-infra trace takes a dump every second and
// the peak private footprint of the tab's renderer (and of the whole browser) is reported, with
// the time from drop to "ready". Same method as the v1.5.1 measurement (AGENTS.md D4/B).
//
//   NODE_PATH=$(npm root -g) APP_URL=http://localhost:8788 node e2e/step-l-memory.cjs
//
// Run it against two builds back to back on one machine to compare them.
const pw = require('playwright')
const fs = require('fs')
const os = require('os')
const path = require('path')

const APP = (process.env.APP_URL || 'http://localhost:8788').replace(/\/$/, '')
const PROFILE = process.env.PROFILE || path.join(os.tmpdir(), 'pocketrag-step-l-profile')

const TOPICS = ['photosynthesis', 'the water cycle', 'plate tectonics', 'the French Revolution', 'cell division', 'supply and demand', 'electric circuits', 'the immune system']
function pageHtml() {
  const pages = []
  for (let p = 1; p <= 50; p++) {
    const t = TOPICS[p % TOPICS.length]
    const paras = Array.from(
      { length: 6 },
      (_, i) =>
        `<p>Section ${p}.${i + 1} on ${t}. ${'Students should understand how the main ideas connect, which evidence supports them, and where the common mistakes appear in exam answers. '.repeat(3)}</p>`,
    ).join('')
    pages.push(`<section style="page-break-after:always"><h2>Chapter ${p}: ${t}</h2>${paras}</section>`)
  }
  return `<html><body style="font:12pt serif">${pages.join('')}</body></html>`
}

async function main() {
  const maker = await pw.chromium.launch()
  const mp = await maker.newPage()
  await mp.setContent(pageHtml())
  const pdfPath = path.join(os.tmpdir(), 'pocketrag-50-pages.pdf')
  fs.writeFileSync(pdfPath, await mp.pdf({ format: 'A4' }))
  await maker.close()

  const context = await pw.chromium.launchPersistentContext(PROFILE, { viewport: { width: 1280, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('pocketrag:has-visited-app', 'true')
    localStorage.setItem('pocketrag:device-only', 'true')
  })
  const page = context.pages()[0] ?? (await context.newPage())
  await page.goto(APP)
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const r = indexedDB.deleteDatabase('pocketrag')
        r.onsuccess = r.onerror = r.onblocked = () => resolve()
      }),
  )
  await page.reload()
  // Warm the model cache with a one-page PDF first, so the timing is indexing, not download.
  const warm = path.join(os.tmpdir(), 'pocketrag-warm.pdf')
  {
    const b = await pw.chromium.launch()
    const p = await b.newPage()
    await p.setContent('<p>Warm up the embedding model with a short page of text.</p>')
    fs.writeFileSync(warm, await p.pdf())
    await b.close()
  }
  await page.setInputFiles('dialog[data-add-documents] input[type="file"][accept="application/pdf"]', warm)
  await page.waitForFunction(() => [...document.querySelectorAll('li[data-document]')].some((li) => li.textContent.includes('pocketrag-warm') && li.querySelector('[aria-label^="Options for"]')), null, { timeout: 900_000 })

  const browser = context.browser() ?? context
  const cdp = await context.newCDPSession(page)
  const events = []
  cdp.on('Tracing.dataCollected', (e) => events.push(...e.value))
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
  await cdp.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      includedCategories: ['disabled-by-default-memory-infra', '__metadata'],
      excludedCategories: ['*'],
      memoryDumpConfig: { triggers: [] },
    },
  })
  // Linux: the renderers' private anonymous memory (RssAnon) from /proc every 250 ms — dense,
  // where memory-infra dumps come every few seconds headless. Max over renderer processes.
  let anonPeak = 0
  const sampler = setInterval(() => {
    if (process.platform !== 'linux') return
    for (const pid of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
      try {
        if (!fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer')) continue
        const kb = Number(/RssAnon:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0)
        anonPeak = Math.max(anonPeak, kb * 1024)
      } catch {
        // The process ended between listing and reading.
      }
    }
  }, 250)
  // One dump a second, requested explicitly (periodic triggers fire far less often headless).
  let indexing = true
  const dumper = (async () => {
    while (indexing) {
      await cdp.send('Tracing.requestMemoryDump', { deterministic: false, levelOfDetail: 'background' }).catch(() => {})
      await new Promise((r) => setTimeout(r, 1000))
    }
  })()
  const t0 = Date.now()
  await page.setInputFiles('dialog[data-add-documents] input[type="file"][accept="application/pdf"]', pdfPath)
  await page.waitForFunction(() => [...document.querySelectorAll('li[data-document]')].some((li) => li.textContent.includes('pocketrag-50-pages') && li.querySelector('[aria-label^="Options for"]')), null, { timeout: 900_000 })
  const indexMs = Date.now() - t0
  await page.waitForTimeout(2000)
  indexing = false
  clearInterval(sampler)
  await dumper
  await cdp.send('Tracing.end')
  await done
  void browser

  const names = new Map()
  for (const e of events) if (e.ph === 'M' && e.name === 'process_name') names.set(e.pid, e.args.name)
  const peak = new Map()
  const byTime = new Map()
  for (const e of events) {
    const totals = e.ph === 'v' && e.args?.dumps?.process_totals
    if (!totals?.private_footprint_bytes) continue
    const bytes = parseInt(totals.private_footprint_bytes, 16)
    peak.set(e.pid, Math.max(peak.get(e.pid) ?? 0, bytes))
    byTime.set(e.id, (byTime.get(e.id) ?? 0) + bytes)
  }
  const mb = (b) => Math.round(b / 1048576)
  const renderers = [...peak].filter(([pid]) => /renderer/i.test(names.get(pid) ?? ''))
  const tab = Math.max(0, ...renderers.map(([, b]) => b))
  const chunks = await page.evaluate(() => [...document.querySelectorAll('li[data-document]')].find((li) => li.textContent.includes('pocketrag-50-pages'))?.textContent)
  const out = {
    app: APP,
    indexMs,
    row: chunks,
    tabPeakMB: mb(tab),
    rendererRssAnonPeakMB: mb(anonPeak),
    browserWidePeakMB: mb(Math.max(0, ...byTime.values())),
    processes: [...peak].map(([pid, b]) => `${names.get(pid) ?? pid}: ${mb(b)} MB`),
    dumps: byTime.size,
  }
  console.log(JSON.stringify(out, null, 2))
  await context.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
