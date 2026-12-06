// v1.5 "This device only": with the mode on, no request reaches the network from any of the
// real request builders — streamed or not, answer, OCR or the BYOK model list. Only fetch is
// stubbed; everything else is the shipped code.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const WORKER = 'https://pocketrag-answer.example.workers.dev'
const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
  vi.stubEnv('VITE_API_BASE_URL', WORKER)
  vi.resetModules()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function load() {
  return {
    setting: await import('./deviceOnlySetting'),
    egress: await import('./egress'),
    answer: await import('./answerRequest'),
    models: await import('./models'),
    ocr: await import('./ocrRequest'),
  }
}

const chunk = { text: 'passage', page: 1, score: 0.9, documentId: 'doc-a' }
const signal = () => new AbortController().signal

describe('This device only', () => {
  it('no /answer, /ocr or /models request can fire, streamed or not', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ answer: 'a', groundingWarning: false, docLabels: [] }))
    vi.stubGlobal('fetch', fetchSpy)
    const { setting, egress, answer, models, ocr } = await load()
    setting.setDeviceOnly(true)
    const records: unknown[] = []
    egress.subscribeSessionEgress(() => records.push(1))

    await expect(answer.fetchAnswerFromWorker('q', [chunk], { keySource: 'shared' }, signal(), [], [], undefined, undefined, (r) => records.push(r))).rejects.toThrow(
      setting.DeviceOnlyError,
    )
    // The streaming path (what the app uses for Gemini, OpenAI, Anthropic).
    const result = await answer.attemptAnswer(answer.fetchAnswerFromWorker, 'q', [chunk], { keySource: 'shared' }, 60_000, [], [], undefined, undefined, (r) => records.push(r), false, undefined, {
      onDelta: () => {},
    })
    expect(result.outcome).toBe('error')
    await expect(ocr.fetchOcrFromWorker('image/jpeg', 'AAAA', signal())).rejects.toThrow(setting.DeviceOnlyError)
    await expect(models.fetchModelsFromWorker('openai', 'sk-fake-key-123')).rejects.toThrow(setting.DeviceOnlyError)
    await expect(egress.egressStream(`${WORKER}/answer`, { json: { question: 'q' } }, { purpose: 'answer', upstream: 'gemini' })).rejects.toThrow(setting.DeviceOnlyError)

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(records).toEqual([])
  })

  it('is off by default, and requests go out again once it is turned off', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ answer: 'a', groundingWarning: false, docLabels: [] }))
    vi.stubGlobal('fetch', fetchSpy)
    const { setting, answer } = await load()
    expect(setting.getDeviceOnly()).toBe(false)
    setting.setDeviceOnly(true)
    setting.setDeviceOnly(false)
    await answer.fetchAnswerFromWorker('q', [chunk], { keySource: 'shared' }, signal(), [], [], undefined, undefined)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
