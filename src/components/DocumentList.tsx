import { useEffect, useState, useSyncExternalStore } from 'react'
import { ArrowClockwise, DotsThree, FilePdf, HardDrives, NotePencil, ScanSmiley, Trash, WarningCircle } from '@phosphor-icons/react'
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
import { StatusBanner } from './ui/StatusBanner'
import { formatBytes } from '../lib/receipts'
import { Button } from './ui/Button'
import { MenuItem, Popover } from './ui/Popover'

const NOT_KEPT: Record<'off' | 'too-large' | 'quota' | 'error' | 'removed', string> = {
  off: 'PDF not kept on this device (keeping PDFs is off).',
  'too-large': `PDF not kept: over the ${MAX_STORED_BYTES / 1024 / 1024} MB limit. After a reload, choose it again to see pages.`,
  quota: 'PDF not kept: the browser has no storage space left. After a reload, choose it again to see pages.',
  error: 'PDF not kept: storage is unavailable in this browser.',
  removed: 'PDF not kept on this device.',
}

const needsReread = (doc: DocEntry) => doc.source === 'document' && doc.status === 'ready' && (doc.structure ?? 0) < STRUCTURE_VERSION

/** One-line status for a document row. */
function statusText(doc: DocEntry): string {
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

/** "Re-read for better results": a document read before v1.7 works on short passages only. */
function RereadPanel({ doc, onDone }: { doc: DocEntry; onDone: () => void }) {
  useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const [error, setError] = useState<string | null>(null)
  const file = getSessionFile(doc.id)
  return (
    <div className="mt-1 rounded-sm border border-line bg-surface p-2 text-xs text-muted" data-reread={doc.id}>
      <p>Read before this version: answers use short passages from it. Reading it again finds questions, figures and linked solutions.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {file ? (
          <Button
            variant="secondary"
            className="min-h-8 px-2.5 text-xs"
            onClick={() => {
              setError(null)
              getDocumentRecord(doc.id)
                .then((record) => (record ? (onDone(), ingestPdf(file, doc.id, record)) : setError("Couldn't find this document's record.")))
                .catch(() => setError("Couldn't read it again."))
            }}
          >
            Re-read for better results
          </Button>
        ) : (
          <ChooseFileAgain documentId={doc.id} fileName={doc.fileName} note={false} />
        )}
        <Button variant="ghost" className="min-h-8 px-2.5 text-xs" onClick={onDone}>
          Close
        </Button>
      </div>
      {error && <p role="status">{error}</p>}
    </div>
  )
}

/**
 * v1.5: pages that read poorly (almost no text, or lost characters) offer OCR, one page at a
 * time, each behind its own consent: the page's image goes to Gemini through our server.
 */
function OcrPanel({ doc, onDone }: { doc: DocEntry; onDone: () => void }) {
  useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const [asking, setAsking] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pages = doc.lowConfidencePages ?? []
  const file = getSessionFile(doc.id)
  const shown = pages.slice(0, 8)
  return (
    <div className="mt-1 rounded-sm border border-line bg-surface p-2 text-xs text-muted" data-low-confidence={pages.join(',')}>
      <p>
        {pages.length === 1 ? `Page ${pages[0]} reads` : `Pages ${shown.join(', ')}${pages.length > shown.length ? '…' : ''} read`} poorly (little
        text or lost characters), so answers may miss {pages.length === 1 ? 'it' : 'them'}.
      </p>
      {!file && <ChooseFileAgain documentId={doc.id} fileName={doc.fileName} note={false} />}
      {file && asking === null && busy === null && (
        <span className="mt-1 flex flex-wrap gap-x-3">
          {shown.map((page) => (
            <button
              key={page}
              type="button"
              className="min-h-8 cursor-pointer text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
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
        <div className="mt-2 rounded-sm border border-line-strong p-2 text-fg">
          <p>
            Read page {asking} with OCR? This sends an image of page {asking} of {doc.fileName} to Google Gemini through PocketRAG&apos;s server. The
            text that comes back replaces this page&apos;s text. Nothing else is sent.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              className="min-h-8 px-2.5 text-xs"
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
            <Button variant="secondary" className="min-h-8 px-2.5 text-xs" onClick={() => setAsking(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {busy !== null && <p role="status">Reading page {busy} with OCR…</p>}
      {error && <StatusBanner variant="error" className="mt-1">{error}</StatusBanner>}
      {asking === null && busy === null && (
        <Button variant="ghost" className="mt-1 min-h-8 px-2.5 text-xs" onClick={onDone}>
          Close
        </Button>
      )}
    </div>
  )
}

/** Delete confirmation, with how many saved chat turns cite the document. */
function ConfirmRemove({ doc, onCancel, onRemoved }: { doc: DocEntry; onCancel: () => void; onRemoved: () => void }) {
  const removeDocument = useDocumentStore((s) => s.removeDocument)
  const [count, setCount] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    countTurnsCiting(doc.id)
      .then((n) => live && setCount(n))
      // History unavailable: confirm without a count rather than block the delete.
      .catch(() => live && setCount(0))
    return () => {
      live = false
    }
  }, [doc.id])
  const handleDelete = async (id: string) => {
    try {
      await deleteDocument(id)
      // Its kept PDF (v1.5) goes with it.
      await deleteStoredFile(id)
      removeDocument(id)
      forgetSessionFile(id)
      onRemoved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete.')
    }
  }
  const text =
    count === null
      ? 'Delete permanently? Checking chat history…'
      : count === 0
        ? 'Delete permanently?'
        : count === 1
          ? 'Delete permanently? 1 chat turn cites this document and keeps its answer.'
          : `Delete permanently? ${count} chat turns cite this document and keep their answers.`
  return (
    <div role="group" aria-label="Confirm delete" className="mt-1 rounded-sm border border-line bg-surface p-2 text-xs text-fg">
      <p>{text}</p>
      <div className="mt-2 flex gap-2">
        <Button
          variant="destructive"
          className="min-h-8 px-2.5 text-xs"
          autoFocus
          onClick={() => void handleDelete(doc.id)}
        >
          Delete
        </Button>
        <Button variant="secondary" className="min-h-8 px-2.5 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {error && <StatusBanner variant="error" className="mt-1">{error}</StatusBanner>}
    </div>
  )
}

function DocumentRow({ doc, processing }: { doc: DocEntry; processing: boolean }) {
  const removeDocument = useDocumentStore((s) => s.removeDocument)
  const updateDocument = useDocumentStore((s) => s.updateDocument)
  const [panel, setPanel] = useState<'remove' | 'reread' | 'ocr' | null>(null)
  const Icon = doc.source === 'note' ? NotePencil : FilePdf
  const ready = doc.status === 'ready'
  const lowPages = doc.source === 'document' && ready ? (doc.lowConfidencePages ?? []) : []
  const pdf = doc.source === 'document' && ready ? doc.pdf : undefined
  return (
    <li data-document={doc.id} data-pdf-kept={pdf ? String(pdf.kept) : undefined}>
      <div className="group flex items-start gap-2 rounded-sm px-2 py-1.5 hover:bg-subtle">
        <Icon className={`mt-0.5 size-4 shrink-0 ${doc.status === 'error' ? 'text-danger' : 'text-muted'}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-fg" title={doc.fileName}>
            {doc.fileName}
          </p>
          <p className={`text-xs tabular-nums ${doc.status === 'error' ? 'text-danger' : 'text-muted'}`}>{statusText(doc)}</p>
          {doc.embedProgress && (
            <progress max={doc.embedProgress.total} value={doc.embedProgress.done} aria-label={`Indexing ${doc.fileName}`} className="mt-1 h-1 w-full" />
          )}
          {(needsReread(doc) || lowPages.length > 0) && panel === null && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
              <WarningCircle className="size-3.5 text-warn" aria-hidden="true" />
              {needsReread(doc) ? 'Can be read better' : `${lowPages.length} page${lowPages.length === 1 ? '' : 's'} read poorly`}
            </p>
          )}
        </div>
        {doc.status === 'error' && doc.retry && (
          <Button variant="secondary" className="min-h-8 px-2 text-xs" disabled={processing} onClick={() => doc.retry?.()} aria-label={`Try again: ${doc.fileName}`}>
            Try again
          </Button>
        )}
        {doc.status === 'error' ? (
          <button
            type="button"
            onClick={() => removeDocument(doc.id)}
            aria-label={`Remove ${doc.fileName}`}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted hover:text-danger focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Trash className="size-4" aria-hidden="true" />
          </button>
        ) : (
          ready && (
            <Popover
              role="menu"
              label={`Options for ${doc.fileName}`}
              align="end"
              panelClassName="w-64"
              trigger={(props) => (
                <button
                  {...props}
                  type="button"
                  aria-label={`Options for ${doc.fileName}`}
                  className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted opacity-100 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:aria-expanded:opacity-100 pointer-coarse:opacity-100"
                >
                  <DotsThree className="size-[18px]" weight="bold" aria-hidden="true" />
                </button>
              )}
            >
              {(close) => (
                <>
                  {needsReread(doc) && (
                    <MenuItem
                      onSelect={() => {
                        close()
                        setPanel('reread')
                      }}
                    >
                      <ArrowClockwise className="size-4" aria-hidden="true" />
                      Re-read for better results
                    </MenuItem>
                  )}
                  {lowPages.length > 0 && (
                    <MenuItem
                      onSelect={() => {
                        close()
                        setPanel('ocr')
                      }}
                    >
                      <ScanSmiley className="size-4" aria-hidden="true" />
                      Improve reading (OCR)
                    </MenuItem>
                  )}
                  {pdf?.kept && (
                    <MenuItem
                      onSelect={() => {
                        close()
                        void deleteStoredFile(doc.id)
                          .then(() => updateDocument(doc.id, { pdf: { kept: false, reason: 'removed' } }))
                          .catch(() => {})
                      }}
                    >
                      <HardDrives className="size-4" aria-hidden="true" />
                      Don&apos;t keep the PDF here ({formatBytes(pdf.bytes)})
                    </MenuItem>
                  )}
                  {pdf && !pdf.kept && getKeepPdf() && (pdf.reason === 'removed' || pdf.reason === 'error') && getSessionFile(doc.id) && (
                    <MenuItem
                      onSelect={() => {
                        close()
                        const file = getSessionFile(doc.id)
                        if (file) void keepPdf(doc.id, file)
                      }}
                    >
                      <HardDrives className="size-4" aria-hidden="true" />
                      Keep the PDF on this device
                    </MenuItem>
                  )}
                  <MenuItem
                    danger
                    onSelect={() => {
                      close()
                      setPanel('remove')
                    }}
                  >
                    <Trash className="size-4" aria-hidden="true" />
                    Remove
                  </MenuItem>
                </>
              )}
            </Popover>
          )
        )}
      </div>
      {pdf && !pdf.kept && pdf.reason !== 'removed' && pdf.reason !== 'off' && (
        <p className="px-8 text-xs text-muted">
          {NOT_KEPT[pdf.reason]}
        </p>
      )}
      <div className="px-2">
        {panel === 'remove' && <ConfirmRemove doc={doc} onCancel={() => setPanel(null)} onRemoved={() => setPanel(null)} />}
        {panel === 'reread' && <RereadPanel doc={doc} onDone={() => setPanel(null)} />}
        {panel === 'ocr' && lowPages.length > 0 && <OcrPanel doc={doc} onDone={() => setPanel(null)} />}
      </div>
    </li>
  )
}

/** v1.9: one library for PDFs and notes. Retrieval pools both; the row says which is which. */
export function DocumentList() {
  const documents = useDocumentStore((s) => s.documents)
  const modelProgress = useDocumentStore((s) => s.modelProgress)
  const modelBytes = useDocumentStore((s) => s.modelBytes)
  // The embedding worker runs one document at a time, so a retry waits until nothing else runs.
  const processing = documents.some((d) => d.status !== 'ready' && d.status !== 'error')
  const loadingModel = documents.some((d) => d.status === 'loading-model' || (d.status === 'reindexing' && d.embedProgress === null))

  return (
    <div>
      {loadingModel && (
        <div className="mx-2 mb-2 text-xs text-muted">
          <p className="tabular-nums">
            {modelBytes
              ? `Downloading the search model (first time only) — ${formatBytes(modelBytes.loaded)} of ${formatBytes(modelBytes.total)}`
              : `Downloading the search model (first time only)${modelProgress != null ? ` — ${modelProgress}%` : '…'}`}
          </p>
          {modelProgress != null && <progress max={100} value={modelProgress} aria-label="Search model download" className="mt-1 h-1 w-full" />}
        </div>
      )}
      {documents.length === 0 ? (
        <p className="px-2 text-xs leading-relaxed text-muted">No documents yet. PDFs are read in this browser and never uploaded.</p>
      ) : (
        <ul className="space-y-px">
          {documents.map((doc) => (
            <DocumentRow key={doc.id} doc={doc} processing={processing} />
          ))}
        </ul>
      )}
    </div>
  )
}
