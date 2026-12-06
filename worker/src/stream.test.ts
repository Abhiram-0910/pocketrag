import { describe, expect, it, vi } from 'vitest'
import { ADAPTERS, createSseParser, pump, type SseEvent, type StreamingProvider } from './stream'
import { ANSWER, SSE, chunked } from './fixtures/sseStreams'

function parseAll(text: string): SseEvent[] {
  const events: SseEvent[] = []
  const parser = createSseParser((e) => events.push(e))
  for (let i = 0; i < text.length; i += 3) parser.push(text.slice(i, i + 3))
  return events
}

// Runs pump over a provider fixture and returns our events, decoded.
async function run(provider: StreamingProvider, body: string, size = 7) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const failures: string[] = []
  const done = pump(chunked(body, size), ADAPTERS[provider], writable.getWriter(), { provider, model: 'm' }, {
    onComplete: (text) => ({ text }),
    onFailure: (reason) => {
      failures.push(reason)
      return { error: 'fixed copy', code: 'provider_unavailable' }
    },
  })
  const out = parseAll(await new Response(readable).text())
  await done
  return { events: out.map((e) => ({ event: e.event, data: JSON.parse(e.data) })), failures }
}

describe('createSseParser', () => {
  it('handles CRLF, comments, multi-line data, named events, and events cut across chunks', () => {
    const events = parseAll(': hello\r\nevent: a\r\ndata: one\r\ndata: two\r\n\r\ndata: x\n\n: keep-alive\n\n')
    expect(events).toEqual([
      { event: 'a', data: 'one\ntwo' },
      { event: 'message', data: 'x' },
    ])
  })

  it('discards a trailing event that never got its blank line', () => {
    expect(parseAll('data: complete\n\ndata: cut off')).toEqual([{ event: 'message', data: 'complete' }])
  })
})

describe.each(['gemini', 'openai', 'anthropic'] as const)('pump: %s', (provider) => {
  it('streams meta, the deltas in order, then done with the complete text', async () => {
    const { events, failures } = await run(provider, SSE[provider].complete)
    expect(events[0]).toEqual({ event: 'meta', data: { provider, model: 'm' } })
    const text = events.filter((e) => e.event === 'delta').map((e) => e.data.t).join('')
    expect(text).toBe(ANSWER)
    expect(events.at(-1)).toEqual({ event: 'done', data: { text: ANSWER } })
    expect(failures).toEqual([])
  })

  it('ignores keep-alives (comments, Anthropic ping), even with CRLF and 1-byte chunks', async () => {
    const { events } = await run(provider, SSE[provider].keepAlive, 1)
    expect(events.filter((e) => e.event === 'delta').map((e) => e.data.t).join('')).toBe(ANSWER)
    expect(events.at(-1)?.event).toBe('done')
  })

  it.each([
    ['truncated', 'stream ended early'],
    ['malformed', 'malformed event'],
    ['errorEvent', 'provider error event'],
  ] as const)('%s → one error event with the fixed copy, after the text that did arrive', async (kind, reason) => {
    const { events, failures } = await run(provider, SSE[provider][kind])
    expect(events.at(-1)).toEqual({ event: 'error', data: { error: 'fixed copy', code: 'provider_unavailable' } })
    expect(events.filter((e) => e.event === 'done')).toEqual([])
    expect(failures).toEqual([reason])
    // Nothing from the provider's error text reaches our stream.
    expect(JSON.stringify(events)).not.toMatch(/Internal error|server had an error|Overloaded/)
  })
})

describe('pump: the client goes away (Stop)', () => {
  it('cancels the provider stream and reports nothing', async () => {
    let cancelled = false
    let sent = 0
    const upstream = new ReadableStream<Uint8Array>({
      pull(controller) {
        // An endless provider stream: it only ends if we cancel it.
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: `x${sent++}` }] } }] })}\n\n`))
      },
      cancel() {
        cancelled = true
      },
    })
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const failures: string[] = []
    const done = pump(upstream, ADAPTERS.gemini, writable.getWriter(), {}, {
      onComplete: () => ({}),
      onFailure: (r) => (failures.push(r), { error: '', code: '' }),
    })
    const reader = readable.getReader()
    await reader.read() // meta
    await reader.read() // first delta
    await reader.cancel()
    await done
    expect(cancelled).toBe(true)
    expect(failures).toEqual([])
  })
})

describe('pump: coalescing (v1.5.1)', () => {
  const g = (text: string, finishReason?: string) =>
    new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }] })}\n\n`)
  const hooks = { onComplete: (text: string) => ({ text }), onFailure: () => ({ error: '', code: '' }) }
  const deltas = async (readable: ReadableStream<Uint8Array>) =>
    parseAll(await new Response(readable).text()).filter((e) => e.event === 'delta').map((e) => JSON.parse(e.data).t as string)

  it('sends the first text at once and one delta per 50 ms window after it', async () => {
    let clock = 1_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock)
    const words = Array.from({ length: 10 }, (_, i) => `w${i} `)
    let i = 0
    // Reads 1-4 arrive within one window (10 ms apart); read 5 comes 60 ms later.
    const upstream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (i === words.length) return c.close()
        clock += i === 5 ? 60 : 10
        c.enqueue(g(words[i], i === words.length - 1 ? 'STOP' : undefined))
        i++
      },
    }, { highWaterMark: 0 }) // pulled only when the pump reads, so the clock moves per read
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const done = pump(upstream, ADAPTERS.gemini, writable.getWriter(), {}, hooks)
    const out = await deltas(readable)
    await done
    spy.mockRestore()
    expect(out.join('')).toBe(words.join(''))
    expect(out[0]).toBe('w0 ')
    expect(out.length).toBeLessThan(words.length)
    // Read 5 closes the window, so its text goes out with what was held.
    expect(out).toEqual(['w0 ', 'w1 w2 w3 w4 w5 ', 'w6 w7 w8 w9 '])
  })

  it('a pause after held text: the timer sends it without waiting for the next read', async () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(5_000)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let i = 0
    const upstream = new ReadableStream<Uint8Array>({
      async pull(c) {
        if (i === 0) c.enqueue(g('first '))
        else if (i === 1) c.enqueue(g('held '))
        else if (i === 2) await gate
        else if (i === 3) c.enqueue(g('end', 'STOP'))
        else c.close()
        i++
      },
    })
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    const done = pump(upstream, ADAPTERS.gemini, writable.getWriter(), {}, hooks)
    const reader = readable.getReader()
    const dec = new TextDecoder()
    let seen = ''
    while (!seen.includes('held ')) seen += dec.decode((await reader.read()).value)
    release()
    while (!seen.includes('event: done')) {
      const { value, done: end } = await reader.read()
      if (end) break
      seen += dec.decode(value)
    }
    await done
    spy.mockRestore()
    expect(parseAll(seen).filter((e) => e.event === 'delta').map((e) => JSON.parse(e.data).t)).toEqual(['first ', 'held ', 'end'])
  })
})

describe('pump: truncation (v1.8)', () => {
  const run = async (provider: StreamingProvider, body: string) => {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
    let seen: boolean | undefined
    const upstream = new Response(body).body!
    const done = pump(upstream, ADAPTERS[provider], writable.getWriter(), {}, {
      onComplete: (_text, truncated) => ((seen = truncated), {}),
      onFailure: () => ({ error: '', code: '' }),
    })
    await new Response(readable).text()
    await done
    return seen
  }
  const gem = (finishReason: string) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason }] })}\n\n`

  it('reports a Gemini MAX_TOKENS stop, and not a normal STOP', async () => {
    expect(await run('gemini', gem('MAX_TOKENS'))).toBe(true)
    expect(await run('gemini', gem('STOP'))).toBe(false)
  })

  it('reports an OpenAI length stop and an Anthropic max_tokens stop', async () => {
    const oa = `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\ndata: [DONE]\n\n`
    expect(await run('openai', oa)).toBe(true)
    const an =
      `event: content_block_delta\ndata: ${JSON.stringify({ delta: { type: 'text_delta', text: 'hi' } })}\n\n` +
      `event: message_delta\ndata: ${JSON.stringify({ delta: { stop_reason: 'max_tokens' } })}\n\nevent: message_stop\ndata: {}\n\n`
    expect(await run('anthropic', an)).toBe(true)
  })
})
