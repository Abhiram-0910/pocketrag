import { useCallback, useState, type ChangeEvent, type DragEvent } from 'react'
import { UploadSimple } from '@phosphor-icons/react'
import { ingestPdf } from '../lib/ingest'
import { rememberSessionFile } from '../lib/sessionFiles'
import { useDocumentStore } from '../store/documentStore'
import { StatusBanner } from './ui/StatusBanner'

/** `large`: the empty app's one action, centred in the thread. */
export function DropZone({ large = false }: { large?: boolean }) {
  const [isDragging, setIsDragging] = useState(false)
  const [rejectMsg, setRejectMsg] = useState<string | null>(null)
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
        className={`flex flex-col items-center justify-center gap-1 rounded-md border border-dashed ${large ? 'min-h-48 p-8' : 'p-5'} text-center text-sm transition-colors duration-150 ${
          isDragging ? 'border-accent bg-accent-soft' : 'border-line-strong'
        }`}
      >
        <UploadSimple className="size-5 text-muted" aria-hidden="true" />
        <p className="text-muted">Drag PDFs here, or</p>
        <label className="inline-flex min-h-9 cursor-pointer items-center rounded-sm font-medium text-accent underline underline-offset-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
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
    </div>
  )
}
