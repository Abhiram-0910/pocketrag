import { useMemo, useRef, useState } from 'react'
import { DotsThree, MagnifyingGlass, NotePencil, PencilSimple, Trash } from '@phosphor-icons/react'
import { deleteAllDocuments } from '../lib/db'
import { deleteAllStoredFiles } from '../lib/fileStore'
import { forgetSessionFile } from '../lib/sessionFiles'
import { useChatStore } from '../store/chatStore'
import { useDocumentStore } from '../store/documentStore'
import { useUiStore } from '../store/uiStore'
import { QUESTION_INPUT_ID } from './Composer'
import { StatusBanner } from './ui/StatusBanner'
import { Button } from './ui/Button'
import { MenuItem, Popover } from './ui/Popover'

function updatedLabel(timestamp: number): string {
  const date = new Date(timestamp)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error.')

/** Starts a fresh conversation (the old one stays in the list) and puts focus in the composer. */
export function NewChatButton() {
  const newConversation = useChatStore((s) => s.newConversation)
  return (
    <Button
      variant="secondary"
      className="w-full justify-start"
      onClick={() => {
        newConversation()
        useUiStore.getState().setDrawerOpen(false)
        // The composer is always mounted: focus it now, not a frame later.
        document.getElementById(QUESTION_INPUT_ID)?.focus()
      }}
    >
      <NotePencil className="size-4" aria-hidden="true" />
      New chat
    </Button>
  )
}

/** Saved conversations (chatStore), searchable by title: open, rename or delete one. */
export function ConversationList() {
  const conversations = useChatStore((s) => s.conversations)
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const openConversation = useChatStore((s) => s.openConversation)
  const deleteConversation = useChatStore((s) => s.deleteConversation)
  const renameConversation = useChatStore((s) => s.renameConversation)

  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? conversations.filter((c) => c.title.toLowerCase().includes(q)) : conversations
  }, [conversations, query])

  const handleDelete = async (id: string) => {
    const index = shown.findIndex((c) => c.id === id)
    const next = shown[index + 1] ?? shown[index - 1] ?? null
    try {
      await deleteConversation(id)
      setConfirming(null)
      setError(null)
      // Focus moves to the row that took its place, or the heading — never to <body>.
      const target = next ? rowRefs.current.get(next.id) : null
      ;(target ?? headingRef.current)?.focus()
    } catch (err) {
      setConfirming(null)
      setError(`Couldn't delete this conversation: ${errorText(err)}`)
    }
  }

  const finishRename = (save: boolean) => {
    if (!renaming) return
    const { id, draft } = renaming
    setRenaming(null)
    if (save && draft.trim()) void renameConversation(id, draft)
    requestAnimationFrame(() => rowRefs.current.get(id)?.focus())
  }

  return (
    <nav aria-labelledby="conversations-heading" className="flex min-h-0 flex-col">
      <div className="relative px-3">
        <MagnifyingGlass className="pointer-events-none absolute top-1/2 left-5.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search chats"
          aria-label="Search chats"
          className="h-8 w-full rounded-sm border border-line bg-surface pr-2 pl-8 text-sm text-fg placeholder:text-muted focus-visible:border-line-strong focus-visible:outline-2 focus-visible:outline-accent"
        />
      </div>
      <h2
        id="conversations-heading"
        ref={headingRef}
        tabIndex={-1}
        className="mt-4 mb-1 px-4 text-xs font-medium text-muted focus:outline-none focus-visible:outline-2 focus-visible:outline-accent"
      >
        Chats
      </h2>
      {conversations.length === 0 ? (
        <p className="px-4 text-xs leading-relaxed text-muted">No saved conversations yet. Questions you ask are kept here, in this browser only.</p>
      ) : shown.length === 0 ? (
        <p className="px-4 text-xs text-muted">No chats match “{query.trim()}”.</p>
      ) : (
        <ul className="space-y-px px-2">
          {shown.map((c) => {
            const active = c.id === activeConversationId
            return (
              <li key={c.id}>
                {renaming?.id === c.id ? (
                  <input
                    autoFocus
                    value={renaming.draft}
                    maxLength={120}
                    aria-label="Conversation title"
                    onChange={(e) => setRenaming({ id: c.id, draft: e.target.value })}
                    onBlur={() => finishRename(true)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') finishRename(true)
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        finishRename(false)
                      }
                    }}
                    className="h-9 w-full rounded-sm border border-line-strong bg-surface px-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-accent"
                  />
                ) : (
                  <div className={`group flex items-center rounded-sm ${active ? 'bg-subtle' : 'hover:bg-subtle'}`}>
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) rowRefs.current.set(c.id, el)
                        else rowRefs.current.delete(c.id)
                      }}
                      onClick={() => {
                        void openConversation(c.id)
                        useUiStore.getState().setDrawerOpen(false)
                      }}
                      aria-current={active ? 'true' : undefined}
                      className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-baseline gap-2 rounded-sm py-1.5 pl-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent pointer-coarse:min-h-10"
                    >
                      <span className={`min-w-0 flex-1 truncate text-sm ${active ? 'font-medium text-fg' : 'text-fg'}`}>{c.title}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted">{updatedLabel(c.updatedAt)}</span>
                    </button>
                    <Popover
                      role="menu"
                      label={`Options for ${c.title}`}
                      align="end"
                      panelClassName="w-40"
                      trigger={(props) => (
                        <button
                          {...props}
                          type="button"
                          aria-label={`Options for ${c.title}`}
                          className={`inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted hover:text-fg focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:opacity-100 ${
                            active || props['aria-expanded'] ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <DotsThree className="size-[18px]" weight="bold" aria-hidden="true" />
                        </button>
                      )}
                    >
                      {(close) => (
                        <>
                          <MenuItem
                            onSelect={() => {
                              close()
                              setRenaming({ id: c.id, draft: c.title })
                            }}
                          >
                            <PencilSimple className="size-4" aria-hidden="true" />
                            Rename
                          </MenuItem>
                          <MenuItem
                            danger
                            onSelect={() => {
                              close()
                              setConfirming(c.id)
                              setError(null)
                            }}
                          >
                            <Trash className="size-4" aria-hidden="true" />
                            Delete
                          </MenuItem>
                        </>
                      )}
                    </Popover>
                  </div>
                )}
                {confirming === c.id && (
                  <div role="group" aria-label="Confirm delete" className="mx-1 my-1 rounded-sm border border-line bg-surface p-2 text-xs text-fg">
                    <p>Delete “{c.title}” permanently?</p>
                    <div className="mt-2 flex gap-2">
                      <Button variant="destructive" className="min-h-8 px-2.5 text-xs" autoFocus onClick={() => void handleDelete(c.id)}>
                        Delete
                      </Button>
                      <Button
                        variant="secondary"
                        className="min-h-8 px-2.5 text-xs"
                        onClick={() => {
                          setConfirming(null)
                          rowRefs.current.get(c.id)?.focus()
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {error && (
        <StatusBanner variant="error" className="mx-3 mt-2">
          {error}
        </StatusBanner>
      )}
    </nav>
  )
}

/**
 * Settings › Privacy: delete all history, or everything (documents, kept PDFs and history;
 * the downloaded models stay cached). Two databases, so each part reports separately.
 */
export function DataControls() {
  const conversations = useChatStore((s) => s.conversations)
  const deleteAllHistory = useChatStore((s) => s.deleteAllHistory)
  const documents = useDocumentStore((s) => s.documents)
  const removeDocument = useDocumentStore((s) => s.removeDocument)
  const [confirming, setConfirming] = useState<'history' | 'everything' | null>(null)
  const [message, setMessage] = useState<{ variant: 'error' | 'success'; text: string } | null>(null)
  // After a delete the button that was pressed is gone or disabled: focus goes to the heading.
  const headingRef = useRef<HTMLParagraphElement>(null)
  const documentsBusy = documents.some((d) => d.status !== 'ready' && d.status !== 'error')

  const handleDeleteHistory = async () => {
    setConfirming(null)
    try {
      await deleteAllHistory()
      setMessage({ variant: 'success', text: 'Deleted all chat history.' })
    } catch (err) {
      setMessage({ variant: 'error', text: `Couldn't delete chat history: ${errorText(err)}` })
    }
    headingRef.current?.focus()
  }

  const handleDeleteEverything = async () => {
    setConfirming(null)
    let documentsError: string | null = null
    let historyError: string | null = null
    try {
      await deleteAllDocuments()
      await deleteAllStoredFiles()
      for (const doc of documents) {
        removeDocument(doc.id)
        forgetSessionFile(doc.id)
      }
    } catch (err) {
      documentsError = errorText(err)
    }
    try {
      await deleteAllHistory()
    } catch (err) {
      historyError = errorText(err)
    }
    if (!documentsError && !historyError) {
      setMessage({ variant: 'success', text: 'Deleted all documents, their kept PDFs and chat history. The downloaded AI models stay cached.' })
    } else {
      setMessage({
        variant: 'error',
        text: [
          documentsError ? `Documents couldn't be deleted: ${documentsError}` : 'Documents deleted.',
          historyError ? `Chat history couldn't be deleted: ${historyError}` : 'Chat history deleted.',
        ].join(' '),
      })
    }
    headingRef.current?.focus()
  }

  const confirmRow = (text: string, onConfirm: () => void) => (
    <div role="group" aria-label="Confirm delete" className="rounded-sm border border-line p-3 text-sm">
      <p>{text}</p>
      <div className="mt-2 flex gap-2">
        <Button variant="destructive" autoFocus onClick={onConfirm}>
          Delete
        </Button>
        <Button variant="secondary" onClick={() => setConfirming(null)}>
          Cancel
        </Button>
      </div>
    </div>
  )

  return (
    <div className="space-y-2">
      <p id="your-data-heading" ref={headingRef} tabIndex={-1} className="text-sm font-medium text-fg focus:outline-none focus-visible:outline-2 focus-visible:outline-accent">
        Your data
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={conversations.length === 0}
          onClick={() => {
            setConfirming('history')
            setMessage(null)
          }}
        >
          Delete all chat history
        </Button>
        <Button
          variant="secondary"
          className="text-danger"
          disabled={documentsBusy || (documents.length === 0 && conversations.length === 0)}
          onClick={() => {
            setConfirming('everything')
            setMessage(null)
          }}
        >
          Delete everything
        </Button>
      </div>
      {confirming === 'history' && confirmRow('Delete every saved conversation permanently?', () => void handleDeleteHistory())}
      {confirming === 'everything' &&
        confirmRow('Delete all documents and chat history permanently? The downloaded AI models stay cached.', () => void handleDeleteEverything())}
      {message && <StatusBanner variant={message.variant}>{message.text}</StatusBanner>}
    </div>
  )
}
