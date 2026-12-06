// Calls the local Worker (`wrangler dev` on :8787 by default) the way the app does, waiting
// out rate limits. Shared by the v1.8 evals.
const API = process.env.API ?? 'http://localhost:8787'
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function callWorker(body: Record<string, unknown>): Promise<{ answer: string; status: number }> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(`${API}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }, body: JSON.stringify(body) })
    const data = (await res.json()) as { answer?: string; code?: string; retryAfterSeconds?: number; cooldownSeconds?: number }
    if (res.ok) return { answer: data.answer ?? '', status: res.status }
    if (res.status === 429 || res.status === 503 || res.status === 502) {
      await sleep(1000 * Math.min(60, data.retryAfterSeconds ?? data.cooldownSeconds ?? 10 * (attempt + 1)))
      continue
    }
    throw new Error(`worker ${res.status} ${data.code}`)
  }
  throw new Error('worker kept failing')
}

