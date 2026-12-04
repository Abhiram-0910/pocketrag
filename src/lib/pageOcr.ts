// v1.5: per-page OCR for a PDF page that read poorly (mathText.ts isLowConfidence). With the
// user's consent for that one page, its image goes to the Worker's existing /ocr route
// (Gemini) — no CSP or Worker change — recorded in Receipts as 'page-ocr'. The text that
// comes back replaces the page's text, and the document is re-read (ingest.ts).
import { getDocumentRecord } from './db'
import { ingestPdf } from './ingest'
import { attemptOcr, fetchPageOcrFromWorker } from './ocrRequest'
import { renderPageToImage } from './pageRender'
import { getSessionFile } from './sessionFiles'

const PAGE_OCR_TIMEOUT_MS = 60_000

export async function readPageWithOcr(documentId: string, page: number): Promise<{ ok: true } | { ok: false; message: string }> {
  const file = getSessionFile(documentId)
  const record = await getDocumentRecord(documentId)
  if (!file || !record) return { ok: false, message: "This document's PDF isn't open in this tab." }
  const { base64, mimeType } = await renderPageToImage(file, page)
  const result = await attemptOcr(fetchPageOcrFromWorker, mimeType, base64, PAGE_OCR_TIMEOUT_MS)
  if (result.outcome === 'timeout') return { ok: false, message: 'Reading the page timed out. Try again.' }
  // The Worker's copy, verbatim (Step B rule).
  if (result.outcome === 'error') return { ok: false, message: result.message }
  await ingestPdf(file, documentId, { ...record, ocrPages: { ...record.ocrPages, [page]: result.text } })
  return { ok: true }
}
