import { create } from 'zustand'
import type { Citation } from '../lib/historyDb'

/** A page opened in the source panel: from a citation ("Doc N, page P") or a unit crop. */
export interface CitationTarget {
  // The answer's "Doc N" label; absent when opened from a unit crop of a turn with no answer.
  label?: number
  documentId: string
  page: number
  // The turn's citations on this page: the passages to highlight.
  citations: Citation[]
}

export type SourceTab = 'sources' | 'page' | 'text'

export interface SourceView {
  turnId: string
  tab: SourceTab
  // The page shown on the Page and Text tabs; absent until one is picked from Sources.
  target: CitationTarget | null
}

/** Layout state shared by the shell's panes (v1.9). Session-only: nothing here persists. */
interface UiState {
  // ≥1024px: the sidebar column is collapsed. Below that: the drawer is open.
  sidebarCollapsed: boolean
  drawerOpen: boolean
  settingsOpen: boolean
  source: SourceView | null
  // What had focus when the source panel opened: focus goes back there when it closes.
  sourceOpener: HTMLElement | null
  setSidebarCollapsed: (collapsed: boolean) => void
  setDrawerOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
  openSource: (view: SourceView) => void
  setSourceTab: (tab: SourceTab) => void
  setSourceTarget: (target: CitationTarget) => void
  closeSource: () => void
}

export const useUiStore = create<UiState>((set, get) => ({
  sidebarCollapsed: false,
  drawerOpen: false,
  settingsOpen: false,
  source: null,
  sourceOpener: null,
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  openSource: (view) =>
    set((s) => ({
      source: view,
      // Keep the first opener while the panel stays open (moving between pages inside it).
      sourceOpener: s.source ? s.sourceOpener : document.activeElement instanceof HTMLElement ? document.activeElement : null,
    })),
  setSourceTab: (tab) => set((s) => (s.source ? { source: { ...s.source, tab } } : {})),
  setSourceTarget: (target) => set((s) => (s.source ? { source: { ...s.source, target, tab: 'page' } } : {})),
  closeSource: () => {
    const opener = get().sourceOpener
    set({ source: null, sourceOpener: null })
    // Never drop focus to <body>: back to the citation or button that opened the panel.
    if (opener?.isConnected) requestAnimationFrame(() => opener.focus())
  },
}))
