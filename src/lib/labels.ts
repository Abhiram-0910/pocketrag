import type { DocEntry } from '../store/documentStore'

// v1.9: small display strings shared by more than one component.

export const BACKEND_LABEL: Record<string, string> = {
  webgpu: 'WebGPU',
  'wasm-unavailable': 'WASM (WebGPU unavailable)',
  'wasm-failed': 'WASM (WebGPU failed at runtime)',
}

/** "p. 20 · PDF page 26" (printed label and PDF index), or "PDF page 26" without a label. */
export function sourcePageLabel(page: number, labels: readonly (string | null)[] | undefined): string {
  const label = labels?.[page - 1]
  return label && label !== String(page) ? `p. ${label} · PDF page ${page}` : `PDF page ${page}`
}

/** A document's state, in words (its row, and the empty thread while it's being read). */
export function statusText(doc: DocEntry): string {
  switch (doc.status) {
    case 'queued':
      return 'Queued'
    case 'extracting-text':
      return 'Reading text…'
    case 'ocr-uploading':
      return 'Preparing…'
    case 'ocr-processing':
      return 'Reading with OCR — larger scans can take a minute…'
    case 'loading-model':
      return 'Loading the search model…'
    case 'embedding':
      return doc.embedProgress ? `Indexing ${doc.embedProgress.done}/${doc.embedProgress.total}` : 'Indexing…'
    case 'reindexing':
      return doc.embedProgress ? `Updating search index ${doc.embedProgress.done}/${doc.embedProgress.total}` : 'Updating search index (one time)…'
    case 'reextracting':
      return doc.embedProgress ? `Re-reading for maths ${doc.embedProgress.done}/${doc.embedProgress.total}` : 'Re-reading the PDF (one time)…'
    case 'ready': {
      const pages = doc.pageLabels?.length
      const size = pages ? `${pages} page${pages === 1 ? '' : 's'}` : `${doc.chunkCount} passage${doc.chunkCount === 1 ? '' : 's'}`
      return doc.source === 'note' ? `Notes · OCR · ${size}` : size
    }
    case 'error':
      return doc.error ?? 'Failed'
  }
}
