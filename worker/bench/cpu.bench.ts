// CPU of one streamed shared answer through the whole Worker (`worker.fetch`: body parse,
// validation, KV, prompt, provider call, pump, citation check), on a mocked Gemini stream in
// its real wire shape, delivered at a real pace. Not part of `npm run test`:
//   npx vitest run --config bench/vitest.config.ts
// BENCH_EVENTS=60,200,400 BENCH_WALL_MS=12800 BENCH_RUNS=5 BENCH_PROVIDER=gemini|openai
// Node's V8 is workerd's V8, but workerd's own stream internals aren't here, and the reader
// below is JS (in production the runtime drains the response natively), so these are the
// Worker's own costs, not the analytics number.
import { writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { afterAll, it, vi } from 'vitest'
import worker from '../src/index'
import { checkGrounding } from '../src/grounding'
import { ADAPTERS, createSseParser, encodeEvent } from '../src/stream'

const EVENTS = (process.env.BENCH_EVENTS ?? '60,200,400').split(',').map(Number)
const WALL_MS = Number(process.env.BENCH_WALL_MS ?? 12_800)
const RUNS = Number(process.env.BENCH_RUNS ?? 21)
const PROVIDER = (process.env.BENCH_PROVIDER ?? 'gemini') as 'gemini' | 'openai'

// A long method-mode answer, ~10,000 characters, with citations.
const STEP = 'Step 3: Work out the growth factor: (1.06)^4 = 1.06 × 1.06 × 1.06 × 1.06 = 1.26247696 (Doc 1, page 1). '
const ANSWER = STEP.repeat(Math.ceil(10_000 / STEP.length)).slice(0, 10_000)

function geminiEvent(text: string, last: boolean, i: number): string {
  return `data: ${JSON.stringify({
    candidates: [{ content: { parts: [{ text }], role: 'model' }, ...(last ? { finishReason: 'STOP' } : {}), index: 0 }],
    usageMetadata: { promptTokenCount: 1843, candidatesTokenCount: 12 * (i + 1), totalTokenCount: 1843 + 12 * (i + 1) },
    modelVersion: 'gemini-3.5-flash-lite',
    responseId: 'Zq3bZ9-xKqOq1MkP2b7f0Ac',
  })}\r\n\r\n`
}
function openaiEvent(text: string, i: number): string {
  return `data: ${JSON.stringify({ id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1, model: 'gpt-5-mini', choices: [{ index: 0, delta: { content: text }, finish_reason: null }], i })}\n\n`
}

function events(n: number): string[] {
  const size = Math.ceil(ANSWER.length / n)
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const text = ANSWER.slice(i * size, (i + 1) * size)
    out.push(PROVIDER === 'gemini' ? geminiEvent(text, i === n - 1, i) : openaiEvent(text, i))
  }
  if (PROVIDER === 'openai') out.push('data: [DONE]\n\n')
  return out
}

// One upstream read per provider event. Pacing is a virtual clock (Date.now advances by
// WALL_MS / events per read), not real sleeps: under WSL2 every real wakeup is billed to the
// thread as VM exits (60 bare timers measured 7-16 ms), which workerd doesn't charge.
let clock = 0
vi.spyOn(Date, 'now').mockImplementation(() => clock)
function upstream(evts: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  const gap = WALL_MS / evts.length
  let i = 0
  return new ReadableStream({
    pull(controller) {
      if (i >= evts.length) return controller.close()
      if (i > 0) clock += gap
      controller.enqueue(enc.encode(evts[i++]))
    },
  })
}

const KV = () => {
  const store = new Map<string, string>()
  return { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v) }
}
const passage = 'Worked Example 1 — Compound interest. Question: Find the amount and the compound interest when ₹12,000 is invested at 8% per annum, compounded annually, for 3 years. Solution: Step 1: Write the formula A = P(1 + (r)/(100))^n. '.repeat(8).slice(0, 2000)
const body = {
  question: 'Find the amount and the compound interest when ₹25,000 is invested at 6% per annum, compounded annually, for 4 years.',
  chunks: [0, 1, 2].map((i) => ({ text: passage, page: 1, score: 0.9 - i / 10, documentId: 'doc-1' })),
  followMethod: true,
  stream: true,
  ...(PROVIDER === 'openai' ? { keySource: 'own', apiKey: 'sk-bench-0000000000', provider: 'openai', model: 'gpt-5-mini' } : {}),
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const rows: Record<string, unknown>[] = []

async function oneRequest(n: number) {
  const evts = events(n)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(upstream(evts), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })))
  const waits: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as unknown as ExecutionContext
  const env = { RATE_LIMIT_KV: KV(), GEMINI_API_KEY: 'k', PAGES_ORIGIN: 'https://pocketrag.pages.dev' } as unknown as Env
  const req = new Request('http://worker.local/answer', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://pocketrag.pages.dev' }, body: JSON.stringify(body) })
  // Nothing in a request waits on real I/O (mocked fetch, in-memory KV, virtual clock), so
  // its wall time is its CPU time, at µs resolution (this kernel's thread clock ticks in 4 ms).
  const c0 = performance.now()
  const res = await worker.fetch(req as unknown as Parameters<typeof worker.fetch>[0], env, ctx)
  const head = performance.now() - c0
  const reader = res.body!.getReader()
  let bytes = 0
  let writes = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    bytes += value.byteLength
    writes++
  }
  await Promise.all(waits)
  return { head, total: performance.now() - c0, writes, bytes }
}

// Stage costs in isolation, same data, synchronous loops (no stream machinery).
function stages(n: number) {
  const evts = events(n)
  const reps = 50
  const t = (fn: () => void) => {
    const s = performance.now()
    for (let r = 0; r < reps; r++) fn()
    return (performance.now() - s) / reps
  }
  const adapter = ADAPTERS[PROVIDER]
  const parseAdapt = t(() => {
    const p = createSseParser((e) => void adapter(e))
    for (const e of evts) p.push(e)
  })
  const encode = t(() => {
    for (let i = 0; i < n; i++) encodeEvent('delta', { t: ANSWER.slice(0, 10_000 / n) })
  })
  const grounding = t(() => void checkGrounding(ANSWER, [{ label: 1, page: 1 }]))
  return { parseAdaptMs: +parseAdapt.toFixed(3), encodeMs: +encode.toFixed(3), groundingMs: +grounding.toFixed(3) }
}

it('streamed answer CPU', { timeout: 3_600_000 }, async () => {
  for (const n of EVENTS) {
    const runs = []
    for (let r = 0; r < RUNS; r++) runs.push(await oneRequest(n))
    rows.push({
      provider: PROVIDER,
      events: n,
      wallMs: WALL_MS,
      firstRunMs: +runs[0].total.toFixed(2),
      medianMs: +median(runs.slice(1).map((x) => x.total)).toFixed(2),
      maxMs: +Math.max(...runs.slice(1).map((x) => x.total)).toFixed(2),
      headMedianMs: +median(runs.slice(1).map((x) => x.head)).toFixed(2),
      deltaWrites: runs[1].writes,
      ...stages(n),
    })
  }
})

afterAll(() => {
  const out = JSON.stringify(rows, null, 1)
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, out)
  console.log(out)
})
