import { describe, expect, it } from 'vitest'
import { redact } from './redact'

describe('redact', () => {
  it.each([
    ['OpenAI', 'key sk-proj-abcdef123456 here'],
    ['Anthropic', 'key sk-ant-api03-abcdef123456 here'],
    ['OpenRouter', 'key sk-or-v1-abcdef123456 here'],
    ['xAI', 'key xai-abcdef123456 here'],
    ['Google', 'key AIzaSyAbcdef1234567890 here'],
    ['Groq', 'key gsk_abcdef1234567890 here'],
    ['Bearer header', 'Authorization: Bearer abc.def.ghi here'],
    ['lower-case bearer', 'authorization: bearer abc.def.ghi here'],
    ["OpenAI's masked echo", 'Incorrect API key provided: sk-FAKEa***********7890. You can'],
    ['Discord webhook', 'POST https://discord.com/api/webhooks/123456789/AbC-dEf_123 failed'],
    ['legacy Discord host', 'POST https://canary.discordapp.com/api/webhooks/1/x failed'],
  ])('redacts a %s-shaped secret', (_label, text) => {
    const out = redact(text)
    expect(out).toContain('[redacted]')
    expect(out).not.toMatch(/sk-|xai-|AIza|gsk_|[Bb]earer abc|webhooks\/\w/)
    expect(out.startsWith(text.split(' ')[0])).toBe(true)
  })

  it('redacts the exact secrets it is given, whatever their shape, everywhere they appear', () => {
    const key = 'Zq9!plain~key#77'
    expect(redact(`a ${key} b ${key}c`, [key])).toBe('a [redacted] b [redacted]c')
  })

  it('runs exact secrets before patterns, so no tail of a key survives', () => {
    const key = 'prefix-sk-abcdef123456-tail'
    expect(redact(`x ${key} y`, [key])).toBe('x [redacted] y')
  })

  it('ignores unset and too-short secrets instead of blanking text', () => {
    expect(redact('the cat sat', [undefined, '', 'cat'])).toBe('the cat sat')
  })

  it('keeps a redacted JSON string valid JSON (token characters only)', () => {
    const line = JSON.stringify({ message: 'Bearer abc.def', url: 'https://discord.com/api/webhooks/1/tok', n: 1 })
    expect(JSON.parse(redact(line))).toEqual({ message: '[redacted]', url: '[redacted]', n: 1 })
  })

  it('does not touch ordinary words that merely contain the prefixes', () => {
    const text = 'task-manager and risk-free and maxai-thing and Bearer- and disk_gsk'
    expect(redact(text)).toBe(text)
  })
})
