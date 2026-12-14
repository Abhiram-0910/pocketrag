import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { ByokPanel, type ByokPanelHandle } from './components/ByokPanel'
import { LandingPage } from './components/LandingPage'
import { TopBar } from './components/TopBar'
import { Sidebar } from './components/Sidebar'
import { ChatThread, ThreadLiveRegions, ThreadScroller } from './components/ChatThread'
import { Composer } from './components/Composer'
import { SettingsDrawer } from './components/SettingsDrawer'
import { SourcePanel } from './components/SourcePanel'
import { useAskFlow } from './components/useAskFlow'
import type { FailureAction } from './lib/apiError'
import { useUiStore } from './store/uiStore'
import { PrintView } from './components/PrintView'
import { PrivacyPage } from './components/PrivacyPage'
import { REPO_URL } from './lib/privacyFacts'
import { getAllDocuments } from './lib/db'
import { isCurrentModel, reindexOutdated } from './lib/reindex'
import { startReextraction } from './lib/reextract'
import { storedFileSizes } from './lib/fileStore'
import type { KeyConfig } from './lib/answerRequest'
import { getHasVisitedApp, setHasVisitedApp } from './lib/landingVisitSetting'
import { useChatStore } from './store/chatStore'
import { useDocumentStore } from './store/documentStore'

// #privacy and its in-page anchors (#privacy-…) show the privacy + terms view.
const isPrivacyHash = () => window.location.hash.startsWith('#privacy')

const FOOTER_LINK = 'underline underline-offset-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

function Footer() {
  return (
    <footer className="border-t border-line pt-4 text-xs text-muted">
      <ul className="flex flex-wrap gap-x-4 gap-y-2">
        <li>
          <a className={FOOTER_LINK} href="#privacy">
            Privacy
          </a>
        </li>
        <li>
          <a className={FOOTER_LINK} href={REPO_URL} rel="noopener noreferrer" target="_blank">
            GitHub
          </a>
        </li>
      </ul>
    </footer>
  )
}

function App() {
  const restoreDocuments = useDocumentStore((s) => s.restoreDocuments)
  const restoreHistory = useChatStore((s) => s.restore)
  const restored = useRef(false)
  // Matches ByokPanel's default (unchecked) state — the shared key until the user
  // opts into BYOK and completes key entry.
  const [keyConfig, setKeyConfig] = useState<KeyConfig | null>({ keySource: 'shared' })
  // The key and chosen model live only in ByokPanel's local state (never shared state), so
  // QueryPanel's answer-failure actions reach them through this handle.
  const byokPanel = useRef<ByokPanelHandle>(null)
  const [modelSlot, setModelSlot] = useState<HTMLElement | null>(null)
  // Milestone 14: computed synchronously from localStorage at mount — zero flash, no
  // async race against the IndexedDB restore below. A returning visitor must have set
  // this flag on an earlier visit to have gotten anywhere at all, so they skip landing
  // deterministically. See landingVisitSetting.ts's doc comment for the accepted
  // edge-case trade-off (cleared localStorage but real IndexedDB documents still
  // present — shows landing once more, harmlessly, then never again).
  const [view, setView] = useState<'landing' | 'app'>(() => (getHasVisitedApp() ? 'app' : 'landing'))
  const [privacyOpen, setPrivacyOpen] = useState(isPrivacyHash)
  useEffect(() => {
    const onHashChange = () => setPrivacyOpen(isPrivacyHash())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  // Restore the document list from IndexedDB on load — persisted docs are fully embedded,
  // so they come back as `ready` (or `reindexing`, when their vectors are from an older model). We land on the list and select nothing (multi-document
  // is the model now; auto-opening one would undermine it). Ref-guarded so StrictMode's
  // double-invoke runs it once; restoreDocuments merges by id so it can't clobber a doc
  // dropped in the same instant.
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    getAllDocuments()
      .then((docs) => {
        restoreDocuments(
          docs.map((doc) => ({
            id: doc.id,
            fileName: doc.fileName,
            // Vectors from an older embedding model are re-embedded first (reindex.ts).
            status: isCurrentModel(doc) ? 'ready' : 'reindexing',
            error: null,
            embedProgress: null,
            chunkCount: doc.chunkCount,
            // Older records predate this field — see db.ts's DocumentRecord.source.
            source: doc.source ?? 'document',
            lowConfidencePages: doc.lowConfidencePages,
            structure: doc.structure,
            pageLabels: doc.pageLabels,
          })),
        )
        // Then text from before the v1.5 maths rebuild is re-read once its PDF is available.
        void reindexOutdated(docs).then(() => startReextraction(docs))
        // Which documents have their PDF kept on this device (v1.5).
        storedFileSizes()
          .then((sizes) => {
            const { updateDocument } = useDocumentStore.getState()
            for (const doc of docs) {
              if ((doc.source ?? 'document') !== 'document') continue
              const bytes = sizes.get(doc.id)
              updateDocument(doc.id, { pdf: bytes !== undefined ? { kept: true, bytes } : { kept: false, reason: 'removed' } })
            }
          })
          .catch(() => {})
      })
      .catch(() => {})
      .finally(() => useDocumentStore.setState({ restored: true }))
    // Chat history: lists conversations and opens the most recent one. Nothing is
    // focused — restoring must not move the user's focus. A failure shows the storage
    // banner (chatStore.storage), never a crash.
    void restoreHistory()
  }, [restoreDocuments, restoreHistory])

  // The app stays mounted (hidden) under the privacy view, so an in-memory key and the
  // open conversation survive a visit to it.
  const privacy = privacyOpen && (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-8">
      <main>
        <PrivacyPage />
      </main>
    </div>
  )

  if (view === 'landing') {
    return (
      privacy || (
        <div className="mx-auto max-w-4xl px-4 py-8 sm:px-8">
          <main>
            <LandingPage
              onGetStarted={() => {
                setHasVisitedApp()
                setView('app')
              }}
            />
          </main>
          <Footer />
        </div>
      )
    )
  }

  return (
    <>
      {privacy}
      <AppShell hidden={privacyOpen} keyConfig={keyConfig} byok={<ByokPanel ref={byokPanel} onChange={setKeyConfig} modelSlot={modelSlot} />} byokPanel={byokPanel} modelSlotRef={setModelSlot} />
    </>
  )
}

/**
 * v1.9 three-pane shell: top bar; sidebar (conversations, documents); the thread, centred, with
 * the composer pinned under it; the source panel on the right. ≥1280: sidebar 280px and
 * panel 420px side by side. 1024–1279: the panel overlays the thread. <1024: the sidebar is
 * a drawer; <768: the panel is a bottom sheet. Settings is a drawer that stays mounted (the
 * API key lives only in ByokPanel's state).
 */
function AppShell({
  hidden,
  keyConfig,
  byok,
  byokPanel,
  modelSlotRef,
}: {
  hidden: boolean
  keyConfig: KeyConfig | null
  byok: ReactNode
  byokPanel: RefObject<ByokPanelHandle | null>
  modelSlotRef: (el: HTMLElement | null) => void
}) {
  const f = useAskFlow(keyConfig)
  const onFailureAction = (action: FailureAction) => {
    // Key, model and own-key actions live in the API key section of Settings.
    flushSync(() => useUiStore.getState().setSettingsOpen(true))
    byokPanel.current?.handleFailureAction(action)
  }
  return (
    <>
      <div hidden={hidden} className={`flex h-dvh flex-col overflow-hidden bg-canvas text-fg ${f.printData ? 'print:hidden' : ''}`}>
        <TopBar f={f} />
        <div className="relative flex min-h-0 flex-1">
          <Sidebar />
          <main aria-label="Conversation" className="flex min-w-0 flex-1 flex-col">
            <ThreadScroller f={f}>
              <ThreadLiveRegions f={f} />
              <ChatThread f={f} onFailureAction={onFailureAction} />
            </ThreadScroller>
            <div className="shrink-0 bg-canvas pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <div className="mx-auto w-full max-w-[720px] px-4 sm:px-6">
                <Composer f={f} />
              </div>
            </div>
          </main>
          <SourcePanel f={f} />
        </div>
        <SettingsDrawer f={f} byok={byok} modelSlotRef={modelSlotRef} />
      </div>
      {f.printData && <PrintView data={f.printData} onDone={f.endPrint} />}
    </>
  )
}

export default App
