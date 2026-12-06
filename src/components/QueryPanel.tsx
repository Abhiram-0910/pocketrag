import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { embedQuery, rerankChunks } from '../lib/embeddingClient'
import { getAllChunks, getChunksByIds, getChunksForDocument, getUnitsByIds, type ChunkRecord, type UnitRecord } from '../lib/db'
import { partnerOf, rankWithUnits, resolveUnits, unitPassages, wholeUnitPassages, MAX_PASSAGES, type UnitContext } from '../lib/units'
import { MatchedUnit, UnitText } from './UnitView'
import { unitPages } from '../lib/pageStructure'
import { hybridRankChunks, type ScoredChunk } from '../lib/retrieval'
import { type RerankScore } from '../lib/reranker'
import { shouldRerank } from '../lib/searchModels'
import { buildIdf, exampleForRequest, findInstantUnit, findSourceMatch, isUnitMethod, type SourceMatch } from '../lib/sourceMatch'
import { analyseAnswer, assignDocLabels, labelledPlainText, neutralizePassage, splitAnswer, STATUS_TEXT, turnStatusText, type ClassifyContext } from '../lib/provenance'
import { getAiFill, getVerifyBook, setAiFill, setVerifyBook } from '../lib/answerSettings'
import { bookValue, disagrees, modelValue } from '../lib/verify'
import type { RerankCandidate } from '../workers/embedding.types'
import { STREAM_CUT_MESSAGE, attemptAnswer, canStream, fetchAnswerFromWorker, type ImageAttachment, type KeyConfig } from '../lib/answerRequest'
import { buildRetrievalQuery, pathTo, previousQuestionFor, siblingPosition } from '../lib/conversation'
import { isDiagramLikely } from '../lib/diagramHeuristic'
import { getDiagramImagesEnabled, setDiagramImagesEnabled } from '../lib/diagramImageSetting'
import { getWebSearchEnabled, setWebSearchEnabled } from '../lib/webSearchSetting'
import { getDeviceOnly, setDeviceOnly } from '../lib/deviceOnlySetting'
import { renderPageToImage } from '../lib/pageRender'
import { sanitizeGroundingHtml } from '../lib/sanitizeHtml'
import { WebSources } from './WebSources'
import { buildConversationPdf, type ExportSource } from '../lib/pdfExport'
import { canRunQuery } from '../lib/queryScope'
import { classify, classifyEmbeddingError, type TaxonomyResult } from '../lib/errorTaxonomy'
import { failureAction, type FailureAction } from '../lib/apiError'
import { formatClock, formatRemaining, retryCopy, retryTimingFor, type RetryTiming } from '../lib/retryTiming'
import { useRetryCountdown } from './useRetryCountdown'
import { getSessionFile } from '../lib/sessionFiles'
import type { TurnRecord } from '../lib/historyDb'
import { useDocumentStore } from '../store/documentStore'
import { answerFor, useChatStore, type HistoryStorageState, type TurnKey, type TurnRequestContext } from '../store/chatStore'
import { SessionReceipts, TurnReceipt } from './Receipts'
import { AnswerParagraphs, TurnAnswer } from './TurnAnswer'
import { AnswerFigures } from './PageImages'
import { figureCaption, useAnswerFigures } from './useAnswerFigures'
import { CitationDialog, type CitationTarget } from './CitationDialog'
import { SourceExample } from './SourceExample'
import { TurnControls } from './TurnControls'
import { AnswerProgress } from './AnswerProgress'
import { PROVIDER_LABELS } from '../lib/models'
import { formatBytes } from '../lib/receipts'
import { StatusBanner } from './ui/StatusBanner'
import { Button } from './ui/Button'

const TOP_K = 3
// Wider candidate pool handed to the cross-encoder reranker — hybrid search narrows
// the full chunk pool down to this many first, then reranking narrows it to TOP_K.
const RERANK_POOL_SIZE = 15
const ANSWER_TIMEOUT_MS = 60_000

// ConversationList's "New conversation" focuses the question input through this id.
export const QUESTION_INPUT_ID = 'question-input'

interface QueryPanelProps {
  keyConfig: KeyConfig | null
  // Answer-failure actions that act on the BYOK panel (check key, choose model, use own
  // key); 'retry' is handled here.
  onFailureAction?: (action: FailureAction) => void
}

const FAILURE_ACTION_LABELS: Record<FailureAction, string> = {
  'check-key': 'Check your key',
  'use-own-key': 'Use your own key',
  'choose-model': 'Choose another model',
  retry: 'Try again',
}

const STORAGE_COPY: Record<Exclude<HistoryStorageState, 'ok'>, { variant: 'warning' | 'info'; text: string }> = {
  unavailable: {
    variant: 'warning',
    text: "Chat history can't be saved in this browser right now. This conversation still works, but won't be here after a reload.",
  },
  quota: {
    variant: 'warning',
    text: "This site's storage in your browser is full, so this conversation isn't being saved. Delete old conversations or documents to make room.",
  },
  blocked: {
    variant: 'info',
    text: "Close other PocketRAG tabs to finish updating. Another tab is running an older version; your documents and history wait until it's closed.",
  },
  outdated: {
    variant: 'info',
    text: 'A newer version of PocketRAG opened in another tab. Reload this tab to keep saving history.',
  },
}


// The answer request goes out with whichever key is active now.
function turnKeyFor(keyConfig: KeyConfig): TurnKey {
  return keyConfig.keySource === 'own'
    ? { tier: 'own', provider: keyConfig.provider, model: keyConfig.model }
    : { tier: 'shared', provider: 'gemini', model: null }
}

/** Banner text for a stored failure. A turn restored from an earlier session shows the
 * Worker's stored message as-is — no "Resets at" time, which would be stale by now. */
function storedFailureBanner(turn: TurnRecord, restored: boolean): TaxonomyResult & { action: FailureAction | null } {
  const f = turn.failure
  if (!f) return { type: 'unknown', severity: 'warning', message: 'This answer failed.', action: null }
  const classified = classify({ message: f.message, status: f.httpStatus, resetAt: restored ? undefined : f.resetAt })
  return { ...classified, action: failureAction(f.code, f.source) }
}

/**
 * Promise wrapper around the callback-based rerankChunks, for this one call site.
 * `onProgress` only ever fires on a cold model load (subsequent queries reuse the
 * already-loaded model and skip straight to the result) — surfaced in the UI so a
 * slow-connection first-time download doesn't read as a silent hang, matching
 * DocumentList's existing "Downloading model — N%" treatment for the embedding model.
 */
function rerankChunksAsync(
  question: string,
  candidates: RerankCandidate[],
  onProgress: (progress: { percent: number; loaded?: number; total?: number }) => void,
): Promise<RerankScore[]> {
  return new Promise((resolve, reject) => {
    rerankChunks(question, candidates, {
      onBackend: () => {},
      onModelProgress: ({ percent, loaded, total }) => onProgress({ percent, loaded, total }),
      onModelReady: () => {},
      onRerankResult: (msg) => resolve(msg.scores),
      onError: (msg) => reject(new Error(classifyEmbeddingError(msg).message)),
    })
  })
}

// Session-only UI state below is keyed by turn id, so it only shows while that turn is
// the open conversation's leaf — switching conversations hides it without a reset.
interface TurnSources {
  turnId: string
  chunks: ScoredChunk<ChunkRecord>[]
  // False when a restored turn cites a chunk that's since been deleted — retry is then
  // replaced by "Ask again", since the same request can't be rebuilt.
  complete: boolean
}

export function QueryPanel({ keyConfig, onFailureAction }: QueryPanelProps) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [awaitingAnswer, setAwaitingAnswer] = useState(false)
  const queryInputRef = useRef<HTMLInputElement>(null)
  // Focus target after a retry when the question input can't take focus (disabled — e.g.
  // a restored conversation with no document selected): never leave focus on <body>.
  const answerAreaRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState<'document' | 'all'>('document')
  const [rerankModelProgress, setRerankModelProgress] = useState<{ percent: number; loaded?: number; total?: number } | null>(null)
  // v1.3 loading stages for this session's live question, the streamed text so far, the
  // user's Stop, and the start/end announcement (polite; never per token).
  const [stage, setStage] = useState<'searching' | 'asking' | 'writing' | null>(null)
  const [streamText, setStreamText] = useState<{ turnId: string; text: string } | null>(null)
  const stopRef = useRef<AbortController | null>(null)
  const [answerNote, setAnswerNote] = useState('')
  // The turn submitted or retried in this session. Its failure renders inside the
  // always-mounted live region (announced); any other turn's stored failure renders
  // outside it, so opening an old conversation announces nothing.
  const [liveTurnId, setLiveTurnId] = useState<string | null>(null)
  // timing: this session's live failure only — a restored one never gets a timer.
  // shared: the turn went to the shared tier, so "Use your own key" is always offered.
  const [answerError, setAnswerError] = useState<
    (TaxonomyResult & { turnId: string; action: FailureAction | null; timing: RetryTiming | null; shared: boolean }) | null
  >(null)
  const [timedOutTurnId, setTimedOutTurnId] = useState<string | null>(null)
  const [sources, setSources] = useState<TurnSources | null>(null)
  // Milestone 10 Phase B state. diagramImagesEnabled reads localStorage once at mount;
  // the toggle handler keeps it and localStorage in sync on every change.
  const [diagramImagesEnabled, setDiagramImagesEnabledState] = useState(() => getDiagramImagesEnabled())
  // The image and web-search choice actually used for a turn — stored so a retry resends
  // the same ones, even if the toggles changed in between.
  const [pendingImage, setPendingImage] = useState<{ turnId: string; image: ImageAttachment } | null>(null)
  // Milestone 12 (Gemini-native grounding) state. Same localStorage-once-at-mount
  // pattern as diagramImagesEnabled above, default OFF.
  const [webSearchEnabled, setWebSearchEnabledState] = useState(() => getWebSearchEnabled())
  // v1.5 "This device only": retrieval and passages, no model call (egress.ts enforces it).
  const [deviceOnly, setDeviceOnlyState] = useState(() => getDeviceOnly())
  // v1.8: "Let AI fill gaps" (allowGeneral, on by default) and "Check book answers" (verify, off).
  const [aiFill, setAiFillState] = useState(() => getAiFill())
  const [verifyBook, setVerifyBookState] = useState(() => getVerifyBook())
  // v1.8: what the streaming answer's paragraphs are checked against (the passages sent).
  const [liveProv, setLiveProv] = useState<{ turnId: string; ctx: ClassifyContext } | null>(null)
  const [pendingWebSearch, setPendingWebSearch] = useState<{ turnId: string; enabled: boolean } | null>(null)
  // Non-blocking, always-visible note for the one failure mode that must never be
  // silent: a diagram-likely chunk matched, but the file isn't in memory to render it
  // (most commonly a document restored from a prior session — see sessionFiles.ts).
  const [diagramFallbackNote, setDiagramFallbackNote] = useState<string | null>(null)
  // v1.4 click-to-verify: the citation whose page is open in the dialog.
  const [citeTarget, setCiteTarget] = useState<CitationTarget | null>(null)

  const documents = useDocumentStore((s) => s.documents)
  const selectedId = useDocumentStore((s) => s.selectedId)
  const conversations = useChatStore((s) => s.conversations)
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  const turns = useChatStore((s) => s.turns)
  const groundedSession = useChatStore((s) => s.groundedSession)
  const storage = useChatStore((s) => s.storage)
  const startTurn = useChatStore((s) => s.startTurn)
  const retryTurn = useChatStore((s) => s.retryTurn)
  const settleTurn = useChatStore((s) => s.settleTurn)
  const appendEgress = useChatStore((s) => s.appendEgress)
  const setTurnVerify = useChatStore((s) => s.setTurnVerify)
  const newConversation = useChatStore((s) => s.newConversation)
  const selectBranch = useChatStore((s) => s.selectBranch)

  // Linear history: the open conversation's active root-to-leaf path. The leaf is the
  // current answer; everything before it is "Conversation".
  const activeLeafId = conversations.find((c) => c.id === activeConversationId)?.activeLeafId ?? null
  const path = useMemo(() => pathTo(turns, activeLeafId), [turns, activeLeafId])
  const leaf = path.at(-1) ?? null
  const pastTurns = path.slice(0, -1)
  const isLive = leaf !== null && leaf.id === liveTurnId
  const leafSources = sources !== null && sources.turnId === leaf?.id ? sources : null

  // "this document" queries the selected ready doc; "all documents" pools every stored
  // doc. hybridRankChunks is scope-agnostic (all embeddings are unit-normalized by the
  // same model, so cosine scores are directly comparable across documents — see
  // ARCHITECTURE.md — and BM25's IDF/avgdl are recomputed fresh over whichever pool is
  // passed in, so keyword scores are always relative to the current scope too).
  const selectedReadyId = documents.find((d) => d.id === selectedId && d.status === 'ready')?.id ?? null
  const hasReadyDoc = documents.some((d) => d.status === 'ready')
  const docsReady = canRunQuery(documents, selectedId, scope)
  const canQuery = docsReady && (deviceOnly || keyConfig !== null)

  // A restored turn can cite a document deleted since — label it rather than show its id.
  const titleFor = useCallback((id: string) => documents.find((d) => d.id === id)?.fileName ?? 'deleted document', [documents])
  // Milestone 9: combined retrieval pool means a single answer can draw on both
  // Documents-tab (local-only) and Notes-tab (OCR'd) chunks — this badge keeps which
  // trust model applied to which source always visible, not just knowable from the tab.
  const sourceFor = (id: string) => documents.find((d) => d.id === id)?.source ?? 'document'

  // Milestone 10 Phase B: default OFF, persisted to localStorage on every change so
  // the choice survives a reload. Only ever rendered in JSX when keyConfig is
  // shared-Gemini — not just disabled for BYOK, entirely absent from the DOM.
  const handleToggleDiagramImages = useCallback((enabled: boolean) => {
    setDiagramImagesEnabledState(enabled)
    setDiagramImagesEnabled(enabled)
  }, [])

  // Milestone 12 final scope: grounding is BYOK-gemini-only (see the Worker's
  // validate.ts) — never the shared tier, never any other BYOK provider. Narrowed
  // from an earlier shared-tier-eligible design: free-tier Google Search grounding
  // appears to require a billing-linked Google Cloud project to unlock any real
  // quota (three separate free keys/accounts all returned 429 RESOURCE_EXHAUSTED on
  // every grounded call attempted, while non-grounded calls on the same keys
  // succeeded instantly — consistent with multiple reports on Google's own developer
  // forums), so shipping this on the shared tier would mean shipping a feature that
  // doesn't work for anyone using it. A BYOK user supplying their own billing-enabled
  // Gemini key isn't affected by that constraint. The toggle is only ever rendered in
  // JSX when this is true — entirely absent from the DOM otherwise, same as the
  // diagram-image checkbox's shared-tier gate.
  const isGeminiEffective = keyConfig !== null && keyConfig.keySource === 'own' && keyConfig.provider === 'gemini'

  const handleToggleWebSearch = useCallback((enabled: boolean) => {
    setWebSearchEnabledState(enabled)
    setWebSearchEnabled(enabled)
  }, [])

  // A turn restored from IndexedDB has no ranked chunks in memory: rebuild its Sources
  // (and what a retry would resend) from its citations. Chunks deleted since are skipped.
  const leafId = leaf?.id ?? null
  const leafCitations = leaf?.citations
  const sourcesTurnId = sources?.turnId ?? null
  useEffect(() => {
    if (leafId === null || !leafCitations || leafId === sourcesTurnId) return
    let cancelled = false
    const citations = [...leafCitations].sort((a, b) => a.rank - b.rank)
    getChunksByIds(citations.map((c) => c.chunkId))
      .then((found) => {
        if (cancelled) return
        const byId = new Map(found.map((chunk) => [chunk.id, chunk]))
        const chunks = citations.flatMap((c) => {
          const chunk = byId.get(c.chunkId)
          // v1.7: the unit the citation stood for (a window can overlap several).
          return chunk ? [{ chunk: c.unitId ? { ...chunk, unitId: c.unitId } : chunk, score: c.score }] : []
        })
        setSources({ turnId: leafId, chunks, complete: chunks.length === citations.length })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [leafId, leafCitations, sourcesTurnId])

  // v1.7: the leaf's units (units.ts) — what its Sources, crops and figures are drawn from.
  const [unitCtx, setUnitCtx] = useState<{ turnId: string; ctx: UnitContext } | null>(null)
  useEffect(() => {
    if (!leafSources) return
    let cancelled = false
    resolveUnits(leafSources.chunks)
      .then((ctx) => !cancelled && setUnitCtx({ turnId: leafSources.turnId, ctx }))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [leafSources])
  const leafUnits = unitCtx !== null && unitCtx.turnId === leaf?.id ? unitCtx.ctx : null
  const topUnit = leafUnits?.hits[0]?.unit ?? null
  // v1.7: a matched unit is shown as crops of the page (UnitView.tsx); the v1.1 verbatim and
  // worked-example text blocks would dump the same page as text, so they step aside.
  const unitShown = topUnit !== null && topUnit.kind !== 'toc'

  // v1.4 point 2: the leaf answer's figures, cut from the user's own pages in this browser.
  const leafText = leaf?.status === 'answered' ? answerFor({ groundedSession }, leaf) : null
  const figures = useAnswerFigures(
    leaf?.status === 'answered' || leaf?.status === 'local' ? leaf : null,
    leafText,
    leafSources?.chunks ?? null,
    topUnit && topUnit.kind !== 'toc' ? topUnit : null,
  )

  // v1.7: a unit crop opens its whole page, with this turn's passages there highlighted.
  const openUnitPage = useCallback(
    (documentId: string, page: number) => {
      if (!leaf) return
      setCiteTarget({
        label: leaf.docLabels.find((d) => d.documentId === documentId)?.label,
        documentId,
        page,
        citations: leaf.citations.filter((c) => c.documentId === documentId && c.page === page),
      })
    },
    [leaf],
  )

  // v1.4 point 4: a citation button opens its page with the cited passages highlighted.
  const citeHandler = useCallback(
    (turn: TurnRecord) => (label: number, page: number) => {
      const documentId = turn.docLabels.find((d) => d.label === label)?.documentId
      if (!documentId) return
      setCiteTarget({ label, documentId, page, citations: turn.citations.filter((c) => c.documentId === documentId && c.page === page) })
    },
    [],
  )

  // v1.8 verify: for a notes answer from a book's linked solution, the model solves the problem
  // again from its statement alone; a disagreement is stored and shown as a hedged "Check this"
  // line labelled AI. Its request is recorded on the turn's Receipt like any other.
  const runVerify = useCallback(
    async (turnId: string, question: string, chunks: ScoredChunk<ChunkRecord>[], activeKeyConfig: KeyConfig) => {
      const ctx = await resolveUnits(chunks).catch(() => null)
      const top = ctx?.hits[0]?.unit
      const partner = ctx ? partnerOf(ctx) : null
      if (!top || !partner) return
      const problem = top.kind === 'solution' ? partner : top
      const solution = top.kind === 'solution' ? top : partner
      if (problem.kind !== 'problem' || solution.kind !== 'solution') return
      const book = bookValue(solution.parts.map((p) => p.text).join(' '))
      if (book === null) return
      // Two independent solves; a Check line only when both agree with each other and not with
      // the book (one small-model solve alone flagged correct book answers in testing).
      const solve = () =>
        attemptAnswer(
          fetchAnswerFromWorker,
          question,
          wholeUnitPassages(problem),
          activeKeyConfig,
          ANSWER_TIMEOUT_MS,
          [],
          [],
          undefined,
          false,
          (record) => void appendEgress(turnId, { ...record, note: 'book-check' }),
          false,
          { verify: true },
        ).then((r) => (r.outcome === 'success' ? modelValue(r.answer) : null))
      const [a, b] = await Promise.all([solve(), solve()])
      if (a !== null && b !== null && !disagrees(a, b) && disagrees(book, a)) await setTurnVerify(turnId, { book, model: a })
    },
    [appendEgress, setTurnVerify],
  )

  const runAnswerAttempt = useCallback(
    async (
      turnId: string,
      context: TurnRequestContext,
      question: string,
      chunks: ScoredChunk<ChunkRecord>[],
      isRetry: boolean,
      activeKeyConfig: KeyConfig,
      image?: ImageAttachment,
      enableWebSearch?: boolean,
      match?: SourceMatch | null,
      // v1.8 "Explain this": the instant unit, sent whole, with the cover-every-part rule.
      explainUnit?: UnitRecord,
    ) => {
      setAwaitingAnswer(true)
      setStage('asking')
      setStreamText({ turnId, text: '' })
      const stopper = new AbortController()
      stopRef.current = stopper
      let started = false
      setTimedOutTurnId(null)
      // Cleared on retry too: a retry can now come from a failure banner's "Try again",
      // and a stale failure must not sit beside the answer that retry produced.
      setAnswerError(null)

      // v1.7: the whole matched unit, its linked solution, then the other units (units.ts).
      // Windows without a unit are sent as they are, exactly as before.
      let requestChunks = explainUnit
        ? wholeUnitPassages(explainUnit)
        : unitPassages(
            await resolveUnits(chunks).catch(() => ({ hits: chunks.map(({ chunk, score }) => ({ chunk, score })), linked: new Map(), hop: null })),
          )
      // A worked example to follow with new numbers (sourceMatch.ts): it goes first, joined
      // with the rest of the example on its page (≤ 2,000 characters, still one passage), and
      // the Worker is told to use its method. Passages it already contains aren't repeated.
      let followMethod = false
      const matched = match?.kind === 'method' ? chunks.find(({ chunk }) => chunk.id === match.chunkId) : undefined
      // v1.8: a problem unit restated with new numbers already sends the problem and its linked
      // solution (unitPassages): that solution is the worked example to follow.
      const topUnitHere = matched ? (await resolveUnits([matched]).catch(() => null))?.hits[0]?.unit : undefined
      if (match && matched && !explainUnit && topUnitHere?.kind === 'problem' && topUnitHere.linkedUnitId) {
        followMethod = true
      } else if (match && matched && !explainUnit) {
        const example = exampleForRequest(match.chunkId, await getChunksForDocument(match.documentId).catch(() => []))
        if (example) {
          requestChunks = [
            { text: example, page: matched.chunk.page, score: matched.score, documentId: matched.chunk.documentId },
            ...requestChunks.filter((c) => !example.includes(c.text)),
          ].slice(0, MAX_PASSAGES)
          followMethod = true
        }
      }
      // v1.8 provenance: the Doc N labels the Worker will assign, the passages as sent
      // (neutralised), and IDF over the documents involved — what every paragraph of the answer
      // is checked against, while streaming and when it settles (provenance.ts).
      const labels = assignDocLabels(requestChunks, context.docLabels)
      const docIds = [...new Set(requestChunks.map((c) => c.documentId))]
      const pool = (await Promise.all(docIds.map((id) => getChunksForDocument(id).catch(() => [])))).flat()
      const provCtx: ClassifyContext = {
        sent: requestChunks.map((c) => ({ label: labels.find((l) => l.documentId === c.documentId)?.label ?? 0, page: c.page, text: neutralizePassage(c.text) })),
        idf: buildIdf(pool.length > 0 ? pool : requestChunks),
        question,
        followMethod,
      }
      setLiveProv({ turnId, ctx: provCtx })
      // Prompt history (Milestone 11 Phase C2) comes from the store: the last answered
      // turns on this turn's path, never a grounded one. Every attempt's egress — retries
      // included — is recorded on the turn.
      const result = await attemptAnswer(
        fetchAnswerFromWorker,
        question,
        requestChunks,
        activeKeyConfig,
        ANSWER_TIMEOUT_MS,
        context.docLabels,
        context.history,
        image,
        enableWebSearch,
        (record) => void appendEgress(turnId, record),
        followMethod,
        { allowGeneral: aiFill, wholeUnit: explainUnit !== undefined },
        {
          // v1.3: each piece is shown as it arrives (outside any live region); the polite
          // region announces only the start and the end, never per token.
          onDelta: (text) => {
            if (!started) {
              started = true
              setStage('writing')
              setAnswerNote('Writing the answer…')
            }
            setStreamText((prev) => (prev?.turnId === turnId ? { turnId, text: prev.text + text } : prev))
          },
          stopSignal: stopper.signal,
        },
      )
      stopRef.current = null
      setStage(null)
      setStreamText(null)
      setAnswerNote(
        result.outcome === 'success'
          ? 'Answer complete.'
          : result.outcome === 'interrupted'
            ? result.reason === 'stopped'
              ? 'Answer stopped.'
              : (result.message ?? STREAM_CUT_MESSAGE)
            : '',
      )

      if (result.outcome === 'interrupted') {
        // Stored as interrupted with whatever arrived — never as a complete answer, and so
        // never sent upstream as history.
        await settleTurn(turnId, {
          status: 'interrupted',
          answer: result.partial || null,
          interruption: result.reason === 'stopped' ? 'stopped' : 'stream-error',
          failure: result.reason === 'error' ? { kind: 'unknown', message: result.message ?? STREAM_CUT_MESSAGE, code: result.code } : null,
        })
      } else if (result.outcome === 'success') {
        const webGrounded = (result.webSources?.length ?? 0) > 0 || result.searchEntryPointHtml !== undefined
        const { infos, status } = analyseAnswer(result.answer, true, provCtx)
        await settleTurn(turnId, {
          status: 'answered',
          answer: result.answer,
          provenance: webGrounded ? undefined : infos.map((i) => i ?? { kind: 'uncited', hasAi: false }),
          truncated: result.truncated,
          groundingWarning: result.groundingWarning,
          docLabels: result.docLabels,
          webGrounded: (result.webSources?.length ?? 0) > 0 || result.searchEntryPointHtml !== undefined,
          provider: result.provider,
          model: result.model,
          webSources: result.webSources,
          searchEntryPointHtml: result.searchEntryPointHtml,
        })
        if (verifyBook && !webGrounded && (status === 'notes' || status === 'mixed')) void runVerify(turnId, question, chunks, activeKeyConfig)
      } else if (result.outcome === 'timeout') {
        if (isRetry) {
          setAnswerError({
            turnId,
            type: 'unknown',
            severity: 'warning',
            message: 'Answer generation timed out again.',
            action: null,
            timing: null,
            shared: false,
          })
        } else {
          setTimedOutTurnId(turnId)
        }
        await settleTurn(turnId, { status: 'timed-out' })
      } else {
        const classified = classify({ message: result.message, status: result.status, resetAt: result.resetAt })
        setAnswerError({
          turnId,
          ...classified,
          action: failureAction(result.code, result.source),
          // From this browser's clock at arrival; null whenever the Worker sent no wait.
          timing: retryTimingFor(result, Date.now()),
          shared: activeKeyConfig.keySource === 'shared',
        })
        await settleTurn(turnId, {
          status: 'failed',
          failure: {
            kind: classified.type,
            message: result.message,
            httpStatus: result.status,
            code: result.code,
            source: result.source,
            resetAt: result.resetAt,
          },
        })
      }
      setAwaitingAnswer(false)
    },
    [appendEgress, settleTurn, aiFill, verifyBook, runVerify],
  )

  // One question → retrieval → turn → answer. `parentId` omitted: continue the open path
  // (the question box). An existing turn's parentId: a new version of that turn — Edit or
  // Regenerate (v1.2) — with a fresh retrieval, and history from its ancestors only.
  const ask = useCallback(
    (question: string, parentId?: string | null) => {
      const useAll = scope === 'all'
      if (!canQuery || (!deviceOnly && keyConfig === null) || (!useAll && !selectedReadyId) || !question || busy) return
      // In "This device only" no key is used; the turn records the shared tier, never shown.
      const local = deviceOnly
      const activeKeyConfig: KeyConfig = keyConfig ?? { keySource: 'shared' }
      const ancestors = parentId === undefined ? path : pathTo(turns, parentId)

      // Retrieval-query blending (Milestone 11 Phase C2): fold the nearest answered
      // ancestor's question — and only that one — into the query used for retrieval.
      // The literal, unblended `question` below is still what's sent to the Worker as
      // the actual question being answered; the blended string never crosses the wire.
      const retrievalQuery = buildRetrievalQuery(previousQuestionFor(ancestors), question)
      // Milestone 12: captured once at submit time — a retry resends this exact choice,
      // even if the checkbox changes in between.
      const activeWebSearchEnabled = !local && isGeminiEffective && webSearchEnabled
      setBusy(true)
      setStage('searching')
      setError(null)
      setDiagramFallbackNote(null)

      embedQuery(retrievalQuery, {
        onBackend: () => {},
        onModelProgress: () => {},
        onModelReady: () => {},
        onQueryEmbedding: (msg) => {
          const chunkSource = useAll ? getAllChunks() : getChunksForDocument(selectedReadyId as string)
          chunkSource
            .then(async (stored) => {
              // Only 'ready' documents' vectors come from the current model: one still being
              // re-indexed (or that failed to) must never be compared with this query.
              const readyIds = new Set(
                useDocumentStore.getState().documents.filter((d) => d.status === 'ready').map((d) => d.id),
              )
              const chunks = stored.filter((chunk) => readyIds.has(chunk.documentId))
              // Hybrid search narrows the full pool to a wider candidate set first,
              // using the blended retrieval query for both cosine and BM25 matching;
              // the cross-encoder reranker then narrows that down to the final TOP_K
              // using the literal question (reranking scores relevance to what's
              // actually being asked, not the blended recall-oriented query).
              const candidates = hybridRankChunks(msg.embedding, retrievalQuery, chunks, RERANK_POOL_SIZE)
              // v1.7: the windows' units (units.ts). Windows keep their v1.6 order (hybrid,
              // then the reranker); units that share a window (short numbered problems) are
              // scored too, in the same reranker call, to order them. Title matches move up and
              // TOC pages stay out of the top slots. A pool without units (documents read
              // before v1.7) is ranked exactly as before.
              const unitIds = candidates.flatMap(({ chunk }) => chunk.unitIds ?? (chunk.unitId ? [chunk.unitId] : []))
              const units = unitIds.length > 0 ? await getUnitsByIds(unitIds).catch(() => new Map()) : new Map()
              // The reranker is English-only; on other languages it made results worse (eval/).
              const ranked = await rankWithUnits(
                candidates,
                units,
                question,
                TOP_K,
                shouldRerank(question)
                  ? (q, items) => rerankChunksAsync(q, items, setRerankModelProgress).finally(() => setRerankModelProgress(null))
                  : undefined,
              )

              // Milestone 10 Phase B: at most one image, for the single top-ranked
              // chunk, only when the opt-in toggle is on and the active key config is
              // literally shared-Gemini (re-checked here, not just gated by the
              // toggle's own conditional rendering — the Worker independently enforces
              // this too, but this avoids even attempting a pointless render/request).
              let image: ImageAttachment | undefined
              if (!local && diagramImagesEnabled && activeKeyConfig.keySource === 'shared' && ranked.length > 0) {
                const topChunk = ranked[0].chunk
                if (isDiagramLikely(topChunk)) {
                  // Notes keep their file in memory too (v1.4, for showing it), but this
                  // opt-in has only ever covered Documents-tab PDFs: unchanged.
                  const isNote = useDocumentStore.getState().documents.find((d) => d.id === topChunk.documentId)?.source === 'note'
                  const file = isNote ? undefined : getSessionFile(topChunk.documentId)
                  if (file) {
                    try {
                      image = await renderPageToImage(file, topChunk.page)
                    } catch {
                      // Rendering failed (e.g. a corrupt/oversized page) — proceed
                      // text-only rather than failing the whole query, but say so.
                      setDiagramFallbackNote(
                        "Couldn't render this page as an image — continuing with text only.",
                      )
                    }
                  } else {
                    // Most commonly: this document was restored from a prior session
                    // (Milestone 6's restore-on-reload keeps text/embeddings, never
                    // the file itself — see sessionFiles.ts). Must never be silent.
                    setDiagramFallbackNote(
                      "This document's page image isn't available after a reload — re-upload it to enable image answers for it.",
                    )
                  }
                }
              }

              // Worked-example fidelity (v1.1): the user's own question word for word, or a
              // worked example it follows with new numbers. Deterministic, no model call.
              const windowMatch = findSourceMatch(
                question,
                msg.embedding,
                ranked.map(({ chunk }) => chunk),
                chunks,
              )
              // v1.8: the rank-1 unit decides first. Its own statement says whether the question
              // asks for it (instant notes answer, below) or restates it with new numbers (its
              // linked solution's method) — a 200-token window holding several problems can't.
              const topHit = (await resolveUnits(ranked).catch(() => null))?.hits[0]
              const topUnit = topHit?.unit
              const pool = buildIdf(chunks)
              const instantUnit = findInstantUnit(question, [topUnit], pool)
              const sourceMatch: SourceMatch | null =
                !instantUnit && topHit && isUnitMethod(question, topUnit, pool)
                  ? { kind: 'method', chunkId: topHit.chunk.id, documentId: topHit.chunk.documentId, page: topHit.chunk.page }
                  : windowMatch

              // Saved as 'pending' before the request goes out (chatStore.startTurn).
              const context = await startTurn({
                question,
                ...(parentId === undefined ? {} : { parentId }),
                citations: ranked.map(({ chunk, score }, rank) => ({
                  chunkId: chunk.id,
                  documentId: chunk.documentId,
                  page: chunk.page,
                  rank,
                  score,
                  ...(chunk.unitId ? { unitId: chunk.unitId } : {}),
                })),
                scope,
                ...turnKeyFor(activeKeyConfig),
                imageIncluded: image !== undefined,
                webSearchRequested: activeWebSearchEnabled,
                sourceMatch,
              })
              const turnId = context.turnId
              setLiveTurnId(turnId)
              setSources({ turnId, chunks: ranked, complete: true })
              setPendingImage(image ? { turnId, image } : null)
              setPendingWebSearch({ turnId, enabled: activeWebSearchEnabled })

              // v1.8 instant notes answer: the question asks for the top unit itself (its title
              // or problem statement). The unit is the answer — crops and figures, no model call;
              // "Explain this" asks the model about it on request.
              if (instantUnit) {
                await settleTurn(turnId, { status: 'local', instantUnitId: instantUnit.id })
                setAnswerNote('Showing the matching part of your notes. No model was asked.')
                if (verifyBook && !local) void runVerify(turnId, question, ranked, activeKeyConfig)
                return
              }
              if (local) {
                // No request at all: the passages (and a verbatim block) are the answer.
                await settleTurn(turnId, { status: 'local' })
                setAnswerNote('Showing the best-matching passages. Nothing was sent.')
                return
              }
              await runAnswerAttempt(turnId, context, question, ranked, false, activeKeyConfig, image, activeWebSearchEnabled, sourceMatch)
            })
            .catch((err) => setError(err instanceof Error ? err.message : 'Failed to retrieve chunks.'))
            .finally(() => {
              setBusy(false)
              setStage(null)
            })
        },
        onError: (msg) => {
          setError(classifyEmbeddingError(msg).message)
          setBusy(false)
          setStage(null)
        },
      })
    },
    [
      canQuery,
      keyConfig,
      scope,
      selectedReadyId,
      busy,
      path,
      turns,
      startTurn,
      runAnswerAttempt,
      settleTurn,
      deviceOnly,
      diagramImagesEnabled,
      isGeminiEffective,
      webSearchEnabled,
      verifyBook,
      runVerify,
    ],
  )

  const handleSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault()
      ask(query.trim())
    },
    [ask, query],
  )

  // v1.2 branching. A version change is announced politely (the region below); focus stays
  // on the control the user pressed, or moves to the answer area once the form closes.
  const [branchNote, setBranchNote] = useState('')
  const handleEdit = useCallback(
    (turn: TurnRecord, question: string) => {
      setBranchNote(`Asking your edited question as a new version: “${question.slice(0, 80)}”.`)
      ask(question, turn.parentId)
      answerAreaRef.current?.focus()
    },
    [ask],
  )
  const handleRegenerate = useCallback(
    (turn: TurnRecord) => {
      setBranchNote(`Regenerating the answer to “${turn.question.slice(0, 80)}” as a new version.`)
      ask(turn.question, turn.parentId)
    },
    [ask],
  )
  // The version shown at that spot is a different turn (a remounted element), so focus is
  // handed to the same ‹/› button on it once it renders — never left on <body>.
  const [focusAfterNav, setFocusAfterNav] = useState<{ turnId: string; label: string } | null>(null)
  useEffect(() => {
    if (!focusAfterNav) return
    const button = document.querySelector<HTMLElement>(
      `[data-turn-controls="${focusAfterNav.turnId}"] [aria-label="${focusAfterNav.label}"]`,
    )
    if (button) {
      button.focus()
      setFocusAfterNav(null)
    }
  }, [focusAfterNav, turns, conversations])
  const handleNavigate = useCallback(
    (target: TurnRecord, position: number, count: number, label: string) => {
      setBranchNote(`Showing version ${position} of ${count}: “${target.question.slice(0, 80)}”.`)
      setFocusAfterNav({ turnId: target.id, label })
      void selectBranch(target.id)
    },
    [selectBranch],
  )
  const controlsFor = (turn: TurnRecord) => {
    const { index, count, prev, next } = siblingPosition(turns, turn)
    return (
      <TurnControls
        key={turn.id}
        turn={turn}
        index={index}
        count={count}
        canAsk={canQuery && !busy}
        canNavigate={!busy}
        onEdit={(question) => handleEdit(turn, question)}
        onRegenerate={turn.status === 'answered' ? () => handleRegenerate(turn) : undefined}
        onPrevious={() => prev && handleNavigate(prev, index, count, 'Previous version')}
        onNext={() => next && handleNavigate(next, index + 2, count, 'Next version')}
      />
    )
  }

  // Re-sends the leaf turn: its chunks from this session, or rebuilt from its citations
  // for a restored turn (no page image then — it was never stored).
  const handleRetry = useCallback(async () => {
    if (!leaf || !leafSources || keyConfig === null) return
    const turnId = leaf.id
    const wasLive = liveTurnId === turnId
    setLiveTurnId(turnId)
    setBusy(true)
    const context = await retryTurn(turnId, turnKeyFor(keyConfig))
    if (!context) {
      setBusy(false)
      return
    }
    const image = pendingImage?.turnId === turnId ? pendingImage.image : undefined
    const enableWebSearch =
      pendingWebSearch?.turnId === turnId ? pendingWebSearch.enabled : leaf.webSearchRequested && isGeminiEffective
    await runAnswerAttempt(turnId, context, leaf.question, leafSources.chunks, wasLive, keyConfig, image, enableWebSearch, leaf.sourceMatch)
    // The banner holding "Try again" unmounts when the retry starts, dropping focus to
    // <body>; the input is disabled while busy, so re-enable it first, then focus it —
    // or the answer area, if the input stays disabled.
    flushSync(() => setBusy(false))
    const input = queryInputRef.current
    if (input && !input.disabled) input.focus()
    else answerAreaRef.current?.focus()
  }, [leaf, leafSources, keyConfig, liveTurnId, retryTurn, pendingImage, pendingWebSearch, isGeminiEffective, runAnswerAttempt])

  // v1.8 "Explain this" on an instant notes answer: the same turn, answered by the model with
  // the whole unit as its passages and the cover-every-part rule.
  const handleExplain = useCallback(async () => {
    if (!leaf?.instantUnitId || !leafSources || keyConfig === null || deviceOnly) return
    const unit = (await getUnitsByIds([leaf.instantUnitId]).catch(() => new Map<string, UnitRecord>())).get(leaf.instantUnitId)
    if (!unit) return
    const turnId = leaf.id
    setLiveTurnId(turnId)
    setBusy(true)
    const context = await retryTurn(turnId, turnKeyFor(keyConfig))
    if (!context) {
      setBusy(false)
      return
    }
    await runAnswerAttempt(turnId, context, leaf.question, leafSources.chunks, false, keyConfig, undefined, false, null, unit)
    flushSync(() => setBusy(false))
    answerAreaRef.current?.focus()
  }, [leaf, leafSources, keyConfig, deviceOnly, retryTurn, runAnswerAttempt])

  // When the same request can't be rebuilt (interrupted, or its cited chunks are gone):
  // put the question back in the input for the user to ask again.
  const handleAskAgain = useCallback((question: string) => {
    setQuery(question)
    queryInputRef.current?.focus()
  }, [])

  // Starts a fresh conversation; the old one stays in history (ConversationList deletes).
  // Document selection/scope are untouched: those are library state, not conversation state.
  const handleNewConversation = useCallback(() => {
    newConversation()
    setError(null)
    setDiagramFallbackNote(null)
    queryInputRef.current?.focus()
  }, [newConversation])

  // Exports the active path's answered turns, in order, plus the leaf's Sources (the
  // only turn whose chunks are loaded — see pdfExport.ts).
  const handleExportPdf = useCallback(() => {
    const exportSources: ExportSource[] = (leafSources?.chunks ?? []).map(({ chunk, score }) => ({
      documentId: chunk.documentId,
      page: chunk.page,
      score,
      text: chunk.text,
    }))
    const exportTurns = path
      .filter((t) => t.status === 'answered' || (t.status === 'local' && t.instantUnitId))
      .map((t) => {
        // v1.8: the status line and each paragraph's label go into the export too.
        if (t.status === 'local') {
          return { question: t.question, answer: 'The matching part of your notes was shown (no model was asked).', statusText: STATUS_TEXT.notes, docLabels: t.docLabels }
        }
        const answer = answerFor({ groundedSession }, t)
        return {
          question: t.question,
          answer: answer === null ? null : labelledPlainText(answer, t.provenance),
          statusText: turnStatusText(answer, t.provenance),
          docLabels: t.docLabels,
        }
      })
    // The leaf's figures (v1.4), as JPEGs drawn from the bitmaps on screen.
    const exportFigures = (figures?.figures ?? []).flatMap((f) => {
      const canvas = document.createElement('canvas')
      canvas.width = f.bitmap.width
      canvas.height = f.bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx || canvas.width === 0) return []
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(f.bitmap, 0, 0)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
      canvas.width = 0
      canvas.height = 0
      return [{ dataUrl, width: f.bitmap.width, height: f.bitmap.height, caption: figureCaption(f, titleFor(f.documentId)) }]
    })
    buildConversationPdf(exportTurns, exportSources, titleFor, new Date(), exportFigures).save('pocketrag-conversation.pdf')
  }, [leafSources, path, groundedSession, titleFor, figures])

  const liveError = answerError !== null && answerError.turnId === leaf?.id ? answerError : null
  const answerAction = liveError?.action ?? null
  const liveTiming = liveError?.timing ?? null
  const countdown = useRetryCountdown(liveTiming)
  const retryReady = countdown?.ready ?? false
  const liveCopy = liveError && liveTiming ? retryCopy(liveTiming, liveError.message, { ownKeyOption: liveError.shared }) : null
  const offerOwnKey = answerAction === 'use-own-key' || (liveTiming !== null && liveError?.shared === true)
  const leafTimedOut = leaf !== null && timedOutTurnId === leaf.id
  const grounded = leaf ? groundedSession.get(leaf.id) : undefined

  const placeholder = canQuery
    ? scope === 'all'
      ? 'Ask a question across all documents…'
      : 'Ask a question about the selected document…'
    : !docsReady
      ? !hasReadyDoc
        ? 'Upload a document first'
        : 'Select a document first'
      : 'Finish setting up your API key first'


  // A stored failure / timeout / interruption of a turn that isn't this session's live
  // one: same copy and actions, rendered outside the live region (inLiveRegion drops the
  // banner's own role) so opening an old conversation doesn't announce it.
  const restoredOutcome = (turn: TurnRecord, actionable: boolean) => {
    const canRebuild = actionable && leafSources !== null && leafSources.complete && leafSources.chunks.length > 0
    const askAgain = (
      <Button variant="secondary" className="mt-2" onClick={() => handleAskAgain(turn.question)}>
        Ask again
      </Button>
    )
    if (turn.status === 'failed') {
      const banner = storedFailureBanner(turn, true)
      const action = banner.action
      return (
        <StatusBanner variant={banner.severity} inLiveRegion>
          <span className="block">{banner.message}</span>
          {canRebuild && <span className="block">Showing raw matched passages below.</span>}
          {actionable &&
            action &&
            (action !== 'retry' ? (
              <Button variant="secondary" className="mt-2" onClick={() => onFailureAction?.(action)}>
                {FAILURE_ACTION_LABELS[action]}
              </Button>
            ) : canRebuild ? (
              <Button variant="secondary" className="mt-2" onClick={() => void handleRetry()}>
                {FAILURE_ACTION_LABELS.retry}
              </Button>
            ) : (
              askAgain
            ))}
        </StatusBanner>
      )
    }
    if (turn.status === 'timed-out') {
      return (
        <StatusBanner variant="warning" inLiveRegion>
          <span className="block">This answer timed out.</span>
          {actionable &&
            (canRebuild ? (
              <Button variant="secondary" className="mt-2" onClick={() => void handleRetry()}>
                {FAILURE_ACTION_LABELS.retry}
              </Button>
            ) : (
              askAgain
            ))}
        </StatusBanner>
      )
    }
    // v1.3: a streamed answer stopped part-way — the user's Stop, or the stream failed (the
    // Worker's copy, verbatim). The partial text is shown as it arrived, marked "Stopped".
    if (turn.status === 'interrupted' && turn.interruption) {
      return (
        <div className="space-y-2" data-interrupted={turn.interruption}>
          {turn.interruption === 'stream-error' && turn.failure && (
            <StatusBanner variant="warning" inLiveRegion>
              {turn.failure.message}
            </StatusBanner>
          )}
          {turn.answer ? (
            <div className="rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">Stopped</p>
              <AnswerParagraphs paragraphs={splitAnswer(turn.answer, false)} infos={[]} cite={{ labels: new Set() }} />
            </div>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-400">Stopped before any of the answer arrived.</p>
          )}
          {actionable && (canRebuild ? (
            <Button variant="secondary" onClick={() => void handleRetry()}>
              {FAILURE_ACTION_LABELS.retry}
            </Button>
          ) : (
            askAgain
          ))}
        </div>
      )
    }
    if (turn.status === 'local' && turn.instantUnitId) {
      return (
        <div data-instant-turn className="space-y-2">
          <StatusBanner variant="success">
            <span data-answer-status="notes">{STATUS_TEXT.notes}</span>
          </StatusBanner>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            This question matches a part of your notes, shown below as it appears on the page. No model was asked.
          </p>
          {actionable && !deviceOnly && keyConfig !== null && leafSources !== null && turn.id === leaf?.id && (
            <Button variant="secondary" disabled={busy} onClick={() => void handleExplain()}>
              Explain this
            </Button>
          )}
          {turn.verify && <CheckLine verify={turn.verify} />}
        </div>
      )
    }
    if (turn.status === 'local') {
      return (
        <div data-local-turn className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
          <p className="font-medium" data-answer-status="device">
            {STATUS_TEXT.device} (This device only)
          </p>
          <p className="mt-1">
            {leafSources && leafSources.chunks.length > 0 && turn.id === leaf?.id
              ? `The ${leafSources.chunks.length} best-matching passages from your documents are listed under Sources below.`
              : 'The best-matching passages from your documents were shown here.'}
          </p>
          {turn.sourceMatch?.kind === 'method' && turn.id === leaf?.id && !unitShown && (
            <div className="mt-2">
              <SourceExample match={turn.sourceMatch} fileName={titleFor(turn.sourceMatch.documentId)} />
            </div>
          )}
        </div>
      )
    }
    if (turn.status === 'interrupted' || turn.status === 'pending') {
      return (
        <StatusBanner variant="info" inLiveRegion>
          <span className="block">
            {turn.status === 'interrupted'
              ? 'This answer was interrupted — the tab closed before it arrived.'
              : 'No answer was received for this question yet.'}
          </span>
          {actionable && askAgain}
        </StatusBanner>
      )
    }
    return null
  }

  return (
    <div className="text-left">
      {/* v1.3: a streamed answer's start and end, announced politely (never per token). */}
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-answer-announcement>
        {answerNote}
      </p>
      {/* v1.2: version changes (edit, regenerate, ‹ › navigation), announced politely. */}
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-branch-announcement>
        {branchNote}
      </p>
      <div aria-live="polite" aria-atomic="true">
        {storage !== 'ok' && (
          <StatusBanner variant={STORAGE_COPY[storage].variant} className="mb-2" inLiveRegion>
            <span className="block">{STORAGE_COPY[storage].text}</span>
            {storage === 'outdated' && (
              <Button variant="secondary" className="mt-2" onClick={() => window.location.reload()}>
                Reload
              </Button>
            )}
          </StatusBanner>
        )}
      </div>
      {/* v1.5: "This device only" — prominent, above everything that would send data. */}
      <label
        data-device-only-toggle
        className={`mb-3 flex cursor-pointer items-start gap-3 rounded border p-3 text-sm ${
          deviceOnly
            ? 'border-emerald-400 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100'
            : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
        }`}
      >
        <input
          type="checkbox"
          role="switch"
          checked={deviceOnly}
          onChange={(e) => {
            setDeviceOnlyState(e.target.checked)
            setDeviceOnly(e.target.checked)
          }}
          className="mt-0.5 size-4 cursor-pointer"
        />
        <span>
          <span className="block font-medium">This device only</span>
          <span className="block text-xs">
            {deviceOnly
              ? 'On: questions search your documents here and show the best passages. No model is asked and nothing is sent.'
              : 'Search and show passages without asking a model. Nothing is sent.'}
          </span>
        </span>
      </label>
      {/* v1.8 (Settings in Phase 13): answer beyond your notes, labelled AI; check book answers. */}
      {!deviceOnly && (
        <div className="mb-3 flex flex-col gap-2 text-sm text-slate-700 dark:text-slate-300">
          <label data-ai-fill-toggle className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              role="switch"
              checked={aiFill}
              onChange={(e) => {
                setAiFillState(e.target.checked)
                setAiFill(e.target.checked)
              }}
              className="mt-0.5 size-4 cursor-pointer"
            />
            <span>
              <span className="block font-medium">Let AI fill gaps</span>
              <span className="block text-xs text-slate-600 dark:text-slate-400">
                {aiFill
                  ? 'On: when your notes don\u2019t cover something, the model answers from general knowledge and that part is labelled AI.'
                  : 'Off: answers use only your notes; if they don\u2019t cover the question, it says nothing was found.'}
              </span>
            </span>
          </label>
          <label data-verify-toggle className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              role="switch"
              checked={verifyBook}
              onChange={(e) => {
                setVerifyBookState(e.target.checked)
                setVerifyBook(e.target.checked)
              }}
              className="mt-0.5 size-4 cursor-pointer"
            />
            <span>
              <span className="block font-medium">Check book answers (experimental)</span>
              <span className="block text-xs text-slate-600 dark:text-slate-400">
                For a worked answer from your notes, ask the model to solve it again (twice) and flag a result that differs. Two extra
                requests; unreliable on badly extracted maths.
              </span>
            </span>
          </label>
        </div>
      )}
      {hasReadyDoc && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex overflow-hidden rounded border border-slate-200 text-xs dark:border-slate-700">
            {(['document', 'all'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setScope(option)}
                className={`min-h-11 cursor-pointer px-3 py-1.5 transition-colors duration-150 ${
                  scope === option
                    ? 'bg-blue-600 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                {option === 'document' ? 'This document' : 'All documents'}
              </button>
            ))}
          </div>
          {path.length > 0 && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={handleExportPdf}>
                Export as PDF
              </Button>
              <Button variant="secondary" onClick={handleNewConversation}>
                New conversation
              </Button>
            </div>
          )}
        </div>
      )}
      {hasReadyDoc && !deviceOnly && keyConfig?.keySource === 'shared' && (
        <label className="mb-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <input
            type="checkbox"
            checked={diagramImagesEnabled}
            onChange={(e) => handleToggleDiagramImages(e.target.checked)}
            className="h-4 w-4 cursor-pointer"
          />
          Send a page image when a matched chunk looks like it has a diagram
        </label>
      )}
      {hasReadyDoc && !deviceOnly && isGeminiEffective && (
        <label className="mb-2 flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400">
          <input
            type="checkbox"
            checked={webSearchEnabled}
            onChange={(e) => handleToggleWebSearch(e.target.checked)}
            className="mt-0.5 h-4 w-4 cursor-pointer"
          />
          <span>
            Allow Gemini to search the web (Experimental)
            <span className="block text-slate-400 dark:text-slate-500">
              Lets Gemini check the live web when useful. Not yet verified end to end with a billing-enabled
              API key, so it may not work.
            </span>
          </span>
        </label>
      )}
      <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
        <input
          ref={queryInputRef}
          id={QUESTION_INPUT_ID}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          disabled={!canQuery || busy}
          placeholder={placeholder}
          aria-label="Question"
          className="min-h-11 flex-1 rounded border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-950 dark:disabled:text-slate-600"
        />
        <Button type="submit" loading={busy} disabled={!canQuery || busy || !query.trim()}>
          {busy ? 'Searching…' : 'Search'}
        </Button>
      </form>

      {error && (
        <StatusBanner variant="error" className="mt-2">
          {error}
        </StatusBanner>
      )}

      {diagramFallbackNote && (
        <StatusBanner variant="warning" className="mt-2">
          {diagramFallbackNote}
        </StatusBanner>
      )}

      {rerankModelProgress != null && (
        <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
          Downloading the reranking model (one time, cached after this) —{' '}
          {rerankModelProgress.loaded !== undefined && rerankModelProgress.total
            ? `${formatBytes(rerankModelProgress.loaded)} of ${formatBytes(rerankModelProgress.total)} (${rerankModelProgress.percent}%)`
            : `${rerankModelProgress.percent}%`}
        </p>
      )}

      {/* v1.3: stage, skeleton / streamed text, Stop. Searching happens before the turn exists. */}
      {stage !== null && (stage === 'searching' || (awaitingAnswer && !leafTimedOut && isLive)) && keyConfig !== null && (
        <AnswerProgress
          stage={stage}
          provider={keyConfig.keySource === 'shared' ? 'Gemini' : PROVIDER_LABELS[keyConfig.provider]}
          streams={canStream(keyConfig, isGeminiEffective && webSearchEnabled)}
          nonStreamingNote={keyConfig.keySource === 'own' && !canStream(keyConfig, false)}
          text={streamText !== null && streamText.turnId === leaf?.id ? streamText.text : ''}
          renderText={(t: string) => {
            // v1.8: labels appear as each paragraph completes; raw tags never show.
            const analysed = analyseAnswer(t, false, liveProv !== null && liveProv.turnId === leaf?.id ? liveProv.ctx : { sent: [], idf: () => 1 })
            return <AnswerParagraphs paragraphs={analysed.paragraphs} infos={analysed.infos} cite={{ labels: new Set() }} />
          }}
          imageIncluded={pendingImage?.turnId === leaf?.id}
          onStop={
            stage === 'searching'
              ? undefined
              : () => {
                  // Stop unmounts with this panel: move focus first, so it never drops to <body>.
                  answerAreaRef.current?.focus()
                  stopRef.current?.abort()
                }
          }
        />
      )}

      {leafTimedOut && isLive && leaf?.status === 'timed-out' && (
        <StatusBanner variant="warning" className="mt-4 items-center">
          <span className="flex flex-wrap items-center gap-2">
            This is taking longer than expected.
            <Button variant="secondary" onClick={() => void handleRetry()}>
              Try again
            </Button>
          </span>
        </StatusBanner>
      )}

      {/* The current answer, a restored turn's outcome, and this session's live failure
          region. tabIndex -1: focusable by script only (see handleRetry). */}
      <div id="answer-area" ref={answerAreaRef} tabIndex={-1} className="focus:outline-none">
        {/* The source's own solution needs no model call, so it shows whatever the answer's fate. */}
        {leaf?.sourceMatch?.kind === 'verbatim' && !unitShown && (
          <div className="mt-4">
            <SourceExample match={leaf.sourceMatch} fileName={titleFor(leaf.sourceMatch.documentId)} />
          </div>
        )}
        {leaf?.status === 'answered' && (
          <div className="mt-4 space-y-2 rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
            {controlsFor(leaf)}
            <TurnAnswer turn={leaf} text={answerFor({ groundedSession }, leaf)} onCite={citeHandler(leaf)} />
            {leaf.verify && <CheckLine verify={leaf.verify} />}
            <AnswerFigures state={figures} titleFor={titleFor} />
            {leaf.sourceMatch?.kind === 'method' && !unitShown && (
              <SourceExample match={leaf.sourceMatch} fileName={titleFor(leaf.sourceMatch.documentId)} />
            )}
            {leaf.docLabels.length > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {leaf.docLabels.map((d) => `Doc ${d.label} = ${titleFor(d.documentId)}`).join(' · ')}
              </p>
            )}
            {grounded?.webSources && grounded.webSources.length > 0 && <WebSources sources={grounded.webSources} />}
            {grounded?.searchEntryPointHtml && (
              // Google's Grounding ToS (ai.google.dev/gemini-api/terms#grounding-with-
              // google-search) requires displaying this "Search Suggestions" widget
              // alongside any grounded result shown to an end user. Google's docs never
              // state this HTML is safe to inject unsanitized (checked directly — see
              // SECURITY_REVIEW.md), so it's sanitized before render like any other
              // externally-sourced content reaching this origin's DOM. Kept in memory for
              // this session only (chatStore.groundedSession), never stored.
              <div dangerouslySetInnerHTML={{ __html: sanitizeGroundingHtml(grounded.searchEntryPointHtml) }} />
            )}
            <TurnReceipt turn={leaf} />
          </div>
        )}

        {leaf !== null && leaf.status !== 'answered' && (!isLive || leaf.status === 'local') && (
          <div className="mt-4 space-y-2">
            {controlsFor(leaf)}
            {restoredOutcome(leaf, true)}
            <TurnReceipt turn={leaf} />
          </div>
        )}

        {/* This session's pending or failed leaf: Edit stays available ("Try again" below
            re-sends the same turn; Regenerate is for answers only). */}
        {leaf !== null && leaf.status !== 'answered' && leaf.status !== 'local' && isLive && <div className="mt-4">{controlsFor(leaf)}</div>}
        {leaf !== null && leaf.status === 'interrupted' && isLive && <div className="mt-2">{restoredOutcome(leaf, true)}</div>}

        <div aria-live="polite" aria-atomic="true">
          {liveError && (
            <StatusBanner variant={liveError.severity} className="mt-4" inLiveRegion>
              <span className="block">{liveCopy?.message ?? liveError.message}</span>
              {liveCopy?.lines.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
              {/* The live region's only change after it appears: once, at zero. */}
              {liveTiming && retryReady && <span className="block">You can try again now.</span>}
              <span className="block">Showing raw matched passages below.</span>
              {liveTiming ? (
                <span className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    aria-disabled={retryReady ? undefined : true}
                    className="aria-disabled:cursor-not-allowed aria-disabled:text-slate-400"
                    onClick={() => {
                      if (retryReady) void handleRetry()
                    }}
                  >
                    {retryReady ? FAILURE_ACTION_LABELS.retry : `${FAILURE_ACTION_LABELS.retry} at ${formatClock(liveTiming.retryAt)}`}
                  </Button>
                  {offerOwnKey && (
                    <Button variant="secondary" onClick={() => onFailureAction?.('use-own-key')}>
                      {FAILURE_ACTION_LABELS['use-own-key']}
                    </Button>
                  )}
                </span>
              ) : (
                answerAction && (
                  <Button
                    variant="secondary"
                    className="mt-2"
                    onClick={() => (answerAction === 'retry' ? void handleRetry() : onFailureAction?.(answerAction))}
                  >
                    {FAILURE_ACTION_LABELS[answerAction]}
                  </Button>
                )
              )}
            </StatusBanner>
          )}
        </div>
        {/* Outside the live region and aria-hidden: a per-second change must never be
            announced. The absolute time above is what assistive tech reads. */}
        {liveTiming?.tick && countdown && !countdown.ready && (
          <p aria-hidden="true" className="mt-1 text-xs tabular-nums text-slate-600 dark:text-slate-400">
            Try again in {formatRemaining(countdown.remainingMs)}
          </p>
        )}

        {/* This session's own failed, timed-out or in-flight answer: its receipt sits under
            the live region (the banner above it is what gets announced). */}
        {leaf !== null && leaf.status !== 'answered' && leaf.status !== 'local' && isLive && leaf.egress.length > 0 && <TurnReceipt turn={leaf} />}
      </div>

      {leafUnits && (leaf?.status === 'answered' || leaf?.status === 'local') && (
        <MatchedUnit ctx={leafUnits} titleFor={titleFor} isNote={(id) => sourceFor(id) === 'note'} onOpenPage={openUnitPage} />
      )}
      {leaf?.status === 'local' && (
        <div className="mt-3">
          <AnswerFigures state={figures} titleFor={titleFor} />
        </div>
      )}

      {pastTurns.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-300">
            Conversation ({pastTurns.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {pastTurns.map((turn) => (
              <li
                key={turn.id}
                className="space-y-2 rounded border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"
              >
                {controlsFor(turn)}
                {turn.status === 'answered' ? (
                  <>
                    <TurnAnswer turn={turn} text={answerFor({ groundedSession }, turn)} onCite={citeHandler(turn)} />
                    {turn.docLabels.length > 0 && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {turn.docLabels.map((d) => `Doc ${d.label} = ${titleFor(d.documentId)}`).join(' · ')}
                      </p>
                    )}
                    {groundedSession.get(turn.id)?.webSources?.length ? (
                      <WebSources sources={groundedSession.get(turn.id)!.webSources!} />
                    ) : null}
                    {groundedSession.get(turn.id)?.searchEntryPointHtml && (
                      <div
                        dangerouslySetInnerHTML={{
                          __html: sanitizeGroundingHtml(groundedSession.get(turn.id)?.searchEntryPointHtml as string),
                        }}
                      />
                    )}
                  </>
                ) : (
                  restoredOutcome(turn, false)
                )}
                <TurnReceipt turn={turn} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {leafSources && leafSources.chunks.length > 0 && (
        <details className="mt-4" open={leaf?.status !== 'answered'}>
          <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-300">
            Sources ({leafSources.chunks.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {leafSources.chunks.map(({ chunk, score }) => {
              const unit = leafUnits?.hits.find((h) => h.chunk.id === chunk.id)?.unit
              if (unit) {
                return (
                  <li
                    key={chunk.id}
                    data-source-unit={unit.id}
                    className="rounded border border-slate-200 p-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-300"
                  >
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">{titleFor(unit.documentId)}</span> ·{' '}
                      {unitPages(unit)} · score {score.toFixed(3)}
                      {unit.kind === 'toc' && ' · table of contents'}
                    </p>
                    <p className="mt-1 break-words font-medium text-slate-900 dark:text-slate-100">{unit.title}</p>
                    <UnitText unit={unit} />
                  </li>
                )
              }
              return (
              <li
                key={chunk.id}
                className="rounded border border-slate-200 p-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                <p className="mb-1 text-xs text-slate-500 dark:text-slate-400">
                  <span
                    title={sourceFor(chunk.documentId) === 'note' ? 'From the Notes tab — OCR extracted' : 'From the Documents tab — local only'}
                  >
                    {sourceFor(chunk.documentId) === 'note' ? '📝' : '📄'}
                  </span>{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-300">{titleFor(chunk.documentId)}</span> ·
                  page {chunk.page} · score {score.toFixed(3)}
                  {isDiagramLikely(chunk) && (
                    <span title="This page may contain a diagram, chart, or figure"> · 📊 may contain a diagram</span>
                  )}
                </p>
                {chunk.text}
              </li>
              )
            })}
          </ul>
        </details>
      )}
      {leafSources && leafSources.chunks.length === 0 && leaf?.citations.length === 0 && (
        <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">No chunks found.</p>
      )}
      {leafSources && !leafSources.complete && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          Some sources for this answer came from a document that has since been deleted.
        </p>
      )}

      {citeTarget && (
        <CitationDialog
          target={citeTarget}
          fileName={titleFor(citeTarget.documentId)}
          note={sourceFor(citeTarget.documentId) === 'note'}
          onClose={() => setCiteTarget(null)}
        />
      )}

      <SessionReceipts />
    </div>
  )
}

/** v1.8 verify: shown only when an independent recomputation disagrees with the book. Hedged
 * and labelled AI — the book may have a misprint, or the model may be wrong. */
function CheckLine({ verify }: { verify: { book: number; model: number } }) {
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10000) / 10000))
  return (
    <p data-check-line className="rounded border-l-4 border-violet-500 bg-violet-50 px-3 py-2 text-sm text-violet-950 dark:border-violet-400 dark:bg-violet-950 dark:text-violet-100">
      <span className="mr-2 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-violet-300 dark:ring-violet-800">AI — not from your notes</span>
      Check this: solving it again gave {fmt(verify.model)}, where your notes give {fmt(verify.book)}. Either could be wrong — worth working through
      the last step yourself.
    </p>
  )
}
