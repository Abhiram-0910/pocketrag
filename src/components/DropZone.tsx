import { useCallback, useState, type ChangeEvent, type DragEvent } from 'react'
import { UploadSimple } from '@phosphor-icons/react'
import { ingestPdf } from '../lib/ingest'
import { deleteAllStoredFiles, MAX_STORED_BYTES } from '../lib/fileStore'
import { getKeepPdf, setKeepPdf } from '../lib/keepPdfSetting'
import { rememberSessionFile } from '../lib/sessionFiles'
import { useDocumentStore } from '../store/documentStore'
import { StatusBanner } from './ui/StatusBanner'

export function DropZone() {
  const [isDragging, setIsDragging] = useState(false)
  const [rejectMsg, setRejectMsg] = useState<string | null>(null)
  const [keep, setKeep] = useState(getKeepPdf)
  const documents = useDocumentStore((s) => s.documents)
  const addDocument = useDocumentStore((s) => s.addDocument)

  const busy = documents.some(
    (d) => d.status === 'extracting-text' || d.status === 'loading-model' || d.status === 'embedding',
  )

  // Runs one file end-to-end (ingest.ts). Resolves (never rejects) at `ready` or `error`, so
  // the bulk queue can await it and one failing file can't block the rest.
  const processFile = useCallback((file: File, id: string): Promise<void> => {
    rememberSessionFile(id, file)
    return ingestPdf(file, id)
  }, [])

  const processFiles = useCallback(
    async (fileList: FileList) => {
      const files = Array.from(fileList)
      const pdfs = files.filter((file) => file.type === 'application/pdf')
      const skipped = files.length - pdfs.length
      setRejectMsg(skipped > 0 ? `Skipped ${skipped} non-PDF file${skipped === 1 ? '' : 's'}.` : null)

      // Queue the whole batch up front so every file is visible immediately, then embed
      // them one at a time — the embedding worker has a single message handler, so only
      // one document can embed at once (and concurrency wouldn't be faster anyway).
      const jobs = pdfs.map((file) => {
        const id = crypto.randomUUID()
        addDocument(id, file.name, 'document')
        return { file, id }
      })
      for (const { file, id } of jobs) {
        await processFile(file, id)
      }
    },
    [addDocument, processFile],
  )

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setIsDragging(false)
      if (busy) return
      if (e.dataTransfer.files.length > 0) void processFiles(e.dataTransfer.files)
    },
    [processFiles, busy],
  )

  const handleFileInput = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files.length > 0) void processFiles(e.target.files)
    },
    [processFiles],
  )

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setIsDragging(true)
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors duration-150 sm:p-10 ${
          isDragging
            ? 'border-blue-500 bg-blue-50 dark:border-blue-400 dark:bg-blue-950'
            : 'border-slate-300 dark:border-slate-700'
        }`}
      >
        <UploadSimple className="size-6 text-slate-400 dark:text-slate-500" weight="bold" aria-hidden="true" />
        <p className="text-slate-600 dark:text-slate-400">Drag PDFs here, or</p>
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded text-blue-600 underline underline-offset-2 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-600 dark:text-blue-400 dark:focus-within:outline-blue-400">
          browse
          {/* sr-only (not `hidden`/display:none) so the native file input stays keyboard-
              focusable and tabbable — display:none removes an element from the tab order
              entirely, which would make this trigger mouse-only. */}
          <input
            type="file"
            accept="application/pdf"
            multiple
            className="sr-only"
            onChange={handleFileInput}
            disabled={busy}
          />
        </label>
        {rejectMsg && (
          <StatusBanner variant="warning" className="w-full text-left">
            {rejectMsg}
          </StatusBanner>
        )}
      </div>
      {/* v1.5: the original PDF is kept in this browser (fileStore.ts) unless switched off. */}
      <div className="mt-2 text-left text-xs text-slate-600 dark:text-slate-400">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={keep}
            className="size-4"
            onChange={(e) => {
              const on = e.target.checked
              setKeep(on)
              setKeepPdf(on)
              if (!on) {
                void deleteAllStoredFiles()
                  .then(() => {
                    const { documents: docs, updateDocument } = useDocumentStore.getState()
                    for (const d of docs) if (d.source === 'document' && d.pdf) updateDocument(d.id, { pdf: { kept: false, reason: 'off' } })
                  })
                  .catch(() => {})
              }
            }}
          />
          Keep each PDF on this device
        </label>
        <p data-keep-pdf-disclosure>
          Kept only in this browser&apos;s storage, never uploaded, so figures and highlights work after a reload. Up to{' '}
          {MAX_STORED_BYTES / 1024 / 1024} MB per file. Turning this off removes the kept copies.
        </p>
      </div>
    </div>
  )
}
