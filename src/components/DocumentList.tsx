import { useState, useSyncExternalStore } from 'react'
import { Trash } from '@phosphor-icons/react'
import { deleteDocument, getDocumentRecord } from '../lib/db'
import { countTurnsCiting } from '../lib/historyDb'
import { forgetSessionFile, getSessionFile, sessionFilesVersion, subscribeSessionFiles } from '../lib/sessionFiles'
import { deleteStoredFile, MAX_STORED_BYTES } from '../lib/fileStore'
import { ingestPdf, keepPdf } from '../lib/ingest'
import { STRUCTURE_VERSION } from '../lib/pageStructure'
import { getKeepPdf } from '../lib/keepPdfSetting'
import { ChooseFileAgain } from './PageImages'
import { readPageWithOcr } from '../lib/pageOcr'
import { useDocumentStore, type DocEntry } from '../store/documentStore'
import { classifyWebgpuFallback } from '../lib/errorTaxonomy'
import { StatusBanner } from './ui/StatusBanner'
import { formatBytes } from '../lib/receipts'
import { Button } from './ui/Button'

const BACKEND_LABEL: Record<string, string> = {
  webgpu: 'WebGPU',
  'wasm-unavailable': 'WASM (WebGPU unavailable)',
  'wasm-failed': 'WASM (WebGPU failed at runtime)',
}

const NOT_KEPT: Record<'off' | 'too-large' | 'quota' | 'error' | 'removed', string> = {
  off: 'PDF not kept on this device (keeping PDFs is off).',
  'too-large': `PDF not kept: over the ${MAX_STORED_BYTES / 1024 / 1024} MB limit. After a reload, choose it again to see pages.`,
  quota: 'PDF not kept: the browser has no storage space left. After a reload, choose it again to see pages.',
  error: 'PDF not kept: storage is unavailable in this browser.',
  removed: 'PDF not kept on this device.',
}

/**
 * v1.7: a document read before the reading engine works as before, on its passages. One calm
 * line offers to read it again for units, crops and linked solutions — only when asked: it
 * is never re-indexed on its own. Needs the PDF (kept, or chosen again).
 */
function RereadLine({ doc }: { doc: DocEntry }) {
  useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const [error, setError] = useState<string | null>(null)
  if (doc.source !== 'document' || doc.status !== 'ready' || (doc.structure ?? 0) >= STRUCTURE_VERSION) return null
  const file = getSessionFile(doc.id)
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-400" data-reread={doc.id}>
      <span>Read before this version: answers use short passages from it.</span>
      {file ? (
        <button
          type="button"
          className="min-h-11 cursor-pointer text-blue-700 underline underline-offset-2 dark:text-blue-400"
          onClick={() => {
            setError(null)
            getDocumentRecord(doc.id)
              .then((record) => (record ? ingestPdf(file, doc.id, record) : setError("Couldn't find this document's record.")))
              .catch(() => setError("Couldn't read it again."))
          }}
        >
          Re-read for better results
        </button>
      ) : (
        <>
          <span>To re-read it for better results,</span>
          <ChooseFileAgain documentId={doc.id} fileName={doc.fileName} note={false} />
        </>
      )}
      {error && <span role="status">{error}</span>}
    </div>
  )
}

/** v1.5: whether this document's PDF is kept on this device, with its own switch. */
function PdfLine({ doc }: { doc: DocEntry }) {
  const updateDocument = useDocumentStore((s) => s.updateDocument)
  if (doc.source !== 'document' || doc.status !== 'ready' || !doc.pdf) return null
  const line = 'mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-400'
  if (doc.pdf.kept) {
    return (
      <p className={line} data-pdf-kept="true">
        PDF kept on this device ({formatBytes(doc.pdf.bytes)}).
        <button
          type="button"
          className="min-h-11 cursor-pointer text-blue-700 underline underline-offset-2 dark:text-blue-400"
          onClick={() => {
            void deleteStoredFile(doc.id)
              .then(() => updateDocument(doc.id, { pdf: { kept: false, reason: 'removed' } }))
              .catch(() => {})
          }}
          aria-label={`Don't keep the PDF of ${doc.fileName} on this device`}
        >
          Don't keep
        </button>
      </p>
    )
  }
  const canKeep = getKeepPdf() && (doc.pdf.reason === 'removed' || doc.pdf.reason === 'error')
  const file = getSessionFile(doc.id)
  return (
    <p className={line} data-pdf-kept="false">
      {NOT_KEPT[doc.pdf.reason]}
      {canKeep && file && (
        <button
          type="button"
          className="min-h-11 cursor-pointer text-blue-700 underline underline-offset-2 dark:text-blue-400"
          onClick={() => void keepPdf(doc.id, file)}
          aria-label={`Keep the PDF of ${doc.fileName} on this device`}
        >
          Keep it
        </button>
      )}
      {canKeep && !file && <ChooseFileAgain documentId={doc.id} fileName={doc.fileName} note={false} />}
    </p>
  )
}

/**
 * v1.5: pages that read poorly (almost no text, or lost characters) offer OCR, one page at a
 * time, each behind its own consent: the page's image goes to Gemini through our server.
 */
function LowConfidenceLine({ doc }: { doc: DocEntry }) {
  const [asking, setAsking] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pages = doc.lowConfidencePages ?? []
  if (doc.source !== 'document' || doc.status !== 'ready' || pages.length === 0) return null
  const file = getSessionFile(doc.id)
  const shown = pages.slice(0, 5)
  return (
    <div className="mt-1 text-xs text-slate-600 dark:text-slate-400" data-low-confidence={pages.join(',')}>
      <p>
        {pages.length === 1 ? `Page ${pages[0]} reads` : `Pages ${shown.join(', ')}${pages.length > 5 ? '…' : ''} read`} poorly here
        (little text or lost characters), so answers may miss it.
      </p>
      {!file && <ChooseFileAgain documentId={doc.id} fileName={doc.fileName} note={false} />}
      {file && asking === null && busy === null && (
        <span className="flex flex-wrap gap-x-3">
          {shown.map((page) => (
            <button
              key={page}
              type="button"
              className="min-h-11 cursor-pointer text-blue-700 underline underline-offset-2 dark:text-blue-400"
              onClick={() => {
                setError(null)
                setAsking(page)
              }}
            >
              Read page {page} with OCR…
            </button>
          ))}
        </span>
      )}
      {file && asking !== null && (
        <StatusBanner variant="warning" className="mt-1">
          <span className="block">
            Read page {asking} with OCR? This sends an image of page {asking} of {doc.fileName} to Google Gemini through
            PocketRAG&apos;s server. The text that comes back replaces this page&apos;s text. Nothing else is sent.
          </span>
          <span className="mt-2 flex flex-wrap gap-2">
            <Button
              onClick={() => {
                const page = asking
                setAsking(null)
                setBusy(page)
                readPageWithOcr(doc.id, page)
                  .then((r) => setError(r.ok ? null : r.message))
                  .catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't read the page."))
                  .finally(() => setBusy(null))
              }}
            >
              Send page {asking}
            </Button>
            <Button variant="secondary" onClick={() => setAsking(null)}>
              Cancel
            </Button>
          </span>
        </StatusBanner>
      )}
      {busy !== null && <p role="status">Reading page {busy} with OCR…</p>}
      {error && <StatusBanner variant="error" className="mt-1">{error}</StatusBanner>}
    </div>
  )
}

/** One-line status text for a document row. */
function statusText(doc: DocEntry): string {
  switch (doc.status) {
    case 'queued':
      return 'Queued…'
    case 'extracting-text':
      return 'Extracting text…'
    case 'ocr-uploading':
      return 'Preparing…'
    case 'ocr-processing':
      return 'Extracting text via OCR — larger scans can take a minute…'
    case 'loading-model':
      return 'Loading model…'
    case 'embedding':
      return doc.embedProgress ? `Embedding ${doc.embedProgress.done}/${doc.embedProgress.total}` : 'Embedding…'
    case 'reindexing':
      return doc.embedProgress
        ? `Updating search index ${doc.embedProgress.done}/${doc.embedProgress.total}`
        : 'Updating search index (one time, for multilingual search)…'
    case 'reextracting':
      return doc.embedProgress
        ? `Re-reading the PDF for maths ${doc.embedProgress.done}/${doc.embedProgress.total}`
        : 'Re-reading the PDF (one time, for formulas and fractions)…'
    case 'ready':
      return `${doc.chunkCount} chunk${doc.chunkCount === 1 ? '' : 's'}`
    case 'error':
      return doc.error ?? 'Failed'
  }
}

interface DocumentListProps {
  source: 'document' | 'note'
}

export function DocumentList({ source }: DocumentListProps) {
  const allDocuments = useDocumentStore((s) => s.documents)
  const documents = allDocuments.filter((d) => d.source === source)
  const selectedId = useDocumentStore((s) => s.selectedId)
  const selectDocument = useDocumentStore((s) => s.selectDocument)
  const removeDocument = useDocumentStore((s) => s.removeDocument)
  const backend = useDocumentStore((s) => s.backend)
  const backendDetail = useDocumentStore((s) => s.backendDetail)
  const modelProgress = useDocumentStore((s) => s.modelProgress)
  const modelBytes = useDocumentStore((s) => s.modelBytes)
  // The embedding worker runs one document at a time (a single message handler), so a
  // retry waits until nothing else is being processed.
  const processing = allDocuments.some((d) => d.status !== 'ready' && d.status !== 'error')

  // Only one row confirms at a time; a failed delete leaves the row in place with a
  // brief inline error rather than crashing (deletion is destructive, so no silent retry).
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null)
  // How many saved chat turns cite the document being confirmed (null while counting).
  // Those turns keep their answers; only the passage text goes with the document.
  const [citing, setCiting] = useState<{ id: string; count: number | null } | null>(null)

  if (documents.length === 0) return null

  const handleDelete = async (id: string) => {
    try {
      await deleteDocument(id)
      // Its kept PDF (v1.5) goes with it.
      await deleteStoredFile(id)
      setConfirmingId(null)
      setDeleteError(null)
      removeDocument(id)
      forgetSessionFile(id)
    } catch (err) {
      setConfirmingId(null)
      setDeleteError({ id, message: err instanceof Error ? err.message : 'Failed to delete.' })
    }
  }

  const startConfirm = (id: string) => {
    setConfirmingId(id)
    setDeleteError(null)
    setCiting({ id, count: null })
    countTurnsCiting(id)
      .then((count) => setCiting((c) => (c?.id === id ? { id, count } : c)))
      // History unavailable: confirm without a count rather than block the delete.
      .catch(() => setCiting((c) => (c?.id === id ? { id, count: 0 } : c)))
  }

  const confirmText = (id: string) => {
    const count = citing?.id === id ? citing.count : 0
    if (count === null) return 'Delete permanently? Checking chat history…'
    if (count === 0) return 'Delete permanently?'
    return count === 1
      ? 'Delete permanently? 1 chat turn cites this document and keeps its answer.'
      : `Delete permanently? ${count} chat turns cite this document and keep their answers.`
  }

  const loadingModel = documents.some(
    (d) => d.status === 'loading-model' || (d.status === 'reindexing' && d.embedProgress === null),
  )
  const webgpuFallback = backend === 'wasm-unavailable' || backend === 'wasm-failed'

  return (
    <div className="text-left">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        {backend === 'webgpu' && (
          <span
            className="rounded bg-slate-100 px-2 py-1 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
            title={backendDetail ?? undefined}
          >
            Backend: {BACKEND_LABEL[backend]}
          </span>
        )}
        {webgpuFallback && (
          <StatusBanner variant="info">{classifyWebgpuFallback(backend, backendDetail ?? '').message}</StatusBanner>
        )}
        {loadingModel && (
          <span className="flex min-w-0 flex-1 flex-col gap-1 text-slate-600 dark:text-slate-400">
            <span>
              {modelBytes
                ? `Downloading the search model (first time only) — ${formatBytes(modelBytes.loaded)} of ${formatBytes(modelBytes.total)} (${modelProgress ?? 0}%)`
                : `Downloading the search model (first time only)${modelProgress != null ? ` — ${modelProgress}%` : '…'}`}
            </span>
            {modelProgress != null && (
              <progress max={100} value={modelProgress} aria-label="Search model download" className="h-1.5 w-full max-w-sm" />
            )}
          </span>
        )}
      </div>

      <ul className="space-y-2">
        {documents.map((doc) => {
          const selectable = doc.status === 'ready'
          const isSelected = doc.id === selectedId
          return (
            <li key={doc.id}>
              <div className="flex items-stretch gap-2">
                <button
                  type="button"
                  disabled={!selectable}
                  onClick={() => selectDocument(doc.id)}
                  className={`flex-1 rounded border p-3 text-left transition-colors duration-150 ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50 dark:border-blue-400 dark:bg-blue-950'
                      : 'border-slate-200 dark:border-slate-700'
                  } ${selectable ? 'cursor-pointer hover:border-blue-300 dark:hover:border-blue-500' : 'cursor-default'}`}
                >
                  <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">{doc.fileName}</p>
                  <p
                    className={`mt-0.5 text-xs ${doc.status === 'error' ? 'text-red-600 dark:text-red-400' : 'text-slate-600 dark:text-slate-400'}`}
                  >
                    {statusText(doc)}
                  </p>
                  {doc.embedProgress && (
                    <progress
                      max={doc.embedProgress.total}
                      value={doc.embedProgress.done}
                      aria-label={`Indexing ${doc.fileName}`}
                      className="mt-1 h-1.5 w-full"
                    />
                  )}
                </button>
                {/* A failed file was never persisted, so removing it just clears the in-memory
                    notice — retry is re-dropping the file (see ARCHITECTURE.md / TODO.md). */}
                {doc.status === 'error' && doc.retry && (
                  <Button variant="secondary" disabled={processing} onClick={() => doc.retry?.()} aria-label={`Try again: ${doc.fileName}`}>
                    Try again
                  </Button>
                )}
                {doc.status === 'error' && (
                  <button
                    type="button"
                    onClick={() => removeDocument(doc.id)}
                    aria-label={`Remove ${doc.fileName}`}
                    className="min-h-11 min-w-11 cursor-pointer rounded border border-slate-200 px-3 text-slate-400 hover:border-red-300 hover:text-red-600 dark:border-slate-700 dark:text-slate-500 dark:hover:border-red-500 dark:hover:text-red-400"
                  >
                    <Trash className="mx-auto size-4" weight="bold" aria-hidden="true" />
                  </button>
                )}
                {/* A ready doc is persisted, so deletion is destructive — an inline two-step
                    confirm (not window.confirm(), which blocks the tab and can't be styled). */}
                {doc.status === 'ready' && confirmingId !== doc.id && (
                  <button
                    type="button"
                    onClick={() => startConfirm(doc.id)}
                    aria-label={`Delete ${doc.fileName}`}
                    className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded border border-slate-200 px-3 text-xs text-slate-400 hover:border-red-300 hover:text-red-600 dark:border-slate-700 dark:text-slate-500 dark:hover:border-red-500 dark:hover:text-red-400"
                  >
                    <Trash className="size-4" weight="bold" aria-hidden="true" />
                  </button>
                )}
                {doc.status === 'ready' && confirmingId === doc.id && (
                  <StatusBanner variant="error" className="items-center">
                    <span className="flex flex-wrap items-center gap-2">
                      {confirmText(doc.id)}
                      <Button variant="destructive" onClick={() => void handleDelete(doc.id)}>
                        Delete
                      </Button>
                      <Button variant="secondary" onClick={() => setConfirmingId(null)}>
                        Cancel
                      </Button>
                    </span>
                  </StatusBanner>
                )}
              </div>
              <PdfLine doc={doc} />
              <RereadLine doc={doc} />
              <LowConfidenceLine doc={doc} />
              {deleteError?.id === doc.id && <StatusBanner variant="error" className="mt-1">{deleteError.message}</StatusBanner>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
