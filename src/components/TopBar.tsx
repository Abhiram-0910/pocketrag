import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { DownloadSimple, FileText, GearSix, Printer, SidebarSimple } from '@phosphor-icons/react'
import { useChatStore } from '../store/chatStore'
import { useUiStore } from '../store/uiStore'
import type { AskFlow } from './useAskFlow'
import { IconButton } from './ui/Button'
import { MenuItem, Popover } from './ui/Popover'

/** The open conversation's title: a button that turns into an input to rename it. */
function ConversationTitle() {
  const conversation = useChatStore((s) => s.conversations.find((c) => c.id === s.activeConversationId) ?? null)
  const rename = useChatStore((s) => s.renameConversation)
  const [draft, setDraft] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (draft !== null) inputRef.current?.select()
  }, [draft !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!conversation) return <span className="truncate text-sm text-muted">New chat</span>
  const finish = (save: boolean) => {
    const title = draft?.trim()
    setDraft(null)
    if (save && title && title !== conversation.title) void rename(conversation.id, title)
    requestAnimationFrame(() => buttonRef.current?.focus())
  }
  return draft !== null ? (
    <input
      ref={inputRef}
      value={draft}
      maxLength={120}
      aria-label="Conversation title"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true)
        if (e.key === 'Escape') {
          e.preventDefault()
          finish(false)
        }
      }}
      className="h-8 w-full max-w-md min-w-0 rounded-sm border border-line-strong bg-surface px-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-accent"
    />
  ) : (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => setDraft(conversation.title)}
      title="Rename this conversation"
      aria-label={`Conversation title: ${conversation.title}. Rename`}
      className="h-8 min-w-0 max-w-md cursor-text truncate rounded-sm px-2 text-left text-sm font-medium text-fg hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent"
    >
      {conversation.title}
    </button>
  )
}

const WIDE = '(min-width: 1024px)'
const subscribeWide = (cb: () => void) => {
  const mq = window.matchMedia(WIDE)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const isWide = () => window.matchMedia(WIDE).matches

/** App name, the conversation title, Export and Settings. */
export function TopBar({ f }: { f: AskFlow }) {
  const { sidebarCollapsed, setSidebarCollapsed, drawerOpen, setDrawerOpen, setSettingsOpen } = useUiStore()
  const wide = useSyncExternalStore(subscribeWide, isWide, () => true)
  // One button: collapses the column on wide screens, opens the drawer on narrow ones.
  const open = wide ? !sidebarCollapsed : drawerOpen
  const toggleSidebar = () => (wide ? setSidebarCollapsed(!sidebarCollapsed) : setDrawerOpen(!drawerOpen))
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-canvas px-2 sm:px-3">
      <IconButton label={open ? 'Hide sidebar' : 'Show sidebar'} aria-expanded={open} onClick={toggleSidebar}>
        <SidebarSimple className="size-[18px]" aria-hidden="true" />
      </IconButton>
      <h1 className="sr-only shrink-0 text-sm font-semibold tracking-tight text-fg sm:not-sr-only">PocketRAG</h1>
      <span aria-hidden="true" className="hidden text-line-strong sm:inline">
        /
      </span>
      <div className="flex min-w-0 flex-1 items-center">
        <ConversationTitle />
      </div>
      <span role="status" className="text-xs text-muted" data-export-status>
        {f.exporting ? 'Preparing…' : ''}
      </span>
      <Popover
        role="menu"
        label="Export this conversation"
        align="end"
        panelClassName="w-64"
        trigger={(props) => (
          <IconButton label="Export" disabled={f.path.length === 0 || f.exporting} className="w-auto gap-1.5 px-2 pointer-coarse:w-auto" {...props}>
            <DownloadSimple className="size-[18px]" aria-hidden="true" />
            <span className="hidden text-sm sm:inline">Export</span>
          </IconButton>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              onSelect={() => {
                close()
                void f.runExport('print')
              }}
            >
              <Printer className="size-4" aria-hidden="true" />
              Print or save as PDF
            </MenuItem>
            <MenuItem
              onSelect={() => {
                close()
                void f.runExport('markdown')
              }}
            >
              <FileText className="size-4" aria-hidden="true" />
              Download as Markdown
            </MenuItem>
          </>
        )}
      </Popover>
      <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
        <GearSix className="size-[18px]" aria-hidden="true" />
      </IconButton>
    </header>
  )
}
