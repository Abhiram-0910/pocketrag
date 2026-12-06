// v1.6 (Phase 10) key-safety canaries. Every secret the Worker handles — a user's BYOK key,
// GEMINI_API_KEY, DISCORD_WEBHOOK_URL — is set to a canary, and a hostile provider echoes
// whatever key it was sent into its error bodies, status text, thrown messages, response
// headers, response URL and stream events. Every route and refusal path then runs with
// console.*, every outbound fetch (the Discord payload included), KV get/put and the
// response all recorded. Each canary may appear in exactly one place: the provider
// request's auth header (the webhook: the Discord POST's URL). Nowhere else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from './index'
import { BREAKER_KEY } from './breaker'
import { resetDiscordMemory } from './discord'
import { resetFallbackLimiter } from './rateLimit'
import { ANSWER, SSE } from './fixtures/sseStreams'

type IncomingRequest = Parameters<typeof worker.fetch>[0]
type Provider = 'gemini' | 'openai' | 'anthropic' | 'grok' | 'openrouter'
const PROVIDERS: Provider[] = ['gemini', 'openai', 'anthropic', 'grok', 'openrouter']
const STREAMING: Provider[] = ['gemini', 'openai', 'anthropic']
const MODEL: Record<Provider, string> = {
  gemini: 'gemini-3.5-pro',
  openai: 'gpt-5-mini',
  anthropic: 'claude-haiku-5-5',
  grok: 'grok-4',
  openrouter: 'openai/gpt-5-mini',
}
const HOST: Record<Provider, string> = {
  gemini: 'generativelanguage.googleapis.com',
  openai: 'api.openai.com',
  anthropic: 'api.anthropic.com',
  grok: 'api.x.ai',
  openrouter: 'openrouter.ai',
}
// How each provider expects its key (checked by the transport test below).
const AUTH: Record<Provider, { header: string; value: (key: string) => string }> = {
  gemini: { header: 'x-goog-api-key', value: (k) => k },
  openai: { header: 'authorization', value: (k) => `Bearer ${k}` },
  anthropic: { header: 'x-api-key', value: (k) => k },
  grok: { header: 'authorization', value: (k) => `Bearer ${k}` },
  openrouter: { header: 'authorization', value: (k) => `Bearer ${k}` },
}
const AUTH_HEADERS = new Set(['authorization', 'x-api-key', 'x-goog-api-key'])

// Two BYOK canaries per provider: one in the provider's real key shape (the pattern backstop
// would catch it) and one that matches no pattern, so only exact-secret redaction can.
const SHAPED: Record<Provider, string> = {
  gemini: 'AIzaCANARYbyokGemini00000001',
  openai: 'sk-proj-CANARYbyokOpenAI0001',
  anthropic: 'sk-ant-api03-CANARYbyokAnthro01',
  grok: 'xai-CANARYbyokGrok000000001',
  openrouter: 'sk-or-v1-CANARYbyokOpenRouter1',
}
const PLAIN_KEY = 'Zq9CANARYplain#byok~7'
const KEY_VARIANTS = [['shaped', (p: Provider) => SHAPED[p]] as const, ['plain', () => PLAIN_KEY] as const]
const SHARED_KEY = 'Gq7CANARYshared!gemini'
const WEBHOOK = 'https://discord.com/api/webhooks/990011/CANARYwebhookTOKEN'

// Every client-visible error string the Worker may send on these paths, copied (not
// imported) so a change to the wording or a leak of provider text fails here.
const FIXED_COPY = new Set([
  "The provider rejected your API key. Check that it's correct, active, and has access to this model.",
  'Your provider account hit its rate limit, quota, or credit balance. Wait a moment or check your plan.',
  'The free shared tier is at capacity right now. Try again later, or use your own API key.',
  'The provider rejected this request. The selected model may not be available to your key; try another.',
  "The provider couldn't respond right now. Please try again in a moment.",
  "The free tier couldn't respond right now. Try again in a moment, or use your own API key.",
  "This provider isn't fully supported yet. Please try Gemini or OpenAI for now — we're working on it.",
  "This provider's model list isn't available yet. Please try Gemini or OpenAI for now — we're working on it.",
  "OCR isn't available right now. Please try again in a moment.",
  'OCR runs on the free shared tier, which is at capacity right now.',
  "You've hit today's request limit. Please try again tomorrow.",
  "PocketRAG's server had a problem. Try again.",
  "The free shared tier isn't available in your region because of Google's terms. Use your own API key instead.",
  "OCR runs on the free shared tier, which isn't available in your region because of Google's terms.",
  'apiKey must be 8-200 printable ASCII characters with no spaces.',
  'provider must be one of: gemini, openai, anthropic, grok, openrouter.',
  'keySource must be "shared" or "own".',
  'mimeType must be one of: image/jpeg, image/png, image/webp, image/heic, image/heif, application/pdf.',
  'Not found.',
  'model must be 1-128 characters of letters, digits, and . _ - (plus : / ~ for non-Gemini providers), with no "..".',
])

type Mode = 'reject401' | 'html500' | 'throws' | 'badJson200' | 'rate429' | 'ok' | 'streamError' | 'streamThrow'

interface FetchCall {
  url: string
  method: string
  headers: [string, string][]
  body: string
}

// ---- recording -------------------------------------------------------------------------
let fetchCalls: FetchCall[]
let consoleLines: string[]
let kvOps: string[]
let waitUntil: Promise<unknown>[]
let discordMode: 'ok' | 'throws'

beforeEach(() => {
  fetchCalls = []
  consoleLines = []
  kvOps = []
  waitUntil = []
  discordMode = 'ok'
  resetDiscordMemory()
  resetFallbackLimiter()
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.message} ${a.stack}` : JSON.stringify(a))).join(' '))
    })
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function recordingKV(seed: Record<string, string> = {}, throwWith?: string) {
  const store = { ...seed }
  return {
    get: async (key: string) => {
      kvOps.push(`get ${key}`)
      if (throwWith) throw new Error(`KV get failed ${throwWith}`)
      return store[key] ?? null
    },
    put: async (key: string, value: string, opts?: unknown) => {
      kvOps.push(`put ${key} ${value} ${JSON.stringify(opts)}`)
      if (throwWith) throw new Error(`KV put failed ${throwWith}`)
      store[key] = value
    },
  }
}

function env(kv = recordingKV()): Env {
  return { RATE_LIMIT_KV: kv, GEMINI_API_KEY: SHARED_KEY, DISCORD_WEBHOOK_URL: WEBHOOK, PAGES_ORIGIN: 'https://pocketrag.pages.dev' } as unknown as Env
}

function ctx(throwWith?: string): ExecutionContext {
  return {
    waitUntil: (p: Promise<unknown>) => {
      if (throwWith) throw new Error(`waitUntil failed ${throwWith}`)
      waitUntil.push(p)
    },
  } as unknown as ExecutionContext
}

function req(path: string, body: unknown, country?: string): IncomingRequest {
  const r = new Request(`http://worker.local${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://pocketrag.pages.dev' },
    body: JSON.stringify(body),
  })
  Object.defineProperty(r, 'cf', { value: country ? { country } : undefined })
  return r as unknown as IncomingRequest
}

// ---- the hostile provider --------------------------------------------------------------
function successBody(url: URL, streaming: boolean): string {
  const host = url.hostname
  const listing = url.pathname.endsWith('/models') || url.pathname.endsWith('/language-models')
  if (host === HOST.gemini) {
    if (streaming) return SSE.gemini.complete
    if (listing) return JSON.stringify({ models: [{ name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent'] }] })
    return JSON.stringify({ candidates: [{ content: { parts: [{ text: ANSWER }] } }] })
  }
  if (host === HOST.anthropic) {
    if (streaming) return SSE.anthropic.complete
    if (listing) return JSON.stringify({ data: [{ id: 'claude-haiku-5-5' }] })
    return JSON.stringify({ content: [{ type: 'text', text: ANSWER }] })
  }
  if (host === HOST.openai && streaming) return SSE.openai.complete
  if (url.pathname.endsWith('/key')) return JSON.stringify({ data: { label: 'k' } })
  if (url.pathname.endsWith('/language-models')) return JSON.stringify({ models: [{ id: 'grok-4' }] })
  if (listing) return JSON.stringify({ data: [{ id: 'gpt-5-mini' }] })
  return JSON.stringify({ choices: [{ message: { content: ANSWER } }] })
}

function hostileResponse(mode: Mode, url: URL, key: string, streaming: boolean): Response {
  // Echoed everywhere a provider could put it: headers, status text, the response URL.
  const echo = (body: BodyInit, status: number, statusText = `Echo ${key}`, type = 'application/json') => {
    const res = new Response(body, {
      status,
      statusText,
      headers: { 'Content-Type': type, 'x-echo-key': key, 'www-authenticate': `Bearer ${key}`, 'retry-after': '7' },
    })
    Object.defineProperty(res, 'url', { value: `${url.href}${url.search ? '&' : '?'}key=${encodeURIComponent(key)}` })
    return res
  }
  const errorJson = () =>
    JSON.stringify({ error: { code: key, status: key, type: key, message: `API key not valid: ${key} (${url.href})`, details: [{ reason: key }] } })
  switch (mode) {
    case 'reject401':
      return echo(errorJson(), 401)
    case 'rate429':
      return echo(errorJson(), 429)
    case 'html500':
      return echo(`<html><body>Internal error for ${key}</body></html>`, 500, `Echo ${key}`, 'text/html')
    case 'badJson200':
      return echo(`${key} is not what you think`, 200)
    case 'streamError':
      return echo(SSE.gemini.complete.slice(0, 0) + `data: ${JSON.stringify({ error: { message: key } })}\n\nevent: error\ndata: ${JSON.stringify({ error: { message: key } })}\n\n`, 200, 'OK', 'text/event-stream')
    case 'streamThrow': {
      const first = new TextEncoder().encode(successBody(url, true).split('\n\n')[0] + '\n\n')
      let sent = false
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (sent) return c.error(new Error(`upstream died holding ${key}`))
          sent = true
          c.enqueue(first)
        },
      })
      return echo(body, 200, 'OK', 'text/event-stream')
    }
    default:
      return echo(successBody(url, streaming), 200, 'OK', streaming ? 'text/event-stream' : 'application/json')
  }
}

function stubHostileFetch(mode: Mode) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input))
      const headers = [...new Headers(init.headers).entries()]
      const body = typeof init.body === 'string' ? init.body : ''
      fetchCalls.push({ url: url.href, method: init.method ?? 'GET', headers, body })
      if (String(input) === WEBHOOK) {
        if (discordMode === 'throws') throw new Error(`could not POST ${WEBHOOK} for ${PLAIN_KEY}`)
        return new Response(null, { status: 204 })
      }
      // Whatever key the provider was sent is what it echoes.
      const key = headers.find(([name]) => AUTH_HEADERS.has(name))?.[1].replace(/^Bearer /, '') ?? 'no-key'
      if (mode === 'throws') throw new TypeError(`fetch failed: ${key} at ${url.href}`)
      return hostileResponse(mode, url, key, body.includes('"stream":true') || url.pathname.includes(':streamGenerateContent'))
    }),
  )
}

// ---- running a request and scanning everything it produced -----------------------------
interface Outcome {
  status: number
  text: string
  headers: string
  errors: string[]
}

async function run(request: IncomingRequest, e: Env, c: ExecutionContext = ctx()): Promise<Outcome> {
  const res = await worker.fetch(request, e, c)
  const text = await res.text()
  await Promise.all(waitUntil)
  const errors: string[] = []
  if (res.headers.get('Content-Type')?.includes('event-stream')) {
    for (const block of text.split('\n\n')) {
      if (block.startsWith('event: error')) errors.push(JSON.parse(block.split('data: ')[1]).error)
    }
  } else if (text) {
    const body = JSON.parse(text) as { error?: string }
    if (body.error !== undefined) errors.push(body.error)
  }
  return { status: res.status, text, headers: JSON.stringify([...res.headers.entries()]), errors }
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

/**
 * Fails unless `secret` appears only where `allowed` says. Every other surface — console,
 * fetch URLs, non-auth headers and bodies, KV, the response — must not contain it, raw or
 * URL-encoded.
 */
function expectOnlyIn(secret: string, out: Outcome, allowed: (call: FetchCall, header?: string) => boolean, bodyOkTo?: string) {
  const forms = [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]
  const leaks: string[] = []
  const scan = (where: string, text: string) => {
    for (const f of forms) if (occurrences(text, f) > 0) leaks.push(`${where}: ${text.slice(0, 300)}`)
  }
  for (const line of consoleLines) scan('console', line)
  for (const op of kvOps) scan('kv', op)
  scan('response body', out.text)
  scan('response headers', out.headers)
  for (const e of out.errors) scan('client error', e)
  for (const call of fetchCalls) {
    if (!allowed(call)) scan(`fetch url ${call.method}`, call.url)
    if (new URL(call.url).hostname !== bodyOkTo) scan(`fetch body to ${new URL(call.url).hostname}`, call.body)
    for (const [name, value] of call.headers) if (!allowed(call, name)) scan(`fetch header ${name} to ${new URL(call.url).hostname}`, value)
  }
  expect(leaks.join('\n')).toBe('')
}

const inProviderAuth = (provider: Provider) => (call: FetchCall, header?: string) =>
  header !== undefined && AUTH_HEADERS.has(header) && new URL(call.url).hostname === HOST[provider]
const inWebhookUrl = (call: FetchCall, header?: string) => header === undefined && call.url === WEBHOOK
const nowhere = () => false

function expectFixedCopy(out: Outcome) {
  for (const e of out.errors) expect(FIXED_COPY, `client error not fixed copy: ${e}`).toContain(e)
}

function expectAllCanaries(out: Outcome, byok: { provider: Provider; key: string } | null, sharedUsed: boolean) {
  if (byok) expectOnlyIn(byok.key, out, inProviderAuth(byok.provider))
  expectOnlyIn(SHARED_KEY, out, sharedUsed ? inProviderAuth('gemini') : nowhere)
  expectOnlyIn(WEBHOOK, out, inWebhookUrl)
  expectFixedCopy(out)
}

const providerCalls = (provider: Provider) => fetchCalls.filter((c) => new URL(c.url).hostname === HOST[provider])

const chunks = [{ text: 'The mitochondrion is the powerhouse of the cell.', page: 1, score: 0.9, documentId: 'doc-1' }]
const byokAnswer = (provider: Provider, apiKey: string, stream = false) => ({
  question: 'What powers the cell?',
  chunks,
  keySource: 'own',
  apiKey,
  provider,
  model: MODEL[provider],
  stream,
})
const sharedAnswer = (stream = false) => ({ question: 'What powers the cell?', chunks, keySource: 'shared', stream })

// ---- the paths -------------------------------------------------------------------------
describe.each(KEY_VARIANTS)('BYOK canary (%s key)', (_variant, keyFor) => {
  const ERROR_MODES: Mode[] = ['reject401', 'html500', 'throws', 'badJson200', 'rate429', 'ok']

  describe.each(PROVIDERS)('%s', (provider) => {
    const key = keyFor(provider)

    it.each(ERROR_MODES)('/answer non-stream, provider %s', async (mode) => {
      stubHostileFetch(mode)
      const out = await run(req('/answer', byokAnswer(provider, key)), env())
      expect(providerCalls(provider)).toHaveLength(1)
      expect(out.status).toBe(mode === 'ok' ? 200 : 502)
      expectAllCanaries(out, { provider, key }, false)
    })

    it.each(ERROR_MODES)('/models, provider %s', async (mode) => {
      stubHostileFetch(mode)
      const out = await run(req('/models', { provider, apiKey: key }), env())
      expect(providerCalls(provider).length).toBeGreaterThan(0)
      expect(out.status).toBe(mode === 'ok' ? 200 : 502)
      expectAllCanaries(out, { provider, key }, false)
    })

    it('sends the key only in its documented auth header, never in a URL or body', async () => {
      stubHostileFetch('ok')
      await run(req('/answer', byokAnswer(provider, key)), env())
      await run(req('/models', { provider, apiKey: key }), env())
      const calls = providerCalls(provider)
      expect(calls.length).toBeGreaterThanOrEqual(2)
      for (const call of calls) {
        expect(Object.fromEntries(call.headers)[AUTH[provider].header]).toBe(AUTH[provider].value(key))
        expect(call.url).not.toContain(encodeURIComponent(key))
        expect(call.url).not.toContain(key)
        expect(call.body).not.toContain(key)
      }
    })

    // Only a key that is also a valid model id can be pasted into the model field.
    it.runIf(/^[A-Za-z0-9._-]+$/.test(key))('a model id that is the pasted key is redacted from logs and alerts', async () => {
      stubHostileFetch('html500')
      const out = await run(req('/answer', { ...byokAnswer(provider, key), model: key }), env())
      expect(out.status).toBe(502)
      expect(fetchCalls.some((c) => c.url === WEBHOOK)).toBe(true)
      // The model id goes to the provider (it is the user's choice of model: Gemini's in the
      // URL path, the others' in the body), so that call is exempt; the logs, the Discord
      // alert and the response must not carry it.
      const toProvider = (call: FetchCall, header?: string) => new URL(call.url).hostname === HOST[provider] && (header === undefined || inProviderAuth(provider)(call, header))
      expectOnlyIn(key, out, toProvider, HOST[provider])
    })
  })

  describe.each(STREAMING)('%s streaming', (provider) => {
    const key = keyFor(provider)
    it.each(['reject401', 'throws', 'rate429', 'streamError', 'streamThrow', 'ok'] as Mode[])('/answer stream, provider %s', async (mode) => {
      stubHostileFetch(mode)
      const out = await run(req('/answer', byokAnswer(provider, key, true)), env())
      expect(providerCalls(provider)).toHaveLength(1)
      expectAllCanaries(out, { provider, key }, false)
      if (mode === 'ok') expect(out.text).toContain('event: done')
      if (mode === 'streamError' || mode === 'streamThrow') expect(out.errors).toHaveLength(1)
    })
  })

  it('validation 400s never echo the key', async () => {
    stubHostileFetch('ok')
    const key = keyFor('openai')
    const bodies = [
      { ...byokAnswer('openai', key), provider: 'nope' },
      { ...byokAnswer('gemini', key), model: 'bad model ../' },
      { ...byokAnswer('openai', `${key} with spaces`) },
      { ...byokAnswer('openai', key.repeat(20)) },
      { provider: 'nope', apiKey: key },
      { provider: 'openai', apiKey: `${key}\n` },
    ]
    for (const [i, body] of bodies.entries()) {
      const out = await run(req(i < 4 ? '/answer' : '/models', body), env())
      expect(out.status).toBe(400)
      expectAllCanaries(out, { provider: 'openai', key }, false)
    }
    expect(fetchCalls).toHaveLength(0)
  })

  it('our rate limit refuses before any provider call and records no key', async () => {
    stubHostileFetch('ok')
    const day = new Date().toISOString().slice(0, 10)
    const kv = recordingKV({ [`ratelimit:byok:unknown:${day}`]: '99999' })
    for (const out of [await run(req('/answer', byokAnswer('anthropic', keyFor('anthropic'))), env(kv)), await run(req('/models', { provider: 'anthropic', apiKey: keyFor('anthropic') }), env(kv))]) {
      expect(out.status).toBe(429)
      expectAllCanaries(out, { provider: 'anthropic', key: keyFor('anthropic') }, false)
    }
    expect(fetchCalls).toHaveLength(0)
  })

  it('a BYOK request from a restricted region is not region-checked and still keeps the key to the provider', async () => {
    stubHostileFetch('ok')
    const out = await run(req('/answer', byokAnswer('openai', keyFor('openai')), 'DE'), env())
    expect(out.status).toBe(200)
    expectAllCanaries(out, { provider: 'openai', key: keyFor('openai') }, false)
  })

  it('KV throwing an error that quotes the key: number-only log line, no key anywhere', async () => {
    stubHostileFetch('html500')
    const key = keyFor('gemini')
    const out = await run(req('/answer', byokAnswer('gemini', key)), env(recordingKV({}, key)))
    expect(out.status).toBe(502)
    expect(consoleLines.some((l) => l.includes('kv_call_failed'))).toBe(true)
    expectAllCanaries(out, { provider: 'gemini', key }, false)
  })

  it('the safety-net 500 logs a fixed line, never the error that quoted the key', async () => {
    stubHostileFetch('ok')
    const key = keyFor('openai')
    const out = await run(req('/answer', byokAnswer('openai', key, true)), env(), ctx(key))
    expect(out.status).toBe(500)
    expect(consoleLines).toEqual([JSON.stringify({ event: 'worker_unhandled_error' })])
    expectAllCanaries(out, { provider: 'openai', key }, false)
  })

  it('a Discord delivery failure that quotes the webhook and the key is swallowed, unlogged', async () => {
    stubHostileFetch('html500')
    discordMode = 'throws'
    const key = keyFor('openai')
    const out = await run(req('/answer', byokAnswer('openai', key)), env())
    expect(fetchCalls.some((c) => c.url === WEBHOOK)).toBe(true)
    expectAllCanaries(out, { provider: 'openai', key }, false)
  })
})

describe('shared-tier canary (GEMINI_API_KEY, DISCORD_WEBHOOK_URL)', () => {
  it.each(['reject401', 'html500', 'throws', 'badJson200', 'rate429', 'ok'] as Mode[])('/answer non-stream, provider %s', async (mode) => {
    stubHostileFetch(mode)
    const out = await run(req('/answer', sharedAnswer()), env())
    expect(providerCalls('gemini')).toHaveLength(1)
    expectAllCanaries(out, null, true)
    // Shared failures always alert: the Discord payload is part of what was scanned.
    if (mode !== 'ok') expect(fetchCalls.some((c) => c.url === WEBHOOK)).toBe(true)
  })

  it.each(['reject401', 'throws', 'rate429', 'streamError', 'streamThrow', 'ok'] as Mode[])('/answer stream, provider %s', async (mode) => {
    stubHostileFetch(mode)
    const out = await run(req('/answer', sharedAnswer(true)), env())
    expectAllCanaries(out, null, true)
  })

  it.each(['reject401', 'html500', 'throws', 'badJson200', 'rate429', 'ok'] as Mode[])('/ocr, provider %s', async (mode) => {
    stubHostileFetch(mode)
    const out = await run(req('/ocr', { mimeType: 'image/jpeg', base64: 'aGVsbG8=' }), env())
    expect(providerCalls('gemini')).toHaveLength(1)
    expectAllCanaries(out, null, true)
  })

  it('region 403 (/answer and /ocr): no provider call, no log, no alert, no secret', async () => {
    stubHostileFetch('ok')
    for (const r of [req('/answer', sharedAnswer(), 'DE'), req('/ocr', { mimeType: 'image/jpeg', base64: 'aGVsbG8=' }, 'GB')]) {
      const out = await run(r, env())
      expect(out.status).toBe(403)
      expectAllCanaries(out, null, false)
    }
    expect(fetchCalls).toHaveLength(0)
    expect(consoleLines).toEqual([])
    expect(kvOps).toEqual([])
  })

  it('the breaker refuses before any provider call (/answer and /ocr)', async () => {
    stubHostileFetch('ok')
    const kv = recordingKV({ [BREAKER_KEY]: JSON.stringify({ until: Date.now() + 60_000, step: 0, hinted: false }) })
    for (const r of [req('/answer', sharedAnswer()), req('/ocr', { mimeType: 'image/jpeg', base64: 'aGVsbG8=' })]) {
      const out = await run(r, env(kv))
      expect(out.status).toBe(502)
      expectAllCanaries(out, null, false)
    }
    expect(fetchCalls).toHaveLength(0)
  })

  it('a validation 400 and a 404 carry no secret', async () => {
    stubHostileFetch('ok')
    for (const r of [req('/answer', { ...sharedAnswer(), keySource: 'maybe' }), req('/ocr', { mimeType: 'text/html', base64: 'x' }), req('/nope', {})]) {
      const out = await run(r, env())
      expect([400, 404]).toContain(out.status)
      expectAllCanaries(out, null, false)
    }
  })
})

// v1.8: the answer engine's prompt switches change only the prompt text; every secret stays in
// its one documented place on each of them, streamed or not, shared or BYOK.
describe('v1.8 prompt flags canary (allowGeneral, wholeUnit, verify)', () => {
  const FLAGS = [{ allowGeneral: true }, { wholeUnit: true, allowGeneral: true }, { verify: true }]
  it.each(FLAGS)('shared tier %o, non-stream and stream, ok and failing', async (flags) => {
    for (const [mode, stream] of [['ok', false], ['reject401', false], ['ok', true], ['streamError', true]] as [Mode, boolean][]) {
      stubHostileFetch(mode)
      const out = await run(req('/answer', { ...sharedAnswer(stream), ...flags }), env())
      expectAllCanaries(out, null, true)
    }
  })
  it.each(FLAGS)('BYOK %o on every provider', async (flags) => {
    for (const provider of PROVIDERS) {
      for (const mode of ['ok', 'reject401'] as Mode[]) {
        stubHostileFetch(mode)
        const key = SHAPED[provider]
        const out = await run(req('/answer', { ...byokAnswer(provider, key), ...flags }), env())
        expectAllCanaries(out, { provider, key }, false)
      }
    }
  })
})
