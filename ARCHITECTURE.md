# ARCHITECTURE.md — PocketRAG

Claude reads this file at the start of every session to orient itself in the codebase.
Keep this updated as the project evolves.

---

## Stack
| Layer | Technology | Why chosen |
|-------|-----------|------------|
| Frontend | React + Vite + TypeScript | Fast dev loop, no server needed for a browser-only app |
| Styling | Tailwind CSS v4, no config file (CSS-first `@theme`) | Utility-first, no CSS-in-JS runtime cost |
| Design system | Minimalist Swiss, light+dark (`prefers-color-scheme` only, no manual toggle) | Session 14 — matches a privacy-focused local-first tool's "professional tool" positioning; see AGENTS.md Session 14 for the full rationale and `src/components/ui/` for the shared `Button`/`StatusBanner` primitives |
| Icons | `@phosphor-icons/react` | Session 14's one new dependency — the app previously had zero icons beyond a Unicode `✕` |
| Font | Inter, self-hosted (`public/fonts/`) | Not Google Fonts CDN — avoids a third-party request on every load, consistent with this app's local-first posture |
| State | Zustand | Minimal cross-component state without Redux boilerplate |
| PDF parsing | pdf.js | Runs entirely client-side via WASM, no server upload |
| Embeddings | `@huggingface/transformers` (Xenova/multilingual-e5-small, q8, pinned commit — since v1.1; was all-MiniLM-L6-v2) | Runs in-browser via WebGPU/WASM in a Worker, keeps documents local. Not `@xenova/transformers` — that package is deprecated and pulled in a critical protobufjs RCE via its bundled onnxruntime-web; `@huggingface/transformers` is the maintained successor, same API, same model IDs |
| Storage | IndexedDB (via `idb`) | Persistent client-side storage for documents/chunks/vectors |
| Answer composition | Cloudflare Worker (TS) + Gemini 3.5 Flash-Lite | Only network hop; sees retrieved snippets + question, never the source file. Model pinned to 3.5 — `gemini-2.5-flash-lite` (originally specified) 404s as "no longer available to new users" for this project's API key |

---

## Folder Structure
```
pocketrag/
├── src/
│   ├── components/          # v1.9 shell: TopBar, Sidebar (ConversationList, DocumentList,
│   │                         # Add documents → DropZone + NotesDropZone), ChatThread → TurnView,
│   │                         # Composer, SourcePanel, SettingsDrawer (ByokPanel), useAskFlow;
│   │                         # Receipts, UnitView, PageImages, LandingPage, PrivacyPage;
│   │                         # ui/ Button, IconButton, Popover, InfoTip, Switch, StatusBanner
│   ├── lib/                  # Pure logic — retrieval (retrieval.ts, bm25.ts, reranker.ts,
│   │                          # similarity.ts, conversation.ts), ingestion (pdf.ts, chunker.ts,
│   │                          # pageRender.ts, sessionFiles.ts), persistence (db.ts,
│   │                          # historyDb.ts, embeddingClient.ts), network (egress.ts,
│   │                          # answerRequest.ts, ocrRequest.ts, apiError.ts, models.ts),
│   │                          # UX state
│   │                          # (errorTaxonomy.ts, queryScope.ts, diagramHeuristic.ts,
│   │                          # landingVisitSetting.ts, tryAsking.ts, turnStatus.ts),
│   │                          # export (exportConversation.ts)
│   ├── store/                # documentStore.ts, chatStore.ts (Zustand)
│   └── workers/              # embedding.worker.ts, backend.ts, embedding.types.ts,
│                              # ortPin.ts (pinned ONNX Runtime version + jsDelivr path)
├── public/                   # favicon, self-hosted fonts, _headers (CSP + security headers)
├── e2e/                      # Manual Playwright checks (global install, not a dependency)
├── eval/                     # Retrieval eval (npm run eval): fixtures, generated PDFs, results
├── worker/                   # Cloudflare Worker — separate npm project, separate deploy
│   └── src/                  # index.ts, validate.ts, prompt.ts, labels.ts, grounding.ts,
│                              # rateLimit.ts, region.ts, breaker.ts, cors.ts, discord.ts,
│                              # providers/{gemini,openai,anthropic,grok,openrouter}.ts
├── scripts/                  # check-bundle-size.mjs (build-time Pages size guard)
├── README.md
├── CLAUDE.md
├── AGENTS.md
├── ARCHITECTURE.md
├── SECURITY_REVIEW.md
├── SKILLS.md
└── TODO.md
```

---

## Key Files
| File | Purpose |
|------|---------|
| `src/lib/pdf.ts` | pdf.js text extraction (main thread) — returns per-page text (`PageText[]`), not one joined string |
| `src/lib/chunker.ts` | Token-aware overlapping chunking — pure function, takes an injected `Tokenizer` (real subword counts, exact original text preserved via char offsets). Called once per page by the Worker, so a chunk never spans a page boundary |
| `src/lib/similarity.ts` | Cosine similarity for already-normalized vectors |
| `src/lib/retrieval.ts` | `rankChunks()` — pure cosine-ranking over an array of `{embedding}` objects, generic over the chunk shape |
| `src/lib/pageStructure.ts` | v1.7 reading engine, pure: lines from pdf.js items (two columns read left then right; stacked fractions joined), body size, headings, unit markers, running headers/footers, TOC pages, page labels, units across pages, problem↔solution links, caption-driven figures, char→unit map |
| `src/lib/units.ts` | v1.7 retrieval over units: `rankWithUnits()` (shared by QueryPanel and the evals), `rankUnits()` (title boost, TOC out of the top 3), `unitPassages()` (whole unit within the Worker budget, truncation markers, linked solution), `secondHop()`, `resolveUnits()` |
| `src/lib/provenance.ts` | v1.8, pure: splits an answer into paragraphs of `<ai>` / non-AI runs (partial tags held back while streaming), labels each paragraph notes / method / ai / uncited / plain against the passages actually sent (valid citation + IDF lexical support ≥ 0.7 + new-number check), computes the answer status (5 states), neutralises passage text (`neutralizePassage`) and strips tags from history |
| `src/lib/markdown.ts` + `src/components/Markdown.tsx` | v1.8 in-house Markdown subset parsed to data and rendered as React elements: headings, paragraphs, one list level, fenced code, pipe tables, bold/italic/code, http(s) links (`rel="noopener noreferrer nofollow"`), `$…$`/`$$…$$`/`\(…\)`/`\[…\]`/bare `\frac{…}` maths. No raw HTML, no images, no autolinks |
| `src/lib/math.ts` | v1.8 KaTeX (`output: 'mathml'`, `trust: false`, `throwOnError: false`, `strict: 'ignore'`, `maxExpand: 1000`, `maxSize: 10`) → DOMPurify MathML profile (`FORBID_ATTR: ['style']`, annotation contents dropped). Feeds the one v1.8 raw-HTML sink (`Markdown.tsx` MathSpan) |
| `src/lib/answerSettings.ts` | v1.8 "Let AI fill gaps" (on by default), localStorage; in Settings › Answers |
| `src/components/UnitView.tsx` | v1.7 matched unit as page-region crops (v1.9: click → source panel; crops through the LRU bitmap cache, released off-screen), linked solution card, collapsed "Text view" |
| `eval/reading.eval.ts`, `eval/units.eval.ts`, `eval/structureLoad.ts` | v1.7 acceptance on the local real-world PDFs (`math.pdf`, `ids.pdf`, gitignored) and the v1.6-vs-v1.7 regression check on the generated fixtures; `e2e/step-l-reading.cjs`, `e2e/step-l-memory.cjs` for the browser and memory |
| `src/lib/db.ts` | IndexedDB via `idb` (v2 since v1.7: + `units` store, `documentId` index; v1 → v2 creates it and touches nothing else): `documents` + `chunks` object stores, `documentId` index on chunks. `saveDocument()`, `getChunksForDocument()` (this-document scope), `getAllChunks()` (all-documents scope), `getAllDocuments()` (restore-on-reload), `deleteDocument()` (atomic readwrite over both stores, via the `documentId` index). `requestPersistOnce()` asks for `navigator.storage.persist()` once per session, on the first document or chat-turn save. A failed open isn't cached, so the next call retries |
| `src/lib/historyDb.ts` | Chat history in its own IndexedDB database, `pocketrag-history` (see Key Architectural Decisions): `conversations` + `turns` stores, turns linked into a tree by `parentId`. `saveTurn()` (turn + conversation in one transaction, grounded answer dropped), `getConversations()`, `getTurns()`, `deleteConversation()`, `deleteAllHistory()`, `sweepInterruptedTurns()` |
| `src/store/chatStore.ts` | Zustand store over `historyDb.ts`: `startTurn()` persists the turn as `pending` and returns the `history` / `docLabels` / blend question for its request; `settleTurn()`, `retryTurn()`, `appendEgress()`, `selectBranch()`, deletes. An in-flight map lets a request settle and save after the user switches conversations. Grounded results live only in its in-memory `groundedSession` map. `restore()` lists conversations and opens the most recent one |
| `src/lib/egress.ts` | The one place the app makes network requests: `egressFetch()` (Worker calls) and `downloadFetch()` (transformers.js `env.fetch`). Records each request (host, payload categories and counts, bytes, timing, outcome) to an `onRecord` sink — a turn's `appendEgress` for an answer — or the session log (capped at 200, never takes answers). `egress.bypass.test.ts` fails on a raw `fetch(` / XHR / beacon / WebSocket / EventSource anywhere else in `src/` |
| `src/lib/receipts.ts` | Plain-language text for the Receipts view: contents ("3 passages from your documents"), status, size, duration, destinations, the one-line total per answer. Pure |
| `src/lib/allowedDestinations.ts` | `connect-src`'s destinations with plain labels, for the Receipts limits section — a compiled copy; `allowedDestinations.test.ts` fails if it drifts from `public/_headers` |
| `src/lib/queryScope.ts` | v1.9 `readyInScope()` / `canRunQuery()` over `documentStore.scopeIds` (empty = all documents) |
| `src/lib/embeddingClient.ts` | Main-thread singleton wrapper around the embedding Worker (typed postMessage protocol): `embedDocument()` and `embedQuery()` |
| `src/workers/embedding.worker.ts` | Loads tokenizer + model, chunks each page, embeds, and separately embeds single query strings — all model logic lives here, never on the main thread |
| `src/workers/backend.ts` | `resolveBackend()` — pure, worker-independent WebGPU/WASM detection and fallback logic, unit-tested without a browser |
| `src/store/documentStore.ts` | Zustand store: `documents: DocEntry[]` (per-document id/fileName/status/progress/chunkCount), `selectedId`, plus session-global backend + model-progress. Actions: add/update/remove/restore/select |
| `src/components/DropZone.tsx` | Drag-and-drop + browse; queues a whole batch up front, then embeds one document at a time. `processFile` resolves (never rejects) on ready or error so one bad file can't block the rest. Auto-selects the first ready doc |
| `src/components/DocumentList.tsx` | v1.9: one library for PDFs and notes (kind icon, pages or passages, status, progress); row menu: Re-read for better results (only before `STRUCTURE_VERSION`), Improve reading (OCR) (only with low-confidence pages, per-page consent), keep / don't keep the PDF, Remove (confirm with the citing-turn count) |
| `src/components/useAskFlow.ts` | v1.9: the former QueryPanel logic, moved unchanged in step 1 — scope → embed query → rank → `chatStore.startTurn` → POST/stream → settle; retry, Explain this, edit/regenerate/branch navigation, export, live failure state. Called once by `AppShell` (App.tsx) and handed to the panes as `f` |
| `src/components/Composer.tsx` | v1.9: CSS-only auto-growing textarea (`.grow-wrap` in index.css mirrors the value in `data-value`; no inline style), Enter sends / Shift+Enter newline, Ask / Stop, scope chip (Popover with checkboxes), This device only chip, retry countdown line |
| `src/components/SourcePanel.tsx` | v1.9: the cited page with highlight, previous/next cited page, Page / Text / Sources tabs, "p. 20 · PDF page 26"; column ≥1280, overlay 768–1279, bottom sheet <768; Esc closes, focus returns (`uiStore.sourceOpener`) |
| `src/components/SettingsDrawer.tsx` | v1.9: modal `<dialog>` drawer that stays mounted (the key lives in ByokPanel state): Privacy (This device only, keep PDFs + size, receipts summary, This session, Your data), Answers (Let AI fill gaps, active model), Your API key, About (version, backend, privacy, GitHub) |
| `src/store/uiStore.ts` | v1.9 session-only layout state: sidebar collapsed / drawer open, settings open, source panel view + opener |
| `src/lib/bitmapCache.ts`, `src/components/useCached.ts` | v1.9 LRU of drawn crops/figures: in-use entries never closed, idle ones closed beyond 24 bitmaps; `useCached` releases on scroll-away and `BitmapCanvas released` shrinks the backing store at the same aspect |
| `src/lib/contrast.test.ts` | v1.9: parses the `--pr-*` tokens in index.css; text ≥ 4.5:1, control borders / rules / focus rings ≥ 3:1, light and dark |
| `src/components/ConversationList.tsx` | v1.9: `NewChatButton`; searchable chat list with a row menu (Rename via `chatStore.renameConversation`, Delete with an inline confirm; focus to the next row or the heading); `DataControls` (Settings › Privacy: Delete all chat history, Delete everything — focus to the Your data heading) |
| `src/components/Receipts.tsx` | `TurnReceipt` (per answer: one row per request, retries included, total, the limits statement and allowed destinations) and `SessionReceipts` (downloads, OCR uploads, model-list checks). Rows carry `data-egress-id` / `data-host` / `data-final-host` for the e2e reconciliation |
| `src/components/TurnAnswer.tsx` | v2.0: an answer's paragraphs; notes-backed text plain, each contiguous run of the rest one block with a thin rule and one "Written by AI" chip (`turnStatus.aiBlocks`) |
| `src/lib/turnStatus.ts` | v2.0 display of provenance (provenance.ts unchanged): the one status line, which paragraphs form AI blocks, the notes-backed text figures are drawn for, `shownUnits()` (a card only for a unit the answer cites or the instant path matched) |
| `src/lib/tryAsking.ts`, `src/components/EmptyThread.tsx` | v2.0 empty states: one centred dropzone with no documents; up to 4 "Try asking" questions from the stored units (questions/problems first, readable text only), no model, no network |
| `src/components/ByokPanel.tsx` | BYOK: key half (own-key switch, provider, uncontrolled key input) in Settings › Your API key; model half (Find a model, the picker, manual ID) portalled into Settings › Answers (v2.0). Grok/OpenRouter labelled "not tested yet". Key is component state only, never persisted |
| `src/components/NotesDropZone.tsx` | Notes drop zone (Add documents dialog) — per-file OCR consent prompt before anything uploads, no "remember my choice" shortcut |
| `src/components/LandingPage.tsx` | v2.0 first-visit landing: headline, three proofs from one real session over `figures-notes.pdf` (page crop `public/landing-page-crop.webp`, an AI sentence, a Receipt worded by `receipts.ts`), who it is for, one action |
| `src/components/ui/Button.tsx`, `ui/StatusBanner.tsx` | Shared primitives (Session 14 design system) — every action button and every error/warning/info banner in the app routes through these two |
| `src/lib/bm25.ts` | BM25 keyword scoring, fused with cosine similarity via Reciprocal Rank Fusion in `retrieval.ts`'s `hybridRankChunks()` |
| `src/lib/reranker.ts` | Client-side cross-encoder reranking (`Xenova/ms-marco-MiniLM-L-2-v2`) over the hybrid-search pool, with graceful fallback to hybrid-only results if reranking fails. English questions only since v1.1 (`shouldRerank`) |
| `src/lib/searchModels.ts` | v1.1: both search models with pinned Hugging Face revisions, the e5 query/passage prefixes, `EMBEDDING_MODEL_KEY` (stamped on each document), `shouldRerank()` (English-only reranking) |
| `src/lib/reindex.ts` | v1.1: re-embeds documents saved under an older embedding model from their stored passage text ("Updating search index"), one at a time, in one transaction per document; never writes back a document deleted meanwhile |
| `src/lib/sourceMatch.ts` | v1.1 worked-example fidelity: `findSourceMatch()` (verbatim / method / none, deterministic, thresholds from eval/), `expandToPage()` (display), `exampleForRequest()` (the widened example sent with `followMethod`) |
| `src/components/TurnView.tsx` | v1.9: one turn — question bubble with Edit, "From your notes" unit card, provenance runs, one-line `AnswerStatus` (+ label InfoTip), actions (Copy, Regenerate, ‹ n/m ›, Sources, Receipt popover). Loads its sources from its citations near the screen (`turnSources.ts`, `scrollRoot.ts`); the leaf wraps its answer in `#answer-area` |
| `src/components/SourceExample.tsx` | "From your notes (page N)" / "Method from your notes" block, quoted from IndexedDB; the method block carries the arithmetic warning |
| `eval/` | Retrieval eval (`npm run eval`): fixture source (`fixtures.ts`), generated PDFs (`fixtures/`, committed), the harness (`retrieval.eval.ts`), results (`results/`). Not part of `npm run test` |
| `src/lib/conversation.ts` | `buildRetrievalQuery()` — blends the immediately preceding question into retrieval only, never sent to the Worker as-is (see Key Architectural Decisions). Also the conversation-tree ops over `historyDb.ts` turns: `pathTo`, `childrenOf`, `latestLeafUnder`, `historyForRequest` (answered, non-grounded turns only), `previousQuestionFor`, `docLabelsFor` |
| `src/lib/answerRequest.ts` | `attemptAnswer()` — one answer attempt wrapped in an `AbortController` ~60s timeout, discriminated `{outcome}` return instead of throwing |
| `src/lib/errorTaxonomy.ts` | Maps every failure (rate-limit, provider-unavailable, network, corrupt-pdf, webgpu-unsupported, unknown) to a severity + plain-language message |
| `src/lib/apiError.ts` | `WorkerRequestError` + `parseWorkerErrorResponse` (status-gated `resetAt` / `code` / `source`), `FAILURE_CODES` (parity-tested against `worker/src/failureCodes.ts`), `failureAction()` |
| `e2e/step-b-failures.cjs` | Manual Playwright run (global install, not a dependency) against `vite preview`, route-mocked: each failure code's banner, action, focus target, and live-region placement; restored timed-out / failed / interrupted turns in extra tabs (outside every live region, retry adds a receipt row); one live `/models` call in its own route-free tab |
| `e2e/step-c-csp.cjs` | Manual Playwright run against any server that applies `public/_headers` (`wrangler pages dev`, a preview, or production): 15 app flows with Worker calls mocked (incl. chat history, grounded-history exclusion, deletes, model cache kept after Delete everything), CSP reports read off the `report-uri` request, and every cross-origin request reconciled against the Receipt / This-session rows; exits 1 on any violation except the allowlisted Gemini-widget `<style>`, or any unmatched request |
| `public/_headers` | Cloudflare Pages response headers: the enforced CSP (defined once, under `/*`) and the other security headers — see Key Architectural Decisions (Step C) |
| `src/workers/ortPin.ts` | The pinned ONNX Runtime version, its jsDelivr `dist/` path (must equal `_headers`' `connect-src` entry), and the recorded sha384 of each runtime file; `ortPin.test.ts` keeps all of it in step with `node_modules` and `_headers` |
| `src/lib/diagramHeuristic.ts`, `src/lib/pageRender.ts`, `src/lib/sessionFiles.ts` | Diagram-aware Q&A (Milestone 10): lexical diagram-likely detection, on-demand page-image rendering, and the session-only (never persisted) raw-`File` cache page rendering needs |
| `src/lib/figures.ts`, `src/lib/textLayout.ts`, `src/lib/pageView.ts`, `src/components/PageImages.tsx`, `src/components/useAnswerFigures.ts`, `src/components/SourcePanel.tsx` | v1.4: figure regions from the operator list, chunk-to-text-item ranges and highlight rectangles, local page rendering (crops, thumbnails, highlighted page), the answer's figures, and click-to-verify (v1.9: the source panel replaced the modal dialog) |
| `src/lib/landingVisitSetting.ts` | The landing-page-seen flag (localStorage), read synchronously so there is no flash |
| `src/lib/ocrRequest.ts` | Client-side call to the Worker's `/ocr` endpoint for notes transcription |
| `src/lib/exportConversation.ts` | v2.0 export: `collectExport()` gathers the whole conversation (status lines, every crop, sources, what was sent), `PrintView.tsx` lays it out for `window.print()`, `exportMarkdown()` writes the text-only file |
| `worker/src/index.ts` | Request router: `POST /answer`, `POST /models`, `POST /ocr` — CORS → rate limit → validate → dispatch to the selected provider → groundedness check (answer only) → JSON response |
| `worker/src/validate.ts` | Caps chunk count (5), per-chunk text length (2000 chars), history/doc-label array sizes, and OCR file size/MIME type server-side; pattern-checks BYOK `apiKey` (`API_KEY_PATTERN`) and `model` (`GEMINI_MODEL_PATTERN` / `MODEL_PATTERN`, `..` rejected for all) — never trusts the client |
| `worker/src/prompt.ts` | Grounded-QA prompt: answer only from passages, cite `(Doc N, page M)`, admit gaps |
| `worker/src/labels.ts` | `assignDocLabels()` — `Doc N` ↔ documentId map, frozen per conversation via an `existing` param (see Key Architectural Decisions) |
| `worker/src/grounding.ts` | `checkGrounding()` — citation-level groundedness heuristic over `(Doc N, page)` pairs |
| `worker/src/rateLimit.ts` | KV counter-per-IP-per-day — independent buckets per tier/endpoint (shared `/answer`, BYOK, `/ocr`). **Fails open** (Phase 3c): a KV `get`/`put` error is caught, reported, and the request goes to a weak per-isolate in-memory fallback counter with the same limits |
| `worker/src/breaker.ts` | Shared-tier Gemini circuit breaker (`cooldown:shared:gemini`), escalation, `nextMidnightIn` (Intl, `America/Los_Angeles`), and the retry fields a shared rate-limited 502 carries (Step D) |
| `src/lib/retryTiming.ts` | Client side of Step D: retry kind from the Worker's numeric fields, the time-bearing copy in the user's zone, and `startRetryCountdown` (wrapped by `src/components/useRetryCountdown.ts`) |
| `worker/src/region.ts` | `isRegionRestricted(request.cf.country)` — EU27 + IS/LI/NO + CH + GB; missing/unknown (undefined, `XX`, `T1`) allowed. Gates the shared tier only (Phase 3b) |
| `worker/src/providers/*.ts` | One file per BYOK provider (gemini, openai, anthropic, grok, openrouter) — each a thin, injectable-`fetch` wrapper around that provider's chat + model-list endpoints, same two-key-leak-test discipline |
| `worker/src/providers/errors.ts` | `providerError()` — the only way provider files throw: parses a non-2xx body for message/code, exact-key scrubs, caps at 200 chars, applies the prompt-echo guard, then drops the body. Also `redactKeys()`, the pattern backstop used at the log and Discord sinks |
| `worker/src/discord.ts` | Fire-and-forget (`ctx.waitUntil`) sanitized failure alerts to an optional webhook, suppressed per `(provider, endpoint, slot)` — 10 min for `shared`/`own`, 6 h for `shared-ratelimit` |

---

## Data Flow

**Ingestion:** Drag PDF → pdf.js extracts text per page (main thread) → pages posted
to the embedding Worker → Worker: load real tokenizer → chunk each page independently
(real per-atom token counts, page-scoped so a chunk never spans pages) → detect
WebGPU/WASM backend → load model (progress streamed) → embed each chunk (progress
streamed) → chunks + embeddings posted back → main thread renders proof (backend
badge, vector dimension, sample similarity) → main thread generates a `documentId`
and persists Document + Chunk records (with embeddings) to IndexedDB.

**Retrieval:** User types a question → query text posted to the same Worker
(`embed-query`) → single embedding returned → main thread pulls that document's
stored chunks back out of IndexedDB (`getChunksForDocument`) → `rankChunks()` cosine-
ranks them → top 3 rendered with page number and real score.

**Answer composition:** (v1.7+) the top units' passages — at most 5 × 2,000 characters,
10,000 characters of document text per request — POSTed to the
Cloudflare Worker's `/answer` endpoint → Worker rate-limits by `CF-Connecting-IP` (KV,
50/day) → validates and caps the input → builds a grounded-QA prompt → calls Gemini
3.5 Flash-Lite → runs a citation-level groundedness check on the response → returns
`{ answer, groundingWarning }` → frontend shows the answer as the primary result, with
a caveat banner if `groundingWarning` is true, and the raw ranked chunks underneath as
a collapsible "Sources" section. If the Worker call fails for any reason, the frontend
falls back to just the raw ranked chunks with a **visible** failure note — never a
silent swap.

Note: chunking happens **inside the embedding Worker**, not on the main thread as
Milestone 1's diagram had it — the real tokenizer is model logic (CLAUDE.md: "All
embedding/model logic runs inside a Web Worker"), so chunking moved with it once
Milestone 2 swapped in the real tokenizer. IndexedDB reads/writes happen on the
**main thread** — persistence isn't model logic, and `idb` needs no Worker isolation.

---

## Key Architectural Decisions
- **Browser-only ingestion:** PDF parsing and embedding happen entirely client-side
  so the source document never leaves the browser — only the network call at answer
  time sends retrieved snippets + question to the Cloudflare Worker.
- **Two-tab privacy model (planned, Milestone 9 — Handwritten/Scanned Notes):** the
  app will have two structurally separate tabs, not a single upload flow with a
  format-detection branch. The "Documents" tab is the existing PDF pipeline and stays
  100% local — nothing about its code path changes. The "Handwritten/Scanned Notes"
  tab is a distinct feature that explicitly uploads the file to a cloud OCR service,
  gated behind a per-file consent prompt ("this file will be uploaded for cloud OCR")
  before anything is sent. Keeping them as separate tabs/code paths — rather than one
  tab that sometimes uploads and sometimes doesn't depending on file type — is what
  keeps "Documents stays 100% local" a claim that's true by construction, not just by
  current behavior that a future change could quietly violate.
- **OCR'd documents (Notes tab) don't chunk deterministically across re-uploads of the
  same file**, unlike the Documents tab's typed-PDF pipeline (`pdf.js` text extraction
  is deterministic byte-for-byte). This is an expected property of LLM-based
  transcription — Gemini's exact transcribed text can vary slightly run to run, which
  shifts chunk boundaries/counts downstream — not a bug in `chunker.ts` or a regression.
- **Chunker takes an injected `Tokenizer` interface** (`{ countTokens(text): number }`)
  rather than importing `@huggingface/transformers` directly. Keeps `chunker.ts`
  pure and testable (unit tests use the real tokenizer directly in Node — no browser
  needed since tokenization, unlike inference, doesn't touch WebGPU/WASM), and lets
  the Worker supply the real model tokenizer at runtime.
- **Per-atom real token counts, not whole-string tokenization:** BERT's WordPiece
  tokenizer operates on already word/punctuation-split atoms, so summing per-atom
  token counts (from the same regex boundaries as Milestone 1) equals whole-string
  tokenization exactly (verified empirically) — this lets chunks keep byte-exact
  original text (case, punctuation, spacing) while `tokenCount` reflects real
  subword counts, instead of losing text fidelity to tokenizer `decode()`.
- **`resolveBackend()` extracted into its own pure function** (`src/workers/backend.ts`),
  independent of `self`/Worker globals, specifically so the three backend states —
  `webgpu`, `wasm-unavailable` (no adapter), `wasm-failed` (adapter acquired, pipeline
  init threw) — can be unit-tested deterministically with a mocked GPU. A real
  dedicated Worker has its own isolated `navigator`, which Playwright's
  `page.addInitScript` cannot reach from the main thread — browser-level mocking of
  WebGPU state doesn't work for Worker code, so this is the only reliable way to
  test the fallback branches without real WebGPU hardware.
- **Model download progress uses the `progress_total` event** from transformers.js's
  `progress_callback`, not the per-file `progress` events — gives one aggregate 0–100
  bar across all model files instead of jumping between files.
- **Embedding loop is per-chunk, not batched:** trades a little throughput for real,
  granular `embed-progress` events (`done`/`total`) instead of one opaque batch call.
- **Chunking moved to per-page, not whole-document:** `chunkText()` is called once
  per PDF page instead of once for the concatenated document. A chunk therefore
  never spans a page boundary, so page attribution is structurally unambiguous —
  no offset-range-to-page lookup needed. Trade-off: no chunk overlap carries across
  a page break (acceptable; a common real-world RAG chunking strategy, not a hack).
- **`rankChunks()` is generic over `{ embedding: number[] }`**, not tied to
  `ChunkRecord` — same function ranks IndexedDB-backed chunks now and could rank
  any other embedded-item shape later without change.
- **Retrieval reads from IndexedDB, not the in-memory Zustand chunks**, even though
  the just-embedded chunks are already in memory after upload. This proves the
  persistence round-trip actually works (write → read back → rank) and is what the
  restore-on-reload path (below) depends on — the in-memory array wouldn't survive.
- **Restore-on-reload (Milestone 6):** on load, `App` reads `getAllDocuments()` and
  merges them into the store as `ready` (persisted docs are fully embedded). Nothing is
  auto-selected — multi-document is the model now, so landing on the list is correct.
  `restoreDocuments` merges by id (appends only ids not already present) so it's
  idempotent under StrictMode's double-invoke and can't clobber a doc dropped in the
  same instant. Deliberately deferred back in Milestone 3 (asked the user rather than
  guessing multi-doc UX); the `documentId` foreign key meant no schema migration.
- **Retrieval scope toggle ("this document" vs "all documents"):** "this document"
  ranks `getChunksForDocument(selectedId)`; "all documents" ranks `getAllChunks()`
  (every stored chunk). `rankChunks` is scope-agnostic — it just ranks whatever pool it
  is handed, so scoping is enforced purely by *which* chunks are fetched, and a
  document-scoped query can never surface another document's chunk. Cosine scores are
  **directly comparable across documents** because every embedding is unit-normalized by
  the same model, so a single global ranking over the pooled chunks is meaningful (no
  per-document score normalization needed).
- **Gemini model pinned to `gemini-3.5-flash-lite`, not the floating
  `gemini-flash-lite-latest` alias:** the spec named `gemini-2.5-flash-lite`, which
  404s ("no longer available to new users") for this project's API key. Confirmed via
  the live models list and direct test calls before swapping — not guessed. Pinning to
  an explicit version means the model only changes when someone deliberately updates
  `MODEL_ID` in `worker/src/gemini.ts`, not silently when Google repoints "latest."
- **`worker/` is a fully separate npm project** (own `package.json`, `tsconfig.json`,
  `node_modules`), not part of the frontend's Vite/Vitest setup — it has a different
  runtime (Workers, not a browser), different ambient types
  (`@cloudflare/workers-types`, generated `Env` via `wrangler types`), and a genuinely
  separate deploy target.
- **Worker tests use plain Vitest with mocked KV and mocked `fetch`, not
  `@cloudflare/vitest-pool-workers`:** the user explicitly wanted the test suite
  runnable without a live Gemini call or a full Workers runtime. All Worker logic
  (`validate.ts`, `prompt.ts`, `grounding.ts`, `rateLimit.ts`, `gemini.ts`) is written
  as pure functions taking injected dependencies (a `KVLike` interface, an injectable
  `fetchImpl`) specifically to make this possible.
- **Multi-document citations via `Doc N` labels, frozen per conversation (Worker-owned):**
  with retrieval able to span multiple documents, a page number alone is ambiguous, so
  passages are labelled `[Doc N, Page M]` and the model cites `(Doc N, page M)`. The
  **Worker** is the single source of truth for the label mapping — `assignDocLabels()`
  (`worker/src/labels.ts`) assigns `Doc N` per distinct `documentId` in first-appearance
  order over that query's ranked chunks, and the Worker both builds the prompt and grounds
  against that same mapping. It returns the `label → documentId` map to the client, which
  joins `documentId → fileName` (known only in the browser) to render a legend under the
  answer (`Doc 1 = report.pdf · Doc 2 = notes.pdf`) and the Sources list. Filenames never
  leave the browser; only opaque `documentId` UUIDs are sent.
  **Superseded in Milestone 11 Phase C:** labels used to be generated fresh per answer and
  explicitly documented as NOT stable across queries — the same document could be `Doc 1`
  for one question and `Doc 2` for another. That's deliberately no longer true. The client
  now echoes back the `docLabels` map it last received (an optional `docLabels` field on
  `AnswerRequestBody`, capped server-side at `MAX_DOC_LABELS` and rejected outright if
  malformed or containing a duplicate `label`/`documentId`), and `assignDocLabels()` takes
  that map as an `existing` parameter: entries already in it are never reassigned or
  reordered, only appended to for documents seen for the first time in that call. A
  document is `Doc 1` for the rest of a conversation once assigned, even if a later
  question in between doesn't retrieve it. Numbering restarts at `Doc 1` only when the
  client-side conversation state resets (a page reload, or the explicit "Clear
  conversation" control added in Phase C2, below). The Worker remains the sole owner of
  the mapping — the client only ever echoes back what the Worker last told it, never
  invents label numbers itself. `checkGrounding()` needed no logic change for this: it
  only ever compares an answer against the *current* turn's `(label, page)` pairs, built
  fresh from that turn's chunks through whatever `labelOf` map resulted — whether a label
  is new or carried over from an earlier turn is invisible to it.
- **Conversation context — retrieval-query blending + prompt history (Milestone 11 Phase
  C2), two deliberately separate mechanisms:** (1) **Retrieval-query blending**
  (`src/lib/conversation.ts`'s `buildRetrievalQuery()`) folds the immediately preceding
  question — and only that one (`RETRIEVAL_HISTORY_TURNS = 1`) — into the query text used
  for embedding and BM25 matching (`hybridRankChunks`), so a vague follow-up like "what
  page is that on?" still retrieves the right chunk. This never crosses the wire — the
  literal, unblended question is still what the Worker answers, and the cross-encoder
  reranker (Phase B) also scores against the literal question, not the blended one, since
  reranking targets precision on what's actually being asked rather than recall. (2)
  **Prompt history** is the opposite: a capped list of recent `{question, answer}` pairs
  (`history` on `AnswerRequestBody`, `MAX_HISTORY_TURNS = 3`, truncated not rejected —
  this is content the app itself already produced/received, not attacker-controlled
  payload) that *does* cross the wire and gets interpolated into `buildPrompt()`'s
  "Conversation so far" section, shown to the model for context with an explicit "do not
  cite from this" instruction. Client-side, `QueryPanel.tsx` stores a capped
  (`MAX_STORED_TURNS = 10`) conversation-turn array; only the most recent
  `SENT_HISTORY_TURNS` (3) are sent on each request — the Worker independently re-caps to
  `MAX_HISTORY_TURNS` regardless. A "Clear conversation" control resets the turn list, the
  frozen `docLabels` map, and the current answer — restarting `Doc N` numbering — without
  touching document selection/scope, which are library state, not conversation state.
  **Grounding risk, documented as a known limitation rather than built around:** because
  the prompt now shows a prior answer's own citations, a model could echo one it recalled
  from history instead of from this turn's actual passages — `checkGrounding()` correctly
  flags this as `hasUnknownCitation` regardless, since `providedPairs` is always built
  fresh from *this turn's* chunks (see the doc-comment in `grounding.ts`).
- **Citation-level groundedness check (`checkGrounding`), not semantic verification:**
  from the Milestone 4 grill-me discussion — flags an answer if it cites a `(Doc N, page M)`
  pair that wasn't in the input passages (which now also catches citing a valid document but
  the wrong page, or a document that wasn't provided), or cites nothing at all without an
  explicit "not in the passages" disclaimer. A bare "page M" with no `Doc N` isn't treated
  as a citation for the unknown-citation check, but still counts as "some citation exists"
  so a well-cited answer isn't falsely flagged. Does not catch a real `(doc, page)` being
  cited with content that isn't actually there — that needs a second verification LLM call
  or human review, deliberately not built (would double Gemini usage against the free quota
  this rate limiter exists to protect). Documented as a known limitation, not silently absent.
- **Chunk count/text length capped server-side, not just validated:** the Worker
  truncates to 5 chunks / 2000 chars each rather than rejecting an oversized request —
  the honest client sends at most 5 passages of ≤2,000 characters (v1.7+), so this is purely an abuse/bug
  guard, not a user-facing validation error.
- **Rate limiter is a KV counter with `expirationTtl`, not exact:** `ponytail:`-marked
  in `rateLimit.ts` — KV `get` then `put` isn't atomic, so concurrent requests from the
  same IP in the same instant could both read the same count. Acceptable for abuse
  protection (soft cap), not for exact billing-grade accounting. Upgrade path: a
  Durable Object, if exact accounting is ever needed.
- **Embedding request latency observed at 30s–280s in this sandbox** (a real Gemini
  API call, not the model itself being slow to load — the model loads once and is
  cached). A follow-up investigation (Session 5) could not reproduce this under
  controlled testing (cold start, warm repeats, minimal and full-size prompts — all
  consistently under 1.5s); root cause remains unconfirmed.
- **`attemptAnswer()` (`src/lib/answerRequest.ts`) wraps one answer attempt in an
  `AbortController`-based ~60s timeout, returning a discriminated `{outcome}` instead
  of throwing** — mirrors `resolveBackend()`'s pattern (pure function, injectable
  dependency, no React/DOM coupling) so the timeout logic is unit-testable with a
  mocked hanging `fetch` and `vi.useFakeTimers()`, without rendering the component.
  On a first timeout, `QueryPanel` shows a "Try again" button that reuses the
  already-ranked chunks in memory — retry never re-embeds the query or re-reads
  IndexedDB. A second timeout on retry falls back to the same visible hard-failure
  note as any other failure, not another retry loop (deliberately: one friendly
  retry, then treat it like any other failure).
- **Frontend deployed via direct `wrangler pages deploy`, not Git integration:**
  the app is a pure static SPA (one page, no client-side router, no Pages Functions —
  the API is entirely the separate `pocketrag-answer` Worker), so there's no server
  logic on the Pages side needing a build pipeline beyond `npm run build`. Direct
  upload matches how the Worker was already deployed — one tool, one pattern, no
  GitHub integration to set up for a project this size.
- **`scripts/check-bundle-size.mjs` build-time guard, not a WASM-shrinking fix:**
  checked exact numbers against actual Cloudflare docs rather than assuming "under
  the limit" was good enough, then chose the lower-risk mitigation (loud build failure
  before the real cap) over a higher-risk, unverified binary swap. Step C later found
  that the 22.48 MiB wasm it was guarding was never fetched at runtime and stopped
  emitting it (see the Step C entry); the guard stays as a backstop for any asset.
- **Provider failures are classified, not passed through (Step A, `85a925d`).**
  `worker/src/index.ts`'s `classify()` turns a `ProviderError` (status + sanitized
  provider code + scrubbed message) into one of four codes, and the client gets a
  fixed string for that code — never provider text. HTTP status stays **502** for
  every provider failure (the frontend's `errorTaxonomy.ts` keys off it); `code`, and
  `source` (`shared`|`own`) on rate limits, are additive JSON fields that only pick a
  UI action (Step B, below). Checked in order:

  | Tier | Status / signal | `code` | Client copy |
  |---|---|---|---|
  | shared | 429 | `provider_rate_limited` (`source: shared`) | "The free shared tier is at capacity right now. Try again later, or use your own API key." |
  | shared | anything else, incl. network/shape errors | `provider_unavailable` | "The free tier couldn't respond right now. Try again in a moment, or use your own API key." |
  | own | provider code `API_KEY_INVALID` / `invalid_api_key`, or 401 / 403, or 400 whose message matches `/\bapi key\b/i` | `key_rejected` | "The provider rejected your API key. Check that it's correct, active, and has access to this model." |
  | own | 429 / 402 | `provider_rate_limited` (`source: own`) | "Your provider account hit its rate limit, quota, or credit balance. Wait a moment or check your plan." |
  | own | 400 / 404 / 413 / 422 | `request_rejected` | "The provider rejected this request. The selected model may not be available to your key; try another." |
  | own | ≥ 500 | `provider_unavailable` | "The provider couldn't respond right now. Please try again in a moment." |
  | own | any other status, or no status (network failure, bad response shape, empty answer) | `provider_unavailable`, *unclassified* | Same as above — except on an `EXPERIMENTAL_PROVIDERS` provider, where it's "This provider isn't fully supported yet…" (`/answer`) / "This provider's model list isn't available yet…" (`/models`) |

  The shared tier never says "your key" or "your request" — the key is ours. `/models`
  is always classified as `own`. Our own per-IP rate limit is separate: it returns
  429 before any provider call.
- **The UI shows the Worker's `error` verbatim; `code` only picks an action (Step B,
  `32e3d09`).** `src/lib/apiError.ts`'s `parseWorkerErrorResponse` reads fields by
  status — `resetAt` only on our own 429, `code`/`source` only on a 502, unknown values
  dropped — so a provider rate limit can never render as ours, and an older Worker
  with no `code` still shows its message with no action. `failureAction(code, source)`
  maps `key_rejected` → "Check your key", `provider_rate_limited` + `shared` → "Use
  your own key" (own → none), `request_rejected` → "Choose another model",
  `provider_unavailable` → "Try again". `FAILURE_CODES` lives in
  `worker/src/failureCodes.ts` and is copied (never imported) into `apiError.ts`;
  `src/lib/failureCodes.test.ts` fails if they drift. The key and chosen model stay in
  `ByokPanel`'s local state, so `QueryPanel`'s actions reach it through a
  `ByokPanelHandle` ref (`useImperativeHandle`, wired in `App.tsx`): check-key clears
  the picker (banner kept) and focuses the key input (key kept, re-findable without
  retyping); choose-model steps the picker down a rung (Phase 5a);
  use-own-key turns BYOK on and focuses the provider select; retry re-runs the answer
  and then focuses the question input. Failure banners render inside always-mounted
  `aria-live="polite" aria-atomic="true"` containers (`StatusBanner inLiveRegion`
  drops its own role so nothing is announced twice).
- **Automatic BYOK model picker (Phase 5a; replaced Step B's model select).** After the
  key's `/models` call, `src/lib/modelLadder.ts`'s pure `buildLadder(provider, models)`
  returns `{rungs (low → high, one per tier), recommendedIndex, routerChooses}`; ByokPanel
  shows one proposal at a time (Use this model / higher / lower, each step re-confirmed),
  never a list, and reports no key config until a model is confirmed. Rules live only in
  that file: family regexes + parsed versions, never a model id (so newer models in a
  known family are picked with no code change); allow-listed suffixes, so image/TTS/
  audio/live/embedding/codex/search variants and unknown families are ignored; stable
  over preview, bare id over `-latest` over a dated snapshot, then newest snapshot, then
  id (deterministic in any list order). Tiers: Gemini flash-lite/flash/pro, Anthropic
  haiku/sonnet/opus, OpenAI gpt-* nano/mini/base, Grok mini/base; the default is the
  Balanced tier (Grok: mini), else the nearest tier below. OpenAI's o-series is outside
  the gpt-* rule (the Worker sends only `{model, messages}`, which o-series accept, so
  this is a family choice, not a parameter clash). OpenRouter: the single rung
  `openrouter/auto` (accepted by the Worker's model pattern — it's in
  `fixtures/openrouterModelIds.ts`, which `validate.test.ts` runs through it), no
  higher/lower. No rung → "Couldn't pick a model automatically" + the manual input. The
  manual "Enter a model ID yourself" input uses `isValidModelId` (the Worker's pattern).
  `pickerReducer` holds the state; a `request_rejected` answer (choose-model) reopens the
  picker one rung lower (or the manual input when there's none below / the model was
  manual / OpenRouter), unconfirmed. `/models` is unchanged: ids + display names were
  enough to tier every provider. `defaultModelFor`/`PREFERRED_GEMINI_MODEL` are gone; the
  shared tier's pinned model (`providers/gemini.ts`) is untouched.
- **Privacy and terms page (Phase 5b).** An in-app view, `src/components/PrivacyPage.tsx`,
  shown when the hash starts with `#privacy` (so its `#privacy-…` section anchors keep it
  open); linked from the landing and app footers and the README. Not a static HTML file:
  the enforced CSP forbids inline style, and a static file can't reference Vite's hashed
  CSS. The app stays mounted under it (`hidden`), so an in-memory key and the open chat
  survive a visit. Its lists come from the code (`ALLOWED_DESTINATIONS`, `PROVIDERS` /
  `PROVIDER_HOSTS`) or from `src/lib/privacyFacts.ts`, and `privacyFacts.test.ts` renders
  the page and fails on drift: localStorage keys found in `src/` vs the listed ones, no
  `document.cookie`/`sessionStorage`, region codes parsed from `worker/src/region.ts`,
  providers vs `SUPPORTED_PROVIDERS`, no email address.
- **Model download failure (Phase 5b).** `embedding.worker.ts` tags every model/runtime
  load failure `modelDownload` (`tagLoad`), and `embeddingClient.ts` then terminates the
  embedding worker so the next request starts a fresh one. A retry inside the same worker
  can't work: transformers.js resolves a failed metadata fetch as `{exists: false}` and
  memoizes it module-wide (`memoize_promise.js`), and our own load promises stay cached
  too; found by the step-b blocked-host scenario, where the first fix made no new request. `classifyEmbeddingError`
  (`errorTaxonomy.ts`) turns it into "Couldn't download the search model. Check your
  connection or network blocking, then try again." The document row gets a Try again
  (`DocEntry.retry`) that re-runs the embedding step only — notes are never re-sent for
  OCR — and is disabled while any document is processing (the worker has one message
  handler). A query-time failure shows the same message; Search again re-attempts.
- **Enforced Content-Security-Policy (Step C, `2146f71` + `41931e3`, production
  `8c992a01`).** `public/_headers` sends one policy under `/*`. Every source below was
  measured, not assumed: a Playwright run of every flow under a deliberately strict
  report-only policy logged each request and each violation (including the ones raised
  inside the workers, which only reach `report-uri`), then the final policy was run
  report-only on a preview, enforced on the preview, then enforced in production.
  - `default-src 'none'` — everything not listed below is refused.
  - `script-src 'self' 'wasm-unsafe-eval' blob:` — `'self'` for the bundles and both
    workers; `'wasm-unsafe-eval'` because ONNX Runtime compiles its wasm (measured
    `wasm-eval` violation); `blob:` because transformers.js fetches ORT's `.mjs` and
    imports it from a `blob:` URL (`loadWasmFactory`). No `'unsafe-inline'`/`'unsafe-eval'`:
    `dist/` has no inline script and no `eval`/`new Function`.
  - `style-src 'self'` — Tailwind is a static file and the app sets no `style`
    attributes. Kept strict deliberately: React mirrors the BYOK API key into the
    input's `value` *attribute*, so injected CSS (e.g. `input[value^="sk-a"]` with a
    background URL) could leak it; strict `style-src` plus `img-src`/`font-src`
    `'self'` closes that path. The only report is Chromium flagging the Gemini
    search-suggestions widget's leading `<style>` while DOMPurify parses it — which
    DOMPurify then drops anyway, so nothing renders differently.
  - `img-src 'self'` (the favicon is the app's only image), `font-src 'self'`
    (self-hosted Inter), `worker-src 'self'` (the embedding and pdf.js workers are
    same-origin URL workers; no `blob:` workers).
  - `connect-src` — the Worker origin; `https://huggingface.co` plus `https://*.hf.co`
    (model files redirect to Hugging Face's CDN, e.g. `us.aws.cdn.hf.co`; removing it
    breaks embedding, and the violation report only names the pre-redirect
    `huggingface.co` URL); `https://*.huggingface.co` as a hedge for Hugging Face's
    older LFS CDN; and jsDelivr restricted to the exact ORT version path
    `https://cdn.jsdelivr.net/npm/onnxruntime-web@<ORT_VERSION>/dist/` (from
    `src/workers/ortPin.ts`). No `'self'`: the app makes no same-origin fetch.
  - `object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    and `report-uri /__csp-report` (a path nothing serves; it exists so the e2e can
    read reports — production violations are not collected).
  - Other headers: `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` (replacing
    Pages' default `strict-origin-when-cross-origin`; nothing reads the Referer),
    `Permissions-Policy` denying camera/mic/geolocation/payment/usb/serial/hid/midi/
    display-capture/browsing-topics, `Cross-Origin-Opener-Policy: same-origin`, and
    `! Access-Control-Allow-Origin` removing Pages' default `*` (nothing of ours is
    loaded cross-origin). `X-Content-Type-Options: nosniff` is Pages' default.
  - No COEP: cross-origin isolation (and with it threaded wasm) is a separate
    experiment, not part of this policy; COOP alone doesn't isolate the page, so ORT
    still runs single-threaded on the WASM path.
  - The CSP is defined exactly once: Pages comma-joins a header set by two matching
    rules, which for CSP would mean two policies enforced together.
- **ONNX Runtime stays on jsDelivr, at a pinned path (Step C).** transformers.js sets
  onnxruntime-web's `wasmPaths` to jsDelivr itself. Self-hosting was rejected: today's
  asyncify wasm (22.48 MiB) would fit, but transformers.js 4.3.x brings ORT 1.31 whose
  asyncify wasm is 25.62 MiB — over Pages' 25 MiB per-file cap — so self-hosting would
  block every future upgrade. Instead `vite.config.ts` resolves onnxruntime-web with the
  `onnxruntime-web-use-extern-wasm` export condition, which drops the bundle entry's
  `new URL()` fallback that made Vite emit an unused 22.48 MiB wasm into `dist/` (the
  largest `dist/` file is now pdf.js's 2.12 MiB worker). The jsDelivr files are not
  integrity-checked at runtime — see SECURITY_REVIEW.md §7 for why SRI was dropped.
- **Chat history lives in its own IndexedDB database, `pocketrag-history` (Phase 1,
  2026-10-19).** Not two new stores in `pocketrag` at version 2, because of rollback:
  if `pocketrag` went to v2 and Pages were rolled back to a build from before history,
  that build's `openDB('pocketrag', 1)` would throw `VersionError`, and `App.tsx`'s
  restore `.catch(() => {})` would show an empty library with every save failing and no
  error visible. With a separate database the older build never opens the history DB,
  and the documents DB stays at the version every build expects. The cost: no
  transaction spans both, so deleting a document can't cascade into history; turns hold
  only `chunkId`/`documentId` references, so a deleted document's text doesn't linger
  in history (an answer may still paraphrase it).
  - **Schema** (`historyDb.ts`, v1): `conversations` (`activeLeafId` = the branch
    shown) and `turns`. A turn has question, answer, status (`pending` / `answered` /
    `failed` / `timed-out` / `interrupted`), the Worker's full `docLabels` map after
    that turn, citations (chunk/document ids, page, rank, score — no text), scope, tier,
    provider, model (`null` on the shared tier: the Worker picks it and doesn't say),
    image/web-search flags, `webGrounded`, the Step A/B failure (`code`, `source`, HTTP
    status, and the Worker's fixed `error` copy, stored because the UI shows it verbatim
    and never rebuilds copy from `code`), and `egress` records (written by
    `chatStore.appendEgress`; empty until the UI passes `onEgress`, Phase 2b).
  - **Tree:** editing or regenerating a turn adds a sibling under the same `parentId`.
    A new turn's request `history` = the last 3 answered, non-grounded turns on its
    root-to-parent path; its echoed `docLabels` = the nearest answered ancestor's map,
    so each branch keeps its own consistent Doc N numbering. Retry after a failure
    reuses the same turn.
  - **Written `pending` before the request goes out**, so a tab that dies mid-request
    still leaves the turn. On load, `pending` turns older than `STALE_PENDING_MS` (5 min)
    become `interrupted`; younger ones may be another tab's request still in flight.
  - **Grounded answers are never persisted** — `saveTurn()` nulls `answer` whenever
    `webGrounded`, and `chatStore` keeps the answer, web sources and Search Suggestions
    in its in-memory `groundedSession` map (with the conversation id, so deleting any
    conversation frees its entries).
  - **In-flight turns** are tracked by id independent of the open conversation: a
    request that settles after the user switched conversations still saves to its own
    conversation, `turns` only mirrors the open one, and a turn whose conversation was
    deleted mid-request is dropped rather than re-saved.
    `webSources` and `searchEntryPointHtml` have no field at all. Grounded turns are
    also never sent upstream as `history`. Basis: the Gemini terms (SECURITY_REVIEW.md
    §1.1, correction).
  - **Migrations:** each future version is its own `if (oldVersion < N)` step in
    `upgrade()`. The upgrade is one versionchange transaction, so a throw rolls it back
    to the previous version with data intact (`historyDb.test.ts` checks this on
    fake-indexeddb). **Never await a non-IndexedDB promise inside `upgrade()`**: the
    transaction auto-commits and the migration is left half-done. If the open fails,
    history degrades to memory-only for the session; documents are unaffected. The
    connection closes itself when another tab opens a newer version (`blocking`), so
    that tab's upgrade isn't stuck — shipped in v1 because deployed builds can't be
    patched later.
  - **Storage:** quota, eviction and `persist()` behave per MDN's "Storage quotas and
    eviction criteria" (Chromium 60% of disk; Firefox best-effort min(10% of disk,
    10 GiB group); Safari 17+ ~60%). Eviction takes the whole origin at once, so
    documents, history and the model cache go together, and Safari deletes
    script-written data after 7 days without interaction. A failed write
    (`QuotaExceededError` or otherwise) only flips `chatStore.storage`; the
    conversation stays in memory.
- **Every outbound request goes through `src/lib/egress.ts` (Phase 1, 2026-10-19).**
  `egressFetch()` wraps the three Worker calls (`/answer`, `/models`, `/ocr`);
  `downloadFetch()` is installed as transformers.js's `env.fetch` in the embedding
  worker, which covers model files (`hub.js`) and ONNX Runtime's `.wasm`/`.mjs`
  (`cacheWasm.js`) on the normal path. Each request is recorded twice (in flight, then
  settled) with destination host, post-redirect host, via worker or direct, upstream
  provider, payload categories, UTF-8 body bytes, timing, HTTP status and outcome.
  An `/answer` record goes to the `onRecord` sink (`chatStore.appendEgress`, upserted by
  record id, so the settled copy replaces the in-flight one and each retry adds a row)
  and never to the session log — enforced in `recordEgress` itself, so nothing is listed
  twice. Everything else (`/ocr`, `/models`, model and runtime downloads) goes to the
  session log: memory only, capped at `MAX_SESSION_EGRESS` (200) with a `dropped`
  count, exposed as a snapshot + subscribe pair for `useSyncExternalStore`. `egress.ts`
  imports no store (the embedding worker bundles it). Model downloads stay
  session-level: they carry no user data, happen once per browser (cache hits never
  reach `env.fetch`), and can't be pinned to a turn without guessing. Each record also
  carries `counts` (passages, history turns, distinct document ids across chunks and
  `docLabels`) for plain-language receipts.
  - **Categories come from the body, not the caller:** a fixed map of top-level keys
    (`question` → question, `chunks` → passage text + document ids, `docLabels` →
    document ids, `history` → history, `image` → page image, `base64` → OCR file,
    `apiKey` → API key; `keySource`/`provider`/`model`/`mimeType` carry
    none). An empty value carries nothing. A key not in the map throws in dev and tests,
    so a new request field can't ship without a ledger decision; in production the
    request still goes out and is recorded `uncategorized`.
  - **Bypass guard:** `src/lib/egress.bypass.test.ts` scans every non-test `src/` file
    (comments stripped) for `fetch(`, `globalThis`/`window`/`self.fetch`,
    `XMLHttpRequest`, `sendBeacon`, `new WebSocket`, `new EventSource` outside
    `egress.ts`, and checks the worker still assigns `env.fetch`. A scan, not a lint
    rule, because `no-restricted-globals` misses `globalThis.fetch`.
  - **What it can't see:** ONNX Runtime's fallback path (when its cached load fails it
    re-fetches the `.wasm` with `XMLHttpRequest` and re-imports the `.mjs` with
    `import()`, neither through `env.fetch`); intermediate redirect hops; browser-
    initiated same-origin loads (app shell, fonts, pdf.js worker); navigations (a
    clicked web-source link, `window.open`); WebRTC. The enforced CSP is the bound on
    that gap: `connect-src` limits fetch/XHR/beacon/WebSocket/EventSource — from the page
    and both workers — to the Worker origin, Hugging Face, and the one pinned jsDelivr
    path, so ORT's XHR fallback can only reach a host the ledger already names, and
    `script-src` blocks the cross-origin `import()`. CSP covers neither navigations nor
    WebRTC. Details: SECURITY_REVIEW.md §8.
- **The Worker echoes `{provider, model}` on a successful `/answer` (Phase 2a, Worker
  `483afdc9`).** Additive fields on the 200 body only; error bodies are unchanged. There
  is no fallback chain on any tier — the dispatch makes exactly one provider call with
  exactly that model (a test pins the shared tier's echoed model to the single upstream
  URL) — so the echo is the model that answered. Exception: a provider-side router id
  (OpenRouter's `openrouter/auto`) is echoed as sent; the provider picks the model
  behind it, and only its response's own `model` field would say which. The client
  (`parseServedBy` in `answerRequest.ts`) keeps the echo only if the provider is in
  `PROVIDERS` and the model matches the Worker's `MODEL_PATTERN` character set; an older
  Worker's response simply has none. Receipts name the forwarded host from
  `PROVIDER_HOSTS` (`models.ts`), which `providers.test.ts` pins to each provider file's
  exported `API_BASE` — that hop is the Worker's own report, not something the browser
  observes.
- **Chat history UI and Receipts (Phase 2b; Phase 2c polish; production Pages
  `785e99d2` from `96b94cb`, 2026-10-23 — rollback target `8c992a01`).**
  - **Linear history.** `QueryPanel` shows the open conversation's active path; the
    tree and its branch ops exist in the store but have no UI yet. Every request's
    `history` comes from `chatStore` (never a grounded answer) — which also stops the
    old in-session behavior of sending grounded answers upstream. "Clear conversation"
    became "New conversation": the old one stays in the list until deleted.
  - **Restore on load** opens the most recent conversation without moving focus. A turn
    restored from an earlier session renders its stored failure / timeout /
    interruption *outside* the always-mounted live regions (`StatusBanner inLiveRegion`
    drops the role), so opening a conversation announces nothing stale; only this
    session's live turn uses the live region. A restored rate-limit failure shows the
    Worker's stored message without the stale "Resets at" time.
  - **Restored retry** rebuilds the request from the turn's citations
    (`getChunksByIds`), without a page image (never stored); if a cited chunk is gone,
    the action becomes "Ask again" (the question goes back in the input).
  - **Session-only UI state is keyed by turn id** (live failure banner, timeout banner,
    Sources, pending image / web-search choice), so switching conversations hides it
    without any reset logic.
  - **Focus never drops to `<body>`:** after Try again → the question input, or the
    answer area (`#answer-area`, `tabIndex=-1`) when the input is disabled; after
    delete-one → the next row (or the previous, else the list heading); after delete all
    / Delete everything → the list heading; after New conversation → the question input.
  - **Delete everything** clears the documents DB and the history DB (two databases, so
    two operations; a partial failure says which part failed), keeps the Cache API model
    files and the localStorage settings, and is disabled while any document is still
    being processed.
  - **Receipts** (`Receipts.tsx`): a native `<details>` per answer whose summary is the
    one-line total ("2 requests · 2 destinations · 6.2 kB sent"); one `<ol>` row per
    request with a `<dl>` of To / Served by / Then to (+ model) / Sent / Size; a
    double-rule total; the limits statement once per panel — its first part
    (`RECEIPT_LIMITS_TEXT`) always visible, the rest (`RECEIPT_NOT_SHOWN_TEXT`) inside the
    "What this doesn't show · where this page may send data (N)" disclosure with the
    allowed destinations from `allowedDestinations.ts`. Receipt-like styling inside the
    existing tokens (dashed rules, `tabular-nums`, uppercase micro-labels), no new fonts
    or dependencies.
  - **This session** groups rows by purpose + destination host (`<details
    data-egress-group>`, summary "Search model download · huggingface.co · 6 requests",
    failures counted), still one DOM row per record inside each group so the e2e
    reconciliation reads the same `data-host` / `data-final-host`; rows also carry
    `data-purpose`. Downloads (`via: 'direct'`) show no Size row: they carry nothing from
    the user. Embed vs rerank is classified by URL in `downloadFetch()`; the reranker
    loads lazily on the first question, so before one is asked every Hugging Face group
    is the search model.
  - **A not-retained grounded answer** (restored, `answer: null`) shows only the
    "Web-grounded answer, not retained (Google terms)" placeholder — no grounded /
    ungrounded banner (`TurnAnswer.tsx`, also the PDF export).
- **Copy and shareability (Phase 3a, production `1fd1b422` from `5efe65a`, 2026-10-23 —
  rollback target `785e99d2`).** The landing page and README say what an answer request
  carries (question, up to 3 passages [v1.8: up to 5 passages, ≤10,000 characters], up to 3 earlier turns, random document IDs, the
  opt-in diagram page image on the free tier), that it goes through PocketRAG's server,
  that the BYOK key passes through unsaved, and that first-run downloads see the IP
  address. The free-tier data-use line mirrors the Gemini API Additional Terms' "Unpaid
  Services" clause (effective 2026-03-23, quoted in AGENTS.md Session 36); re-check it
  when Google revises the terms. `index.html` carries the title, description, canonical,
  Open Graph and Twitter tags; `public/og-image.png` (1200×630) was rendered once from
  the landing page's `LockSimple` icon path and the self-hosted Inter font with the global
  Playwright (no project dependency); regenerate it the same way if the tagline changes.
  README screenshots live in `docs/screenshots/`. Tailwind scans Markdown and HTML too:
  after this change the CSS was byte-identical (`index-iACYgoQC.css`), so no utility came
  from the new text.
- **Shared tier refused in the EEA, Switzerland and the UK (Phase 3b, Worker `6beeb4b6`,
  Pages `f3f4aa6a`).** The Gemini API terms' Use Restrictions: "You may use only Paid
  Services when making API Clients available to users in the European Economic Area,
  Switzerland, or the United Kingdom." The shared key is unpaid, so `/answer` with
  `keySource: 'shared'` and every `/ocr` (always the shared key) return **403**
  `{ error, code: 'region_restricted' }` when `request.cf.country` is in
  `worker/src/region.ts`'s set. The check runs right after body validation (which is
  what says the request is shared) and before the rate-limit counter, any KV access or
  any provider call, so a refused request spends nothing; no log line or Discord alert
  is written, so the country and IP are never recorded. Missing or non-country values
  (local dev, `XX`, `T1`) fail open. BYOK `/answer` and `/models` are never checked. Copy:
  "The free shared tier isn't available in your region because of Google's terms. Use
  your own API key instead." — `/ocr` gets its own sentence without the own-key advice,
  since OCR has no own-key path. Client: `parseWorkerErrorResponse` reads
  `region_restricted` only on a 403 (and no other code on a 403); `failureAction` →
  use-own-key; `errorTaxonomy` → `region-restricted`. Limits: geo-IP, not proof of
  location — a VPN, or a wrong geo-IP entry, gets past it or wrongly trips it.
  `ByokPanel` shows one line while the shared tier is active ("Free shared tier: Google
  uses what's sent and the answers to improve its products, and human reviewers may read
  them. Use your own paid key to avoid that." — Phase 3c added "and the answers" so it
  matches the landing line's meaning), hidden once "Use your own API key" is on. Landing + README
  now say the page image goes only if diagram images are on (default off), and that the
  shared tier isn't available in those regions.
- **KV fails open (Phase 3c, Worker `06d7917b`, Pages `75687228`; Workers Free plan assumed: 1,000 KV writes/day).** No KV
  `get`/`put` can throw out of a handler: `checkRateLimit`, Discord's `shouldNotify` and
  the breaker catch, report and allow. A rate-limit call whose get or put failed is
  counted instead by a per-isolate in-memory Map per `(bucket, IP, day)` with the same
  daily limits (10,000 entries, oldest evicted). It is **weak**: Cloudflare runs many
  short-lived isolates, so it is a floor against a tight loop on one isolate, not a quota.
  A request KV counted (put succeeded) never reaches it. Discord suppression falls back to
  an in-memory window. Each failed call logs `{"event":"kv_call_failed","get":0|1,"put":0|1}`
  (no IP, no key name, no error text) and sends at most one "Workers KV call failed"
  Discord alert per isolate per hour, suppressed in memory. The `fetch` handler is wrapped:
  any uncaught error returns JSON 500 `{ error: "PocketRAG's server had a problem. Try
  again." }` with the normal CORS headers and logs only `{"event":"worker_unhandled_error"}`.
  KV writes per request: 1 per allowed `/answer`/`/models`/`/ocr` (0 when refused, over
  the limit, or short-circuited by the breaker), +1 for a Discord slot on an alerting
  failure, +1 for the breaker on a real shared Gemini 429. Reads: +1 per shared
  `/answer`/`/ocr` for the breaker.
- **Retry timing (Step D, Phase 3c).** Contract (all additive; FAILURE_CODES unchanged; no
  `Retry-After` response header):

  | Response | Fields |
  |---|---|
  | our own 429 | `resetAt` (next UTC midnight) + `retryAfterSeconds` (same instant, 0–86400) |
  | shared rate-limited 502, Gemini hinted | `retryAfterSeconds` (1–3600) |
  | shared, no hint, breaker below its cap | `retryAfterSeconds` (breaker) + `resetAt` (next midnight Pacific — the "if" bound) |
  | shared, no hint, breaker at its 15 min cap | `resetAt` + `cooldownSeconds` (the breaker's remaining cooldown, 1–3600; Phase 5a) — no `retryAfterSeconds` ("looks used up for today") |
  | own-key rate-limited 502 | `retryAfterSeconds` only when the provider sent one |
  | anything else, or unknown | no fields → no countdown, ever |

  **At the cap (Phase 5a fix).** "Try again" waits for `cooldownSeconds`, never for
  midnight Pacific: midnight is a hedged upper bound in the copy ("normally resets"), and
  a retry during the cooldown is free (the breaker answers without calling Gemini). A
  Worker without the field (pre-Phase 5a) → the button is enabled at once.

  **Hints** (`parseRetryHint`, `providers/errors.ts`, 429 only): `google.rpc.RetryInfo`
  `retryDelay` matching `^\d{1,6}(\.\d{1,9})?s$`, and `Retry-After` as delta-seconds or an
  IMF-fixdate; rounded up, clamped 1–3600, larger wins; only `{seconds, source}` leaves
  (source `retry-info` / `header` / `none`, logged as `retryHintSeconds`/`retryHintSource`).
  `insufficient_quota` and 402 get no timer. The Gemini 429s seen live (Session 25) had no
  RetryInfo, so on the shared tier the breaker's no-hint path is the expected one.
  **Breaker** (`breaker.ts`): a real shared Gemini 429 (`/answer` or `/ocr`) with no active
  cooldown writes `cooldown:shared:gemini` = `{until, step, hinted}`: the hint, else 60 s,
  2, 4, 8, 15 min (cap). The step outlives the cooldown by 30 min so a repeat escalates;
  TTL clamped 60 s–2 h. Shared `/answer` and `/ocr` read it after the region check and
  before the rate-limit counter: while active they return the same 502 without calling
  Gemini or counting the request, so spam can't extend it. BYOK never reads or writes it.
  Midnight Pacific is computed with `Intl` in `America/Los_Angeles` (two-pass offset, tested
  across the 2026-11-01 and 2027-03-14 changes). **No quota refund** on shared failures:
  deliberately omitted (the planned section 4); revisit only with evidence that 429s spend
  real users' daily allowance.
  **Client** (`retryTiming.ts`): the wait is fixed at response arrival from this browser's
  clock (`retryAfterSeconds` preferred over `resetAt`, so server clock skew doesn't
  matter). A per-second ticker only for waits ≤ 15 min, rendered outside the live region and
  `aria-hidden`; the absolute time ("Try again at 4:32 AM", "PocketRAG will try Google
  again at …", "midnight Pacific (12:30 PM your time)") is always visible. The live region
  changes twice: when the banner appears and once at zero ("You can try again now.").
  "Try again" is `aria-disabled` with its time in the label until zero; "Use your own key"
  stays on every shared-tier banner. Paused while the tab is hidden, recomputed on show.
  Restored (earlier-session) failures never show a timer (`retryAfterSeconds` isn't
  persisted). These time-bearing sentences are the one place the client composes copy
  (only the browser knows the user's zone) — from numeric fields, never from `code`; the
  'exhausted' kind replaces the Worker's message. OCR shows absolute times in the
  document's status and never offers an own key.

- **v1.1 — multilingual search and worked-example fidelity (Phase 7a).**
  *Measured first.* `eval/` renders own-content fixtures to PDFs with Chromium (committed,
  so a Chromium update can't change extraction), extracts them with pdf.js the way the app
  does, and runs the app's chunker/hybrid search/reranker with the real q8 models in Node
  (onnxruntime-node; same files as the browser). Correct passages are labelled by
  character 4-gram overlap restricted to the chunk's own page. Baseline (MiniLM-L6, rerank
  all) vs shipped, this-document recall@1: en 91.2 → 100, hi 41.2 → 64.7, es 94.4 → 100;
  all-documents: en 100 → 100, hi 41.2 → 47.1, es 94.4 → 100; recall@3 100 everywhere
  after. Cross-lingual (English question, Hindi/Spanish notes) all-documents recall@5 fell
  60 → 20 (n=5, not gated). Full matrix (3 embedders × 3 extractions × rerank on/off/policy
  × 2 scopes): `eval/results/after.json`; baseline on the pre-v1.1 code: `baseline.json`.
  *Embedder.* `Xenova/multilingual-e5-small` (135.4 MB first download: 118.3 MB model +
  17.1 MB tokenizer; Node cached load ~1.3 s vs 0.1 s; Node RSS +251 MB vs +41 MB) beat
  `paraphrase-multilingual-MiniLM-L12-v2` (same size, English 94.1 vs 100, RSS +520 MB).
  Adoption rule met: English didn't regress, Hindi/Spanish rose, download ≈ 150 MB with the
  reranker. e5 needs `query: ` / `passage: ` prefixes (searchModels.ts). The chunker's
  per-atom token counts overcount slightly with e5's SentencePiece tokenizer (chunks a bit
  under 200 real tokens; e5's limit is 512) — measured as-is.
  *BM25 bug fixed.* `\w` is ASCII-only: Hindi had no BM25 terms at all and Spanish words
  split at accents; worse, every zero-score chunk still got a BM25 rank in pool order, which
  RRF turned into positional noise as large as the cosine gaps. Tokens are now
  `[\p{L}\p{N}\p{M}]+` (marks keep Devanagari vowel signs inside words) and a chunk with no
  query term gets no BM25 term in the fusion.
  *Reranker.* The MS MARCO cross-encoder is English-only: with e5 on clean Hindi text it cut
  recall@1 from 100 to 23.5. A multilingual cross-encoder (smallest found ~118 MB) would
  break the download budget, so `shouldRerank()` skips non-English questions (any non-Latin
  letter, or no common English word). Its ceiling is in the ponytail comment.
  *Never mismatched vectors.* Each document stores `embeddingModel`; documents without the
  current key restore as `reindexing` and are re-embedded from stored chunk text (the PDF
  isn't kept, so chunk boundaries stay as first cut). QueryPanel only scores chunks of
  `ready` documents. The embedding client now queues requests: the worker has one
  `onmessage`, and before v1.1 a question asked during an upload swapped it and the
  upload's messages were lost.
  *Revision pins.* Both models load from fixed commits (`/resolve/<sha>/…`, same hosts, so
  CSP and `allowedDestinations` are unchanged; Receipts label the downloads as before). The
  embedder is no longer built with `pipeline('feature-extraction')`: in transformers.js
  4.2.0, `pipeline()` with a progress callback looks up file sizes without the revision, so
  every load sent a ranged GET to `resolve/main/…onnx` that the cache never answered (step-c's
  "model cache kept" flow caught it after a reload). `AutoModel.from_pretrained` forwards the
  revision; `embedText` tokenizes, runs, mean-pools and normalizes as the pipeline did
  (max abs difference 0 against the pipeline on English/Hindi/Spanish text).
  *Worked examples.* `sourceMatch.ts` scores the top 3 passages: IDF-weighted share of the
  question's words in the passage, share of its numbers, and cosine (a floor only — e5
  cosines sit in 0.7-0.92). Verbatim ≥ 0.95 words + all numbers; method ≥ 0.80 words + some
  numbers differ; the first match in rank order wins. On the fixtures (real pdf.js text):
  exact 5/6 verbatim on the right passage, changed numbers 6/8 (doc) and 7/8 (all) method on
  the right example, hard negatives 2/2 method on the right example, 0 false matches over
  57 paraphrase/near/cross questions; the misses are the two Hindi questions (garbled
  extraction; on clean text both match) and one changed-number question at 0.78. Method
  mode sends the matched chunk joined with the next on its page (≤ 2,000 characters, the
  Worker's cap) as the first passage with `followMethod: true`; the Worker prompt adds the
  same-method rules and keeps the refusal and citation rules and the grounding check.
  *Extraction findings (not changed).* pdf.js drops Devanagari glyphs that Chromium-made
  PDFs only map through marked-content ActualText (Poppler reads them); stacked fractions
  lose the bar and superscripts detach. pdf.js's own join (no separator + space at EOL)
  fixes split `fi` ligatures ("pro fi t") but measured no retrieval gain, so `pdf.ts` is
  unchanged (TODO).
  *Release-check finding.* The Worker read only `parts[0].text` of a Gemini response; the
  first live method answer (several parts) came back cut after the restated question.
  `generateContent` now joins every non-thought text part (`02d949e`), which also covers
  long `/ocr` transcriptions. The remaining unpinned request: `AutoTokenizer.from_pretrained`
  probes `resolve/main/tokenizer_config.json` (1-byte range GET, `get_tokenizer_files()` takes
  no options in 4.2.0); every file actually loaded comes from the pinned commit (TODO).

- **v1.3 — streaming (Phase 7c).** Additive: `/answer` takes `stream: true` (validated
  boolean). The Worker streams only Gemini (shared + BYOK), OpenAI and Anthropic;
  anything else gets the
  unchanged JSON response, so older clients and Grok/OpenRouter are untouched. Region,
  cooldown, rate limit and validation run first, and the provider's HTTP status is checked
  before our first byte, so those failures are the normal JSON 502 (CORS, breaker, Discord
  with phase `stream`). After that, `worker/src/stream.ts` reads the provider body (an
  incremental SSE parser + one adapter per provider) and writes four events of its own:
  `meta` {provider, model} → the client validates servedBy as before; `delta` {t}; `done`
  {groundingWarning, docLabels} — the citation check on the complete text, so its flag
  arrives late; `error` {error, code} — fixed copy, with a content-free log line and Discord
  alert (`Stream failed: <reason>`, phase `stream`, existing throttling). The text from one
  upstream read goes out as ONE delta (OpenAI sends a token per event). If the client goes
  away (Stop), the provider stream is cancelled and nothing is reported.
  *CPU (Free plan, 10 ms).* Node benchmark of the pump (21 runs, median / p90): Gemini 60
  events 0.5 / 1.7 ms, 200 events 1.5–1.7 / 3.3 ms; OpenAI 400 token-events 0.9 / 3.8–5.7
  ms, 2,000 token-events 4.2 / 9 ms; Anthropic 1,000 events 1.4 / 2.1 ms. Parsing alone is ≤
  1.7 ms in every case; the rest is stream plumbing (native in Workers). Production (Workers
  analytics, `workersInvocationsAdaptive.cpuTime`): the live streamed shared Gemini answer
  6.83 ms CPU / 698 ms wall; the v1.1 and v1.2 non-streaming shared answers 5.14 ms each — so
  ~+1.7 ms for a short streamed answer (one sample each). `wrangler tail` captured nothing
  and the observability API refuses wrangler's OAuth token; the GraphQL API works. Ceiling: a ~2,000-token OpenAI answer is near the limit; a cut
  stream shows as a stopped partial answer.
  *Client.* `egressStream` keeps the Receipt row in flight ("Receiving…") until the stream
  ends: `ok` only after `done`, else the new `interrupted`. `readAnswerStream` (`src/lib/sse.ts`,
  a duplicated parser — the frontend never imports Worker code) feeds `attemptAnswer`, whose
  new `interrupted` outcome carries the partial text and why (`stopped` or `error` — the
  Worker's copy verbatim, or the client's own copy when the connection itself ended). The
  60 s timeout becomes an idle timeout while text is arriving. A partial answer is stored as
  `status: 'interrupted'` with `interruption` and its text, shown marked "Stopped", never
  sent as history, and replaced by a retry. Stop is the same AbortController, for both kinds
  of request. Loading: "Searching your documents → Asking {provider} → Writing" (the
  current step has `aria-current`), skeleton bars (`motion-safe` only), the search-model
  download with bytes and a native `<progress>`, an indexing bar per document; the polite
  region announces only "Writing the answer…" and the end, never per token.
- **v1.2 — edit, regenerate, branch (Phase 7b).** The tree was already there (`parentId`,
  `activeLeafId`, `selectBranch`); v1.2 is the UI. A turn is one question + answer, so its
  siblings are the versions of that question. **Edit** (any turn) and **Regenerate** (answered
  turns) both go through QueryPanel's `ask(question, parentId)`: a fresh retrieval, then
  `startTurn({ parentId: turn.parentId })`, so the new version's history is its ancestors
  only — never another branch. **Retry** still re-sends the same turn record (failed or
  timed-out leaf only). Switching versions (`siblingPosition` + `selectBranch` →
  `latestLeafUnder`) persists `activeLeafId`, so a reload reopens the same branch; a version
  opened from an earlier turn shows that branch's newest leaf. Grounded answers stay
  unstored for regenerations too (`saveTurn` drops them by turn, whatever its parent).
  Branch changes are announced in an always-mounted polite region; the navigator's
  buttons are `aria-disabled` at the ends, and after a switch focus is handed to the same
  button on the newly shown version (the element is replaced because turns are keyed by id).
  Edit/Regenerate are disabled while a request is in flight or no query can run; switching
  versions is disabled only while a request is in flight.
- **v1.2 — dark-mode fields and axe (point 11).** Stylesheet-only (`src/index.css`; the CSP
  has no `'unsafe-inline'` for styles): `::placeholder` slate-500 / slate-400 (4.76:1 /
  6.96:1), dark `select option` colours (Firefox drew light option text on the light system
  list), and autofill overrides — an inset `box-shadow` in the theme's field colour covers
  the browser's autofill fill in both engines, with `-webkit-text-fill-color` for the text
  (Firefox also honours it). Autofill itself can't be triggered by automation; the rules
  were confirmed parsed in both engines and the field/option colours measured in dark
  mode. axe-core 4.10.3 (scratchpad install, not a dependency) over landing, app with
  documents (answer, Receipt, versions), the BYOK picker and the privacy view, light + dark,
  Chromium + Firefox: one serious finding (selected-row secondary text slate-500 on blue-50,
  4.37:1 → slate-600), then 0 violations.
- **v1.4 — figures from the user's own page (point 2).** `figures.ts` walks the pdf.js
  operator list with its own transform stack (`save`/`restore`/`transform`, form XObject
  matrices): an image is the unit square under the current transform; each painted path
  (`constructPath` with a fill/stroke op) contributes the `minMax` box pdf.js records,
  transformed the same way. Path boxes within 10 pt merge into one drawing (sort-and-sweep
  union-find, repeated until stable); boxes smaller than 40 × 30 pt and page-size boxes
  (≥80% of the page: backgrounds) are dropped; one image covering ≥80% is a scan. For each
  page the answer cites, in order (`citedPages`, the Worker's citation pattern): a figure
  within 1/6 of the page height of the cited passage's text is shown; otherwise, if
  `isDiagramLikely` fired, the nearest figure, or the whole page "figure not isolated"; at
  most 2 per answer. Scans and notes are shown whole. `pageView.ts` opens the PDF once per
  call (loading task destroyed after), renders the page to a canvas at ≤1800 px long edge,
  copies crops (≤1200 px) or thumbnails (≤900 px) into `ImageBitmap`s and zeroes every
  canvas; `useAnswerFigures` closes the bitmaps when the answer changes or the panel
  unmounts. Pages are `<canvas role="img">`, not `<img>`: the CSP's `img-src 'self'` rules
  out blob:/data: URLs, and `_headers` stays unchanged. The export draws the bitmaps into
  JPEGs for jsPDF. Measured on the fixtures: raster and vector figures found, the finance
  table counts as a figure, the maths fraction bars don't. The page-image opt-in (Milestone
  10) is untouched and still covers Documents-tab PDFs only (notes now have a session File
  too, so it's gated on `source`).
- **v1.4 — click-to-verify (point 4).** The chunker returns each chunk's `[start, end)` in
  its page text; ingest stores `itemRange` = `[startItem, offset, endItem, endOffset]`
  over pdf.js's text items (the page text is the items joined by one space; pdf.ts now also
  returns `itemLengths`). Additive and optional: no DB version change. At view time the
  stored range is used only if it still reads as the chunk's text; otherwise (pre-v1.4
  chunks, or a different reading) the chunk is found by text search, exact then
  whitespace-insensitive. Rectangles come from each item's transform and width, the first
  and last items cut in proportion to the characters covered, filled as one path with
  `multiply` so overlapping chunks aren't darker. Resolution on all eval fixtures with the
  real e5 tokenizer: 36/36 chunks by stored range and 36/36 by search
  (`eval/results/highlight.json`; the scanned fixture has no text and no chunks). The
  dialog is a native `<dialog>` opened with `showModal()` (inert background, Esc), plus a
  Tab wrap (a modal dialog otherwise lets Tab out to the browser UI) and focus returned to
  the citation. The PDF still lives only in tab memory (`sessionFiles.ts`, now
  subscribable); after a reload both features ask for the file again by name.
- **v1.5 — maths read as written (`mathText.ts`).** Before chunking, a page's text is
  rebuilt from pdf.js item geometry plus the page's painted path boxes (`figures.ts`
  `operatorBoxes`, the operator walk `findFigures` already did). Fractions first: a path box
  ≤1.5 pt thick and ≥3 pt wide, with items above (baseline within 1.6× their size) and below
  (0.3–2.2×) that fit inside it, are centred on it (≤15% of its width + 2 pt off) and make it
  no wider than 1.6× its wider half + 6 pt → `(num)/(den)` at its first item. The centring
  rule is what rejected the finance table's cell borders (right-aligned numbers). Then
  scripts: an item ≤0.85× its base's size, moved ≥0.2× and starting at its base's end →
  `^x`/`_x` (bare for digits or one letter, else `^(…)`), glued to the base and to what
  touches its end. Ligature items (fi/fl/ff/ffi/ffl, U+FB00–FB04) touching their neighbours
  are joined. Everything else is the v1.4 one-space join, so a page with none of these reads
  identically. Every output character keeps its item and offset (`-1` for inserted
  characters), so `itemRange` still maps chunks to items (`layoutRange`), and
  `resolvePassage` tries the rebuilt text, then the v1.4 join (old chunks still highlight;
  `textLayout.test.ts` checks every fixture chunk both ways). Measured (`eval/fidelity.eval.ts`,
  1 − Levenshtein / source length against the fixture text written in the same notation):
  maths-notes 97.7 → 99.9%, maths-heavy (new fixture) 93.0 → 99.7%, biology/finance/Spanish
  ~99.5 → 100% (ligatures), Hindi 71.2 → 71.2%. Retrieval (`EVAL_EXTRACTIONS=space,rebuild`,
  `eval/results/v15.json`): English recall@1 100 → 95.5% (this document) and 97.7 → 90.9% (all
  documents), recall@5 100% both; the misses are rank-2 flips at cosine ties (0.87/0.87,
  0.77/0.78) and one chunk-boundary move. Shipped for fidelity of the quoted passage and of
  what the model reads. Hindi: pdf.js 6.2 keeps only the MCID of marked content and drops
  ActualText, so a fix means parsing content streams ourselves — left. A document's
  `extraction` stamp (`EXTRACTION_VERSION` 2) below current is re-read from its PDF the first
  time the PDF is available (`reextract.ts`, row "Re-reading the PDF"), with new chunk ids
  (`id:r<time>:n`) so saved turns never show different text under an old citation.
- **v1.5 — the PDF kept locally (`fileStore.ts`).** Its own database `pocketrag-files`
  (store `files`, keyed by document id; the documents DB stays at version 1), the `File`
  stored as a Blob (browsers keep it on disk, not in memory). On by default
  (`keepPdfSetting.ts`); off removes every kept copy; per-document "Don't keep". Cap 50 MB
  per file. `QuotaExceededError` (or any storage failure) leaves the document working and
  says why on its row; after a reload the file is asked for again, as in v1.4.
  `sessionFiles.getSessionFile` starts one lookup of the kept copy on the first read of a
  missing entry and notifies subscribers when it lands, so every existing consumer (figures,
  verify, region, the page-image opt-in) works after a reload without change.
- **v1.5 — This device only (`deviceOnlySetting.ts`).** `egressFetch` and `egressStream`
  refuse every Worker request while it's on (answer, OCR, page OCR, BYOK model list) before
  any record or network call; `deviceOnly.test.ts` drives the real request builders with a
  fetch spy and asserts zero calls. QueryPanel then stores the turn as `status: 'local'`
  (no history, no export) and shows the quoted passage and the top passages; the Receipt
  reads "Nothing sent". Model downloads still happen (needed to search; they carry nothing).
- **v1.5 — one page with OCR (`pageOcr.ts`).** Pages flagged at extraction
  (`isLowConfidence`: <40 visible characters, or >2% NUL/U+FFFD) offer OCR one page at a
  time behind a consent prompt. The page is rendered by `pageRender.ts` (≤1024 px JPEG, the
  Milestone 10 path) and sent to the existing `/ocr` route (`image/jpeg` is already allowed)
  — no CSP or Worker change. Receipt purpose `page-ocr`, its body recorded as a page image,
  not the whole file. The text is stored in `ocrPages` and replaces that page's text on
  every later re-read.
- **v1.5 — first-run notice (`downloadSize.ts`).** The first download's size is the sum
  of the pinned files' bytes (model, tokenizer, configs, the ONNX Runtime asyncify pair):
  159.0 MB, and 16.5 MB for the reranker; `downloadSize.test.ts` re-measures them. Shown
  only when Cache Storage `transformers-cache` has no entry for the pinned model.
- **v1.5.1 — stream CPU (`worker/src/stream.ts`).** Deltas are coalesced: the first text
  goes out at once, then at most one delta per 50 ms window (or at 4,096 characters), with a
  timer for a provider pause; the wire format is unchanged (deltas carry more text). The
  provider body is decoded inline (no `TextDecoderStream` hop) and our stream is workerd's
  native `IdentityTransformStream` (Cloudflare's documented replacement for an identity
  `TransformStream`, which is JS-backed under our compatibility date). `worker/bench/` drives
  the whole `worker.fetch` on a long answer with a virtual clock; at 1,000 events the median
  went 6.8 → 4.6 ms (Gemini) and 7.0 → 3.0 ms (OpenAI), writes 1,002 → 253.
- **v1.5.1 — search form (`mathText.ts` `searchForm`).** One normalization for search on
  both sides — embedding input, BM25 terms, the worked-example word/number cover and chunk
  token counts: `(r)/(100)` → `r/100`, `x²` → `x^2`, `½` → `1/2`, `C_6H_12O_6` → `C6H12O6`,
  `2 x 3` / `2*3` → `2 × 3`, NFKC. Displayed text stays rebuilt. `EMBEDDING_MODEL_KEY` gained
  `+sf1`, so stored documents re-embed once through `reindex.ts`. Counting chunk tokens on the
  search form put chunk boundaries back near the plain reading (rebuilt English recall@1:
  this-document 97.7 → 100%, all-documents 93.2 → 95.5%).
- **v1.5.1 — reranker memory.** Released after every rerank (ONNX session `dispose()`;
  reload from Cache Storage 38–44 ms) and scored 5 pairs per call. Peak memory is set by
  indexing (tab 752 MB on a 50-page PDF with no question asked), not by the reranker; WASM
  memory never shrinks, so releasing it doesn't lower the peak measurably.

---

### v1.6 (Phase 10): key safety
- **`worker/src/redact.ts`** is the one redaction step (exact request secrets + key-shaped
  patterns). `index.ts`'s `log()` is the only console writer; `classify()` scrubs kept provider/
  user text against `requestSecrets()`. `canary.test.ts` is the proof; see SECURITY_REVIEW §12.
- **Workers Logs:** invocation logs and traces off in `wrangler.jsonc`; only our `log()` lines
  are persisted.
- **BYOK key input** (`ByokPanel.tsx`) is uncontrolled and cleared on provider change.
- **Untrusted HTML:** `htmlSinks.test.ts` holds the sink inventory: one since v2.0, the maths in
  `Markdown.tsx`.
- **Repo:** `.gitleaks.toml`, `.github/workflows/gitleaks.yml`, `.githooks/pre-commit`;
  `e2e/step-k-key-canary.cjs` for the client.

### v1.7 (Phase 11): reading engine
- **Units, not fragments.** At ingest `pageStructure.ts` turns each page's geometry (text items,
  painted paths and images, already read by `pdf.ts`) into units: a heading or marker ("Q1.",
  "Problem 3", "Example 2.1", or a running "1. 2. 3." in a document with fewer than 3 keyword
  markers) up to the next one, across pages; flat, not nested (an Example inside a Q answer stays
  in it); split at page boundaries past 3 pages. Lines and drawing clusters are built per page in
  the extraction loop (between awaits); the document pass is ~20 ms on 50 pages, ~55–90 ms on 159.
- **Search still runs over 200-token windows** (the v1.6 chunks, unchanged), each stamped with its
  unit (`unitId`) and every unit it overlaps (`unitIds`). `rankWithUnits`: windows in v1.6 order
  (hybrid, then the reranker); units sharing a window (short numbered problems) are scored on
  their own text in the same reranker call, or by BM25 without the reranker; a title match moves a
  unit up 3 places; TOC units never in the top 3. A pool without units ranks exactly as v1.6.
- **What the model gets:** the top unit (≤3 passages, a long page split, never silently cut;
  `[…truncated]` / `[…continues on later pages, not included]`), its linked solution (or problem),
  then the other units — ≤5 passages of ≤2,000 characters, the Worker's existing limits; a short
  heading section also sends the window that matched it. Pages stay PDF indices, so
  `citedPages()` and the Worker are unchanged. Citations carry `unitId` (a window can overlap
  several units).
- **Links are only made when certain:** k-th problem section titled T ↔ k-th "Answers / Solutions
  / Hints" section titled T (counts must agree), problem N ↔ entry N (unique on both sides).
  Unlinked problem → second hop (BM25 over same-number solutions), context only.
- **Figures** are caption-driven: the band between a "Fig./Table N" caption and the nearest body
  line or heading (above for figures, below first for tables), every drawing and text line in it
  plus the caption — labels outside the drawn paths and unruled tables included. A short box
  around a heading/marker (banner) is never a figure; without captions, drawings in the unit's
  extent that aren't text boxes. v1.4's `pickFigures` stays for documents read before v1.7.
- **Page labels:** pdf.js `getPageLabels()` first, else a header/footer number with a constant
  offset on ≥3 pages; shown as "p. 20 (PDF page 26)".
- **Page quality:** poor = >2% lost glyphs, or a page-covering image with <40 characters; blank and
  figure-only pages are not flagged.
- **Old documents** keep working on chunks and show one "Re-read for better results" line; never
  re-indexed silently (`STRUCTURE_VERSION`, separate from `EXTRACTION_VERSION`).
- **Build:** a Vite `generateBundle` hook strips the pdf.js worker's `sourceMappingURL` (the map
  isn't deployed; CSP unchanged).

### v1.8 (Phase 12): answer engine
- **Provenance per paragraph, client-side and fail-safe.** With `allowGeneral` the Worker prompt
  asks for passages first with "(Doc N, page M)" citations and general knowledge wrapped in
  `<ai>…</ai>`. `provenance.ts` never trusts that: a paragraph is NOTES only when every citation
  names a (label, page) that was actually sent for this answer ("Doc 1, pages 26, 104" lists
  several; each must be sent), its topic words are on the cited page (IDF-weighted share ≥ 0.7,
  calibrated on 82 live paragraphs; see AGENTS.md Session 51; answer-describing and procedural
  maths words don't count) and it introduces no numbers the page lacks (else METHOD). A cited
  step with no topic words at all is judged by its numbers. In a worked-example turn
  (`followMethod`) a cited paragraph with new numbers is METHOD without the word check (maths
  solutions share few words with "lim x → 2 …"); NOTES always needs it. A display-equation-only
  paragraph continues the paragraph before it. An unsent page, low support, no citation or a
  malformed tag → UNCITED ("No source cited"); headings and short lead-ins are PLAIN (no
  label). Labels are computed when the answer settles, while the passages are in memory, and
  stored on the turn (`provenance`, labels only — no passage text in history). Turns from before
  v1.8 show no labels and say so.
- **Answer status** replaces the constant grounded/ungrounded line: Answered from your notes /
  Partly from your notes, partly AI / Not in your notes — answered by AI / Nothing found /
  Showing passages — no model asked. UI and PDF export both use it; the Worker's
  `groundingWarning` is still sent but no longer shown.
- **A PDF can't forge a label.** `neutralizePassage` rewrites tag-like strings (`<ai>` → `‹ai›`)
  and citation-like strings ("Doc 1, page 3" → "source 1, p. 3") in every passage before it is
  sent, inside `fetchAnswerFromWorker`, so every answer and verify request goes through it.
- **Instant notes answer.** `sourceMatch.findInstantUnit` checks the rank-1 unit: unit→question
  cover ≥ 0.55, question→unit cover ≥ 0.8 (IDF-weighted, instruction words removed), numbers equal
  as a multiset, topic words + numbers ≥ 3. A match settles the turn as `local` with
  `instantUnitId` — no request; "Explain this" re-runs the turn with the whole unit
  (`wholeUnitPassages`, ≤ 5 × 2,000) and the Worker's `wholeUnit` rule (cover every part, in the
  notes' order, every heading word for word). The same unit features decide the worked-example
  path (`isUnitMethod`): a problem unit restated with different numbers → `followMethod` with the
  problem and its linked solution — the v1.1 window check missed this on real PDFs, where a
  200-token window holds several problems' numbers. Line-start markers ("3.") no longer count as
  a passage's values in the v1.1 check either.
- **Verify ("Check book answers", off by default).** Two parallel requests with the problem
  statement only (`verify: true`, never the solution); `verify.ts` compares values, and a Check
  line is stored only when both solves agree with each other and differ from the book. Sweep over
  math.pdf: one solve disagreed on 28% of checkable problems; two agreeing solves on 1 of 13
  (7.7%, a misread two-value book answer). Opt-in until book-value extraction is reliable. Its
  Receipt rows say "book answer check".
- **Egress cap (unchanged on the wire):** ≤ 5 passages × 2,000 = 10,000 characters of document
  text, question ≤ 500, history 3 × (500 + 1,000). Every unit of both real fixtures fits (largest
  7,648 characters). Receipts now name the passages, pages and characters each request carried;
  PrivacyPage, LandingPage and README state the same cap, pinned by `privacyFacts.test.ts`.
- **Reranker only over English passages** (`shouldRerankPassages`): an English question about
  Spanish/Hindi notes no longer gets the English-only cross-encoder (it pushed the right unit out
  of the top 3 once units sharing a window were scored by their own text).
- **Maths and the CSP:** KaTeX error spans (half-written formulas while streaming) carry an inline
  colour; `math.ts` strips `style` attributes from KaTeX's own output before DOMPurify, because
  merely parsing one logs a CSP violation in Chromium. Production-header runs: 0 inline styles,
  0 CSP console errors (desktop and Pixel 7 emulation).
- **Output limits:** Gemini 3.5 Flash-Lite's `outputTokenLimit` is 65,536 with thinking on, and
  unset `maxOutputTokens` already means that maximum (a lower explicit cap would add truncation
  risk, since thinking counts against it). Anthropic BYOK 2,048 → 8,192. Streams report
  `truncated` (Gemini `MAX_TOKENS`, OpenAI `length`, Anthropic `max_tokens`) and the UI says so.
- **Documents DB upgrade blocked by another tab** now reaches the storage banner ("Close other
  PocketRAG tabs to finish updating") and clears when the upgrade completes.

### v1.9 (Phase 13a): app shell
- **One flow, many panes.** `useAskFlow` (the v1.8 QueryPanel logic, moved unchanged and proven by
  an identical step-b run) is called once in `AppShell`; ChatThread, Composer, SourcePanel and
  Settings read the same object. Layout-only state (sidebar, drawer, settings, source panel) is
  in `uiStore`; the scope is library state (`documentStore.scopeIds`, empty = all documents; turns
  still record `scope: 'document' | 'all'`, so the history schema didn't change).
- **Every turn rendered; media lazy.** A turn rebuilds its passages and units from its stored
  citations (each carries its `unitId`) only within ~900px of the thread's visible part
  (IntersectionObserver rooted at the scroll container). Crops and figures go through
  `bitmapCache.ts`; off-screen turns release them, and their canvases keep 1/32 of the pixels at
  the same aspect (width/height attributes, not styles), so layout doesn't move. No kept PDF: the
  unit's text and one line with "Choose … again".
- **Live regions stay put.** The answer start/end and version-change regions are in
  `ThreadLiveRegions`; this session's live failure is in an always-mounted region after the leaf
  (`LiveFailure`), so a new turn never mounts its own region with the error already in it.
- **Settings is a stay-mounted modal `<dialog>`.** Unmounting it would drop the BYOK key (local
  state only). Failure-banner actions open it with `flushSync` + a layout effect, so the key field
  is focusable when ByokPanel moves focus there.
- **Documents and Notes unified.** Retrieval already pooled them; the tab only switched upload UI.
  The trust boundary is the per-file OCR consent in "Add documents", and each row says
  "Notes · OCR". Removed from the main UI: the Backend badge (About), the keep-PDF block (Privacy), the
  v1.8 answer toggles other than Let AI fill gaps (deleted in v2.0).
- **No style attributes in markup** (the CSP blocks them). Auto-grow textarea (`.grow-wrap`), sheet
  height `max-h-[85dvh]`. Popovers (tips, menus, scope) use the native `popover` top layer so no
  pane clips them; `lib/popoverPlace.ts` sets left/top through the CSSOM, which the CSP allows. The
  Receipt stays in the thread's flow and is shifted and scrolled into view when opened.
- **Following the thread.** `ThreadScroller` stops following only when `scrollTop` decreases, never
  because a gap appeared: scroll events arrive late, and a crop drawn in between used to look like
  the reader scrolling up. Asking always resumes it.
- **Tokens.** `--pr-*` CSS variables (light, and dark under `prefers-color-scheme`) behind
  `@theme inline` utilities (`bg-canvas`, `text-fg`, `text-muted`, `border-line`, `border-line-strong`,
  `text-accent`, …). `line` is a decorative divider; `line-strong` bounds controls (≥ 3:1).
  Provenance is told by rule style + chip words: NOTES solid accent, METHOD solid amber, AI dashed,
  UNCITED dotted.

### v2.0 (Phase 13b): smaller, marked, printable
- **Removed:** web search (client, Worker handling, Google widget, `sanitizeGroundingHtml`), Check
  book answers (`verify.ts`, UI, Worker route), the page-image toggle and the automatic
  diagram-likely image send, `featureFlags.ts`, jsPDF. The Worker keeps the `image` field, its
  validation and the egress cap for Phase 14 (explicit consent). One raw-HTML sink is left:
  KaTeX MathML through DOMPurify (`htmlSinks.test.ts`).
- **Labels are display only.** `provenance.ts` still classifies every paragraph; `turnStatus.ts`
  decides what is shown. Notes-backed paragraphs carry nothing; every contiguous run of the rest
  (ai, uncited, method) is one block with a thin neutral rule and one "Written by AI" chip. The
  single status line above the answer carries METHOD ("Your notes' method, your numbers").
  `absorbMarkers` keeps list markers and whitespace outside `<ai>` from turning a run uncited.
  A card or crop shows only for a unit the answer cites in a notes-backed paragraph, or the one
  the instant path matched; never above an AI-only answer.
- **Nothing skipped.** A unit's region crops own every drawing inside them (`ownedDrawings()`):
  frames, uncaptioned figures, over a page break. `STRUCTURE_VERSION` 2 (old documents offer
  "Re-read"). The figure detector stays a convenience under the answer. Measured:
  `eval/results/nothing-skipped.json`.
- **Export is the browser's print.** `collectExport()` gathers the whole conversation and awaits
  every crop ("Preparing…"); `PrintView` is a `hidden print:block` container (the app is
  `print:hidden` while it's up), then `window.print()`; `afterprint` removes it. MathML and every
  script print as on screen, under the same CSP (canvases, no data: images). Dark tokens apply to
  `screen` only, so paper is always white. Markdown is text only with LaTeX source and
  `[Figure: Doc, p. N]` placeholders.
- **Empty states and "Try asking".** With no documents the thread is one dropzone; with
  documents and no question, up to four questions from the stored units (`tryAsking.ts`), read
  from IndexedDB only. Text the maths rebuild spelt out, titles cut at a line end, front matter
  and letters that came apart in the PDF are left out.
- **Settings:** the model picker is portalled from ByokPanel (which holds the key) into
  Settings › Answers; Your API key holds the key only.
- **Known gaps (Phase 14):** tables with neither caption nor rules, pages with 3+ columns, a unit
  over 3 pages is split ("(cont.)"), sending a page image with explicit consent, nested Markdown
  lists.

## Environment Variables Required
```bash
# Frontend (repo root)
# .env.development (committed): VITE_API_BASE_URL=http://localhost:8787
# .env.production (committed): VITE_API_BASE_URL=https://pocketrag-answer.abhiram-dev.workers.dev
# (answerRequest.ts / models.ts / ocrRequest.ts append /answer, /models, /ocr)

# worker/.dev.vars (gitignored, local dev only — see worker/.dev.vars.example)
GEMINI_API_KEY=
DISCORD_WEBHOOK_URL=

# Deployed Worker secrets (never in a file):
#   cd worker && wrangler secret put GEMINI_API_KEY
#   cd worker && wrangler secret put DISCORD_WEBHOOK_URL
```

`DISCORD_WEBHOOK_URL` is optional — the Worker checks it for truthiness before doing
anything, so the notification system stays fully inert (no KV read, no fetch) until
the secret is set. When set, a provider-call failure from `/answer` or `/models`
(`worker/src/index.ts`'s `notifyDiscordOfFailure`) posts a sanitized embed (provider,
model, status, tier, failure `code`, provider code, and the same scrubbed message
`logProviderError` uses, passed through `redactKeys` — never the raw error/key) to the
webhook, registered via `ctx.waitUntil` so it survives after the response is sent
without blocking or delaying it. Gating (`shouldAlert`, Step A):

- **Shared tier always alerts** — our key, our problem.
- **Own key alerts only when it might be ours to fix:** `provider_unavailable`, or
  `request_rejected` on an `EXPERIMENTAL_PROVIDERS` provider (our request shape is
  unproven there). A user's bad key or exhausted quota is theirs, not an incident.

Suppression is one alert per (provider, endpoint, slot) per window
(`discord-notify:<provider>:<answer|models>:<slot>` in the existing `RATE_LIMIT_KV`,
see `worker/src/discord.ts`). Slots: `shared` and `own` use a 10-minute window;
`shared-ratelimit` (shared-tier `provider_rate_limited`) uses 6 h, since free-tier
quota exhaustion is a daily condition, and having its own slot means it never
suppresses a different shared-tier failure. `/answer` and `/models` are tracked
independently (a `/models` failure never suppresses a subsequent `/answer` alert for
the same provider, or vice versa).

**Live production:**
- Frontend: `https://pocketrag.pages.dev` (Cloudflare Pages, project `pocketrag`,
  production branch `main`)
- API: `https://pocketrag-answer.abhiram-dev.workers.dev` (Cloudflare Worker)

Both deployed and verified end-to-end against the real production URLs in Session 5
(real browser, real PDF, real question, real Gemini answer, correct CORS). An earlier
note claiming this dev sandbox couldn't reach `*.workers.dev` was DNS propagation
delay for a brand-new subdomain, not a persistent restriction — both domains are
directly reachable from here now.

---

## Known Technical Debt
- [x] ~~**KV errors fail closed.**~~ Resolved in Phase 3c: every KV call fails open (see
      Key Architectural Decisions, "KV fails open"). Remaining ceiling: the in-memory
      fallback limiter is per isolate, so exact limits need a Durable Object (TODO.md).
- [ ] Per-IP counters and the breaker are KV get-then-put (not atomic, eventually
      consistent ~60 s across locations). A Durable Object per bucket would make both
      exact; not needed at current traffic.
- [x] ~~`embedding.worker.ts` bundles onnxruntime-web's WASM runtime (22.47 MiB)~~ —
      resolved in Step C: that file was emitted into `dist/` but never fetched
      (transformers.js loads ORT from jsDelivr), and the extern-wasm resolve condition
      now stops emitting it. Remaining size risk moved to upgrades: transformers.js
      4.3.x's ORT wasm (25.62 MiB) can't be self-hosted on Pages, hence the exact pin.
- [ ] `resolveBackend()`'s `webgpu` and `wasm-failed` states are unit-tested with a
      mocked GPU but have not been exercised against real WebGPU hardware (this dev
      sandbox has no GPU) — re-verify when real hardware is available.
- [ ] `checkGrounding()` only catches citation-level inconsistency, not content-level
      hallucination against a correctly-cited page — see Key Architectural Decisions.
- [ ] Root cause of Session 4's one-time 30s-280s latency outlier remains unconfirmed
      — Session 5 could not reproduce it (four separate timed tests, all under 1.5s).
      A 60s client-side timeout + manual retry now bounds the worst case regardless
      (`src/lib/answerRequest.ts`), so this is no longer a demo-day risk, just an
      open question if it recurs.
(Resolved in Session 5: the Worker is deployed and publicly reachable at
`pocketrag-answer.abhiram-dev.workers.dev`, `PAGES_ORIGIN` is set to the live Pages
origin, and the earlier "sandbox can't reach `*.workers.dev`" finding was just DNS
propagation delay for a brand-new subdomain, not an egress restriction.)
