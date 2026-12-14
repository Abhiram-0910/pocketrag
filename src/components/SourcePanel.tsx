import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowSquareOut, CaretLeft, CaretRight, X } from '@phosphor-icons/react'
import { getChunksByIds, type ChunkRecord } from '../lib/db'
import { isDiagramLikely } from '../lib/diagramHeuristic'
import { citedPages } from '../lib/figures'
import type { TurnRecord } from '../lib/historyDb'
import { unitPages } from '../lib/pageStructure'
import { sourcePageLabel } from '../lib/labels'
import { renderVerifyPage, type VerifyView } from '../lib/pageView'
import { getSessionFile, sessionFilesVersion, subscribeSessionFiles } from '../lib/sessionFiles'
import { answerFor } from '../store/chatStore'
import { useDocumentStore } from '../store/documentStore'
import { useUiStore, type CitationTarget, type SourceTab } from '../store/uiStore'
import { BitmapCanvas, ChooseFileAgain } from './PageImages'
import { UnitText } from './UnitView'
import { useTurnSources, type LoadedSources } from './turnSources'
import type { AskFlow } from './useAskFlow'
import { IconButton } from './ui/Button'

const STATUS_COPY: Record<VerifyView['status'], string> = {
  highlight: 'The cited passage is highlighted.',
  scan: "This page is a scan, so the passage can't be highlighted. The page is shown as it is.",
  note: "Notes are photos or scans, so the passage can't be highlighted. Your note is shown as it is.",
  'not-found': "Couldn't find the passage on this page, so nothing is highlighted.",
}

/** The turn's cited pages in reading order (by Doc label, then page), each with its citations:
 * the passages found, and pages only the answer names (a unit is sent whole, so it can cite a
 * page no passage starts on). */
function citedTargets(turn: TurnRecord, answer: string | null): CitationTarget[] {
  const seen = new Map<string, CitationTarget>()
  const at = (documentId: string, page: number) => {
    const key = `${documentId}:${page}`
    const t = seen.get(key) ?? { label: turn.docLabels.find((d) => d.documentId === documentId)?.label, documentId, page, citations: [] }
    seen.set(key, t)
    return t
  }
  for (const c of turn.citations) at(c.documentId, c.page).citations.push(c)
  for (const { documentId, page } of citedPages(answer ?? '', turn.docLabels)) at(documentId, page)
  return [...seen.values()].sort((a, b) => (a.label ?? 99) - (b.label ?? 99) || a.documentId.localeCompare(b.documentId) || a.page - b.page)
}

/** The page from the user's own file, the cited passages highlighted (pdf.js text positions). */
function PageView({ target, fileName, note, fallback }: { target: CitationTarget; fileName: string; note: boolean; fallback: string[] }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const version = useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const file = getSessionFile(target.documentId)
  const [passages, setPassages] = useState<{ key: CitationTarget; chunks: ChunkRecord[] } | null>(null)
  const [view, setView] = useState<{ key: string; result: VerifyView | 'error' } | null>(null)
  const viewKey = `${target.documentId}:${target.page}:${version}`

  useEffect(() => {
    let cancelled = false
    getChunksByIds(target.citations.map((c) => c.chunkId))
      .then((chunks) => !cancelled && setPassages({ key: target, chunks }))
      .catch(() => !cancelled && setPassages({ key: target, chunks: [] }))
    return () => {
      cancelled = true
    }
  }, [target])
  const chunks = passages?.key === target ? passages.chunks : null

  useEffect(() => {
    if (!file || chunks === null) return
    let cancelled = false
    // v1.9: a unit page the answer cited without a stored citation window there (units are sent
    // whole since v1.7): highlight the unit's own text on that page, found by text search.
    const passages = chunks.length > 0 ? chunks.map((c) => ({ text: c.text, itemRange: c.itemRange })) : fallback.map((text) => ({ text }))
    renderVerifyPage(file, target.page, { note, passages })
      .then((result) => {
        if (cancelled) result.bitmap.close()
        else setView({ key: viewKey, result })
      })
      .catch(() => !cancelled && setView({ key: viewKey, result: 'error' }))
    return () => {
      cancelled = true
    }
  }, [file, chunks, target.page, note, viewKey, fallback])

  // Release the page image when it's replaced or the panel closes.
  useEffect(() => () => (view && view.result !== 'error' ? view.result.bitmap.close() : undefined), [view])
  const result = view?.key === viewKey ? view.result : null

  // Bring the first highlight into view once the page is drawn.
  useEffect(() => {
    const box = scrollRef.current
    const canvas = box?.querySelector('canvas')
    if (!box || !canvas || !result || result === 'error' || result.highlightTop === null) return
    box.scrollTop = Math.max(0, canvas.offsetTop + result.highlightTop * canvas.clientHeight - 48)
  }, [result])

  const labels = useDocumentStore((s) => s.documents.find((d) => d.id === target.documentId)?.pageLabels)
  return (
    <div ref={scrollRef} tabIndex={0} aria-label="Cited page" className="min-h-0 flex-1 overflow-y-auto p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
      {result && result !== 'error' && (target.citations.length > 0 || fallback.length > 0 || result.status === 'scan' || result.status === 'note') && (
        <p className="mb-3 text-xs text-muted" data-verify-status={result.status}>
          {STATUS_COPY[result.status]}
        </p>
      )}
      {!file ? (
        <p className="text-sm text-muted">
          This PDF isn&apos;t open in this tab or kept on this device, so the page can&apos;t be shown. The Text tab has the passage.{' '}
          <ChooseFileAgain documentId={target.documentId} fileName={fileName} note={note} />
        </p>
      ) : result === null ? (
        <p className="text-sm text-muted" role="status">
          Drawing the page…
        </p>
      ) : result === 'error' ? (
        <p className="text-sm text-muted">Couldn&apos;t show this page.</p>
      ) : (
        <BitmapCanvas
          bitmap={result.bitmap}
          label={`${sourcePageLabel(target.page, labels)} of ${fileName}${result.status === 'highlight' ? ', with the cited passage highlighted' : ''}`}
          className="w-full rounded-sm border border-line bg-white"
        />
      )}
    </div>
  )
}

/** The passages this turn cited on the page, as text (what search and the model read). */
function TextView({ target, fallback }: { target: CitationTarget; fallback: string[] }) {
  const [chunks, setChunks] = useState<{ key: CitationTarget; list: ChunkRecord[] } | null>(null)
  useEffect(() => {
    let cancelled = false
    getChunksByIds(target.citations.map((c) => c.chunkId))
      .then((list) => !cancelled && setChunks({ key: target, list }))
      .catch(() => !cancelled && setChunks({ key: target, list: [] }))
    return () => {
      cancelled = true
    }
  }, [target])
  const list = chunks?.key === target ? chunks.list : null
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      {list === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : list.length === 0 && fallback.length > 0 ? (
        <>
          <p className="mb-2 text-xs font-medium text-muted">The matching part of your notes on this page</p>
          {fallback.map((text, i) => (
            <blockquote key={i} className="mb-3 border-l-2 border-accent pl-3 text-sm leading-relaxed break-words whitespace-pre-wrap text-fg">
              {text}
            </blockquote>
          ))}
        </>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted">No passage from this page was sent with the answer.</p>
      ) : (
        <>
          <p className="mb-2 text-xs font-medium text-muted">Cited passage{list.length > 1 ? 's' : ''}</p>
          {list.map((c) => (
            <blockquote key={c.id} className="mb-3 border-l-2 border-accent pl-3 text-sm leading-relaxed break-words whitespace-pre-wrap text-fg">
              {c.text}
            </blockquote>
          ))}
        </>
      )}
    </div>
  )
}

/** Every passage and unit the turn drew on; each opens its page. */
function SourcesList({ f, turn, sources }: { f: AskFlow; turn: TurnRecord; sources: LoadedSources | null }) {
  const setSourceTarget = useUiStore((s) => s.setSourceTarget)
  const open = (documentId: string, page: number) =>
    setSourceTarget({
      label: turn.docLabels.find((d) => d.documentId === documentId)?.label,
      documentId,
      page,
      citations: turn.citations.filter((c) => c.documentId === documentId && c.page === page),
    })
  if (!sources) return <p className="p-4 text-sm text-muted">Loading…</p>
  if (sources.chunks.length === 0) return <p className="p-4 text-sm text-muted">No passages found.</p>
  const labels = (id: string) => useDocumentStore.getState().documents.find((d) => d.id === id)?.pageLabels
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <ul className="divide-y divide-line">
        {sources.chunks.map(({ chunk, score }) => {
          const unit = sources.units?.hits.find((h) => h.chunk.id === chunk.id)?.unit
          const docLabel = turn.docLabels.find((d) => d.documentId === chunk.documentId)?.label
          return (
            <li key={chunk.id} className="p-4 text-sm" data-source-unit={unit?.id}>
              <p className="text-xs text-muted">
                {docLabel !== undefined && <span className="font-medium text-fg">Doc {docLabel} · </span>}
                {f.titleFor(chunk.documentId)}
                {f.sourceFor(chunk.documentId) === 'note' && ' · notes (OCR)'} · {unit ? unitPages(unit) : sourcePageLabel(chunk.page, labels(chunk.documentId))} · score{' '}
                <span className="tabular-nums">{score.toFixed(3)}</span>
                {unit?.kind === 'toc' && ' · table of contents'}
                {!unit && isDiagramLikely(chunk) && ' · may contain a diagram'}
              </p>
              {unit ? (
                <>
                  <p className="mt-1 font-medium break-words text-fg">{unit.title}</p>
                  <UnitText unit={unit} />
                </>
              ) : (
                <p className="mt-1 line-clamp-6 break-words whitespace-pre-wrap text-fg">{chunk.text}</p>
              )}
              <button
                type="button"
                onClick={() => open(chunk.documentId, unit?.startPage ?? chunk.page)}
                className="mt-2 inline-flex h-8 cursor-pointer items-center gap-1 rounded-sm px-2 text-xs font-medium text-accent hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ArrowSquareOut className="size-3.5" aria-hidden="true" />
                Open page
              </button>
            </li>
          )
        })}
      </ul>
      {!sources.complete && <p className="p-4 text-xs text-muted">Some sources came from a document that has since been deleted.</p>}
    </div>
  )
}

const TABS: { id: SourceTab; label: string }[] = [
  { id: 'page', label: 'Page' },
  { id: 'text', label: 'Text' },
  { id: 'sources', label: 'Sources' },
]

/**
 * v1.9 source panel (replaces the v1.4 modal): the cited page with its passage highlighted,
 * previous/next cited page, the passage as text, and the turn's sources. ≥1280: a column
 * beside the thread; 768–1279: over the thread's right side; <768: a bottom sheet (≤85dvh).
 * Esc closes it and focus returns to what opened it.
 */
export function SourcePanel({ f }: { f: AskFlow }) {
  const source = useUiStore((s) => s.source)
  const { closeSource, setSourceTab, setSourceTarget } = useUiStore()
  const turn = source ? (f.turns.find((t) => t.id === source.turnId) ?? null) : null
  const isLeaf = turn !== null && turn.id === f.leaf?.id
  const sources = useTurnSources(turn, true, isLeaf && f.leafSources ? { chunks: f.leafSources.chunks, complete: f.leafSources.complete, units: f.leafUnits } : null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const documents = useDocumentStore((s) => s.documents)

  // A turn that's gone (conversation switched or deleted) closes the panel.
  useEffect(() => {
    if (source && !turn) closeSource()
  }, [source, turn, closeSource])

  const open = source !== null && turn !== null
  useEffect(() => {
    if (!open) return
    headingRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || useUiStore.getState().settingsOpen) return
      e.preventDefault()
      closeSource()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, closeSource])

  const answer = turn ? answerFor({ groundedSession: f.groundedSession }, turn) : null
  const targets = useMemo(() => (turn ? citedTargets(turn, answer) : []), [turn, answer])
  // The text of the turn's units on the open page (for a cited unit page without a citation window).
  const target0 = source?.target ?? null
  const fallback = useMemo(() => {
    if (!target0 || !sources?.units) return []
    const units = [...sources.units.hits.flatMap((h) => (h.unit ? [h.unit] : [])), ...sources.units.linked.values()]
    return [...new Set(units.filter((u) => u.documentId === target0.documentId).flatMap((u) => u.parts.filter((p) => p.page === target0.page).map((p) => p.text)))]
  }, [target0, sources])
  if (!open || !source || !turn) return null
  const target = source.target
  const at = target ? targets.findIndex((t) => t.documentId === target.documentId && t.page === target.page) : -1
  const doc = target ? documents.find((d) => d.id === target.documentId) : undefined
  const fileName = target ? f.titleFor(target.documentId) : ''
  const tab = target ? source.tab : 'sources'

  return (
    <>
      <div aria-hidden="true" className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={closeSource} />
      <aside
        aria-labelledby="source-panel-title"
        data-source-panel
        className="fixed inset-x-0 bottom-0 z-40 flex max-h-[85dvh] flex-col rounded-t-lg border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-2xl md:inset-x-auto md:top-12 md:right-0 md:max-h-none md:w-[420px] md:rounded-none md:border-t-0 md:border-l md:pb-0 md:shadow-xl xl:static xl:z-auto xl:shadow-none"
      >
        <div aria-hidden="true" className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-strong md:hidden" />
        <div className="flex items-start gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 id="source-panel-title" ref={headingRef} tabIndex={-1} className="truncate text-sm font-semibold text-fg focus:outline-none">
              {target ? `${target.label !== undefined ? `Doc ${target.label} · ` : ''}${fileName}` : 'Sources'}
            </h2>
            {target && <p className="text-xs tabular-nums text-muted">{sourcePageLabel(target.page, doc?.pageLabels)}</p>}
          </div>
          {target && targets.length > 1 && (
            <div className="flex items-center" role="group" aria-label="Cited pages">
              <IconButton label="Previous cited page" disabled={at <= 0} onClick={() => at > 0 && setSourceTarget(targets[at - 1])}>
                <CaretLeft className="size-4" aria-hidden="true" />
              </IconButton>
              <span className="min-w-10 text-center text-xs tabular-nums text-muted">{at >= 0 ? `${at + 1}/${targets.length}` : `–/${targets.length}`}</span>
              <IconButton
                label="Next cited page"
                disabled={at >= targets.length - 1}
                onClick={() => at < targets.length - 1 && setSourceTarget(targets[at + 1])}
              >
                <CaretRight className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
          )}
          <IconButton label="Close" onClick={closeSource}>
            <X className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
        <div role="tablist" aria-label="Source view" className="flex gap-1 border-b border-line px-3">
          {TABS.filter((t) => t.id === 'sources' || target).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls="source-panel-body"
              onClick={() => setSourceTab(t.id)}
              className="-mb-px cursor-pointer border-b-2 border-transparent px-2.5 py-2 text-xs font-medium text-muted hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-selected:border-accent aria-selected:text-fg"
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id="source-panel-body" role="tabpanel" className="flex min-h-0 flex-1 flex-col">
          {tab === 'page' && target && <PageView key={`${target.documentId}:${target.page}`} target={target} fileName={fileName} note={doc?.source === 'note'} fallback={fallback} />}
          {tab === 'text' && target && <TextView target={target} fallback={fallback} />}
          {tab === 'sources' && <SourcesList f={f} turn={turn} sources={sources} />}
        </div>
      </aside>
    </>
  )
}
