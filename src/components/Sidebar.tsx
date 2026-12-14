import { useEffect, useRef, useState } from 'react'
import { Plus, X } from '@phosphor-icons/react'
import { RERANK_DOWNLOAD_BYTES, SEARCH_DOWNLOAD_BYTES, isSearchModelCached } from '../lib/downloadSize'
import { formatBytes } from '../lib/receipts'
import { EMBEDDING_MODEL } from '../lib/searchModels'
import { useDocumentStore } from '../store/documentStore'
import { useUiStore } from '../store/uiStore'
import { ConversationList, NewChatButton } from './ConversationList'
import { DocumentList } from './DocumentList'
import { DropZone } from './DropZone'
import { NotesDropZone } from './NotesDropZone'
import { Button, IconButton } from './ui/Button'
import { InfoTip } from './ui/InfoTip'

/**
 * v1.5: the real size of the one-time download, before the first model fetch. Informational
 * only (never a gate); not shown once the model is cached or a document is ready.
 */
export function FirstRunNotice() {
  const [cached, setCached] = useState<boolean | null>(null)
  const anyReady = useDocumentStore((s) => s.documents.some((d) => d.status === 'ready'))
  useEffect(() => {
    let live = true
    void isSearchModelCached(EMBEDDING_MODEL.id, EMBEDDING_MODEL.revision).then((c) => live && setCached(c))
    return () => {
      live = false
    }
  }, [])
  if (cached !== false || anyReady) return null
  return (
    <div data-first-run-notice className="flex items-center gap-1 text-xs text-muted">
      First upload downloads about {formatBytes(SEARCH_DOWNLOAD_BYTES)}, once.
      <InfoTip label="About the one-time download" side="top">
        Your first upload downloads the search model and AI runtime: one-time, about {formatBytes(SEARCH_DOWNLOAD_BYTES)}, then cached in this browser.
        The first English question adds about {formatBytes(RERANK_DOWNLOAD_BYTES)} for re-ranking. They come from Hugging Face and jsDelivr; nothing
        of yours is sent.
      </InfoTip>
    </div>
  )
}

/**
 * "Add documents": PDFs (read here, never uploaded) and notes (photos or scans, read with OCR
 * after a per-file consent). A modal <dialog> that stays mounted, so a consent in progress
 * survives closing it.
 */
function AddDocumentsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="add-documents-title"
      data-add-documents
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-md border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 id="add-documents-title" className="text-sm font-semibold">
          Add documents
        </h2>
        <IconButton label="Close" onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      </div>
      <div className="space-y-5 p-4">
        <section aria-labelledby="add-pdfs">
          <h3 id="add-pdfs" className="text-sm font-medium">
            PDFs
          </h3>
          <p className="mb-2 text-xs text-muted">Read and indexed in this browser. The file never leaves your device.</p>
          <DropZone />
        </section>
        <section aria-labelledby="add-notes">
          <h3 id="add-notes" className="text-sm font-medium">
            Handwritten or scanned notes
          </h3>
          <p className="mb-2 text-xs text-muted">Photos or PDFs of notes are read with OCR by Google Gemini. You confirm each file first.</p>
          <NotesDropZone />
        </section>
        <FirstRunNotice />
      </div>
    </dialog>
  )
}

/** Left pane: New chat, the chat list, and the documents library. */
export function Sidebar() {
  const { sidebarCollapsed, drawerOpen, setDrawerOpen } = useUiStore()
  const [adding, setAdding] = useState(false)
  const asideRef = useRef<HTMLElement>(null)

  // The drawer (below 1024px): Esc closes it; opening it moves focus inside.
  useEffect(() => {
    if (!drawerOpen) return
    asideRef.current?.querySelector<HTMLElement>('button')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen, setDrawerOpen])

  return (
    <>
      {drawerOpen && <div aria-hidden="true" className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setDrawerOpen(false)} />}
      <aside
        ref={asideRef}
        aria-label="Chats and documents"
        className={`fixed inset-y-0 left-0 z-40 flex w-[280px] max-w-[85vw] flex-col border-r border-line bg-sidebar transition-transform duration-150 lg:static lg:z-auto lg:max-w-none lg:translate-x-0 lg:transition-none ${
          drawerOpen ? 'translate-x-0 shadow-xl lg:shadow-none' : '-translate-x-full max-lg:invisible'
        } ${sidebarCollapsed ? 'lg:hidden' : ''}`}
      >
        <div className="flex items-center gap-2 p-3">
          <div className="min-w-0 flex-1">
            <NewChatButton />
          </div>
          <IconButton label="Close sidebar" className="lg:hidden" onClick={() => setDrawerOpen(false)}>
            <X className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          <ConversationList />
        </div>
        <section aria-labelledby="documents-heading" className="flex max-h-[45%] min-h-0 flex-col border-t border-line pt-3">
          <h2 id="documents-heading" className="mb-1 px-4 text-xs font-medium text-muted">
            Documents
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto px-2">
            <DocumentList />
          </div>
          <div className="p-3">
            <Button variant="secondary" className="w-full" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden="true" />
              Add documents
            </Button>
          </div>
        </section>
      </aside>
      <AddDocumentsDialog open={adding} onClose={() => setAdding(false)} />
    </>
  )
}
