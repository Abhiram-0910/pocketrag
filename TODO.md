# TODO.md — PocketRAG

Claude updates this at the end of every session.
Read this at the start of every session to know what to work on next.

---

## 🔴 Current Sprint

### v2.0.0 — export, empty states, landing, labels, cleanup (Phase 13b)
- [x] A. Web search, Check book answers, automatic page image and `featureFlags.ts` deleted; one
      raw-HTML sink left (KaTeX via DOMPurify). Worker keeps the `image` field and its cap.
- [x] B. One "Written by AI" chip per contiguous AI block, notes-backed text unlabelled; bullet
      markers no longer turn an AI run uncited; no card above an AI-only answer.
- [x] C. Nothing skipped: ids 74/74, math 101/101 drawings inside the displayed crops.
- [x] D. step-b worked-example triage (1 regression fixed in code, 3 checks re-pointed).
- [x] E. Export through the browser's print (whole conversation, MathML, figures under their
      turn, "What was sent to the AI" appendix) and Markdown; jsPDF removed.
- [x] F. Empty states and "Try asking" (from stored units, 0 requests).
- [x] G. Landing page from one real session; H. model picker in Settings › Answers; I. copy audit.
- [x] Deployed: Worker `5ea50d37`, Pages `b1fb3b12`, tag `v2.0.0`.
- [ ] Phase 14: tables with neither caption nor rules, pages with 3+ columns, units over 3 pages
      split "(cont.)", sending a page image with explicit consent, nested Markdown lists.
- [ ] The figure under the answer repeats a figure the unit card above already shows (the
      detector's convenience view). Decide: hide figures that lie inside the shown card's crops?
- [ ] Print output checked in Chromium only (page.pdf); Firefox/Safari print dialogs unverified.
- [ ] Maths in print and on screen relies on the system's maths font: without one (seen on Linux
      with none installed) a prime is a tiny mark over the f. Bundling a maths font (e.g. Latin
      Modern Math, ~0.4 MB) would fix it; needs a font-src 'self' file only.
- [ ] Hindi "Try asking": headings whose letters came apart in the PDF are left out, so a Hindi
      PDF may get few or no suggestions.


### v1.9.0 — app shell, thread, composer, source panel, settings (Phase 13a)
- [x] Step 1: QueryPanel split (useAskFlow + ChatThread / TurnView / Composer / AnswerStatus /
      SourcePanel / SettingsDrawer), behaviour unchanged (step-b output identical to v1.8.0).
- [x] Three-pane shell: sidebar 280px (collapsible ≥1024, drawer below), thread 720px, source
      panel 420px (column ≥1280, overlay 768–1279, bottom sheet <768 ≤85dvh), sticky composer.
- [x] Full thread (every turn of the active branch); past turns' crops/figures lazy from the kept
      PDF via an LRU bitmap cache; off-screen canvases release their pixels.
- [x] Composer: CSS-only auto-grow, Enter / Shift+Enter, Ask / Stop, scope chip (multi-select,
      `documentStore.scopeIds`), This device only chip, countdown line.
- [x] Source panel replaces CitationDialog (page + highlight, prev/next, Page/Text/Sources tabs,
      "p. 20 · PDF page 26", Esc + focus return).
- [x] Sidebar (New chat, search, rename, delete; one documents library with row menu) and
      Settings drawer (Privacy, Answers, Your API key, About); InfoTip for explanations.
- [x] Design tokens with measured contrast (`src/lib/contrast.test.ts`).
- [x] e2e suites migrated to the new UI; new `e2e/step-n-shell.cjs` (acceptance + axe + latency).
- [x] Resumed 2026-12-14: thread kept the newest question out of view in about half of runs (fixed), 10+
      popovers cut off by the window / drawer / sidebar (fixed, top layer), "–/3" on a cited page (fixed).
- [x] Deployed: Pages `3189a464` (previous `49072ce3`); Worker unchanged (`4b786cd0`); tag `v1.9.0`.
- [x] (v2.0, B) Provenance (v1.8): a bullet list whose text is all `<ai>` but whose markers sit outside the tags
      is chipped "No source cited" instead of "AI — not from your notes" (seen live on production).
- [x] (v2.0, B: a card only for a cited or instant unit) An AI-only answer still shows the best-matching unit above it, even when it's unrelated (seen live:
      a fill-in-the-blanks table for "typical steps of data preprocessing"). Needs the relevance floor below.
- [x] (v2.0, A: all three features deleted, flags file gone) **Removed controls kept behind `false` flags** (`src/lib/featureFlags.ts`) — decide each:
      `WEB_SEARCH_UI` (Milestone 12, never verified live with a billing key), `PAGE_IMAGE_UI`
      (Milestone 10 page-image opt-in), `VERIFY_UI` ("Check book answers", 7.7% false
      disagreements). With a flag off the feature never runs, not just its control.
- [x] (v2.0) Phase 13b: Export redesign (top-bar Export calls the existing PDF export today), landing
      page, empty states, "Try asking" chips.
- [x] (v2.0, D: one real regression fixed, three checks moved to the unit card) step-b "worked numbers / worked exact" (4 checks) fail on v1.8.0 too: the v1.8 instant-answer
      and unit routing preempt the v1.1 verbatim/method path on that fixture. Re-baseline or fix.
- [ ] Bundle +23.8 kB gzip vs v1.8.0 (icons + shell); KaTeX lazy-loading would win more back.
- [ ] Thread virtualisation not done (20-turn typing p95 32 ms didn't need it); revisit at 100+.
- [x] (v2.0, H) Settings › Answers "model": shows the active model; picking happens in Your API key.

### v1.8.0 — answer engine (Phase 12)
- [x] Provenance per paragraph (`provenance.ts`): notes / method / ai / uncited / plain, against
      the pages actually sent; lexical support ≥ 0.7 (92 live paragraphs, overlap 0.5–0.75);
      fabricated citations demoted; malformed tags fail safe; no raw tags while streaming.
- [x] Answer status (5 states) in the UI and the PDF export; constant grounded line removed.
- [x] Worker `allowGeneral` / `wholeUnit` / `verify` (additive); Anthropic 2,048 → 8,192;
      `truncated` on streams; canaries for the new flags (210, 0 leaks).
- [x] "Let AI fill gaps" (on) and "Check book answers" (off; two agreeing solves: 1/13 = 7.7%
      disagree on math.pdf, and that one is a misread book value — **your call** whether to turn
      it on by default).
- [x] Instant notes answer + "Explain this"; thresholds from data (12/12 positives, 4/6
      paraphrases, 0/10 near-misses, 0/9 general questions).
- [x] Markdown subset + KaTeX MathML (katex 0.19.1; DOMPurify MathML profile; sink inventoried).
- [x] Passage text neutralised (no forged `<ai>` / citations from a PDF).
- [x] Receipts name passages, pages and characters; privacy/landing/README cap copy pinned.
- [x] Reranker only over English passages (cross-lingual doc recall@3 40 → 80%).
- [x] Documents-DB upgrade blocked → "Close other PocketRAG tabs to finish updating".
- [x] Deployed: Worker `4b786cd0`, Pages `49072ce3`; `master`, `v1.7.0` and `v1.8.0` pushed.
- [ ] **Relevance floor** for "Nothing found" (deferred: no score floor; "Nothing found" comes
      from empty retrieval or a disclaimer-only reply).
- [ ] Math in the PDF export (LaTeX source stays as text) — **owned by Phase 13**.
- [x] Move the two answer toggles into Settings — v1.9 (Let AI fill gaps in Settings › Answers; Check book answers behind `VERIFY_UI`).
- [ ] Verify: book values from garbled maths extraction (spaced fractions "1 50", multi-value
      "a = −3, b = 1") cause most disagreements; multi-part solutions are never checked; 17 of
      30 pairable problems got no consistent value from two solves.
- [ ] The f′(3)-style METHOD label depends on the model citing each step paragraph; 4/4 local runs
      after the last prompt change, but flash-lite has dropped citations before.
- [ ] Citation buttons (click-to-verify) only render for the single-page "(Doc N, page M)" form;
      multi-page citations are parsed for labels but shown as text.
- [ ] Cross-language answers can't be NOTES: lexical support compares an English paragraph with
      Spanish/Hindi passages (fails safe to "No source cited").
- [ ] Cross-lingual x1 (Hindi) dropped from rank 2 to outside the top 3 with the reranker gate.
- [ ] Non-streaming answers (Grok, OpenRouter, web search) don't report truncation.
- [ ] Nested lists, table alignment, images: not in the Markdown subset.
- [ ] Firefox / Safari / real-phone MathML rendering unverified (Chromium desktop + Pixel 7
      emulation only).
- [ ] KaTeX adds ~75 kB gzip to the main bundle; lazy-load it if first paint matters.

### v1.7.0 — reading engine (Phase 11)
- [x] `pageStructure.ts` units, markers, headers/footers, TOC, two columns, page labels.
- [x] DB v2 `units` store; old documents keep chunks + one "Re-read for better results" line.
- [x] Unit retrieval (v1.6 window order kept; shared-window units scored; title boost; TOC out
      of top 3); whole unit within 5 × 2,000; linked solution; second hop.
- [x] Problem↔solution links (math.pdf: 258 links; 3, 9, 10 verified live).
- [x] Caption-driven figures (ids Q1: Figs 1–3, uncut, no banner); page crops + Text view.
- [x] Page quality (blank/figure-only not flagged); pdf.js worker source-map comment stripped.
- [ ] Two answers on one row ("10." and "11." side by side) — "11." not seen as a marker.
- [ ] Unruled tables without captions; >2 columns; nested units (sub-sections).
- [ ] Firefox/WebKit check of the unit crops and Re-read line (Chromium only so far).
- [ ] Re-read offered per document only; a "Re-read all" for libraries with many old documents?
- [ ] Highlight read-back on real maths PDFs is 83% (math.pdf) — v1.5 limitation, investigate.
- [x] Push `master` and tag `v1.7.0` to GitHub (pushed with v1.8.0).

### v1.6.0 — key-safety audit and hardening (Phase 10)
- [x] Worker canaries on every path (`canary.test.ts`); central `redact()`; two leaks fixed
      (non-key-shaped key in a thrown message; pasted key as model id).
- [x] Invocation logs off, traces off (live settings read back); privacy page + tests.
- [x] Client canaries (`e2e/step-k-key-canary.cjs`), Chromium, Firefox, production: 0 hits.
      Key input uncontrolled, password-manager-ignored, cleared on provider change.
- [x] HTML sinks: DOMPurify config, `safeExternalUrl`, `htmlSinks.test.ts` inventory. CSP unchanged.
- [x] gitleaks CI + pre-commit hook + config; full history clean. `npm audit` 0 / 0.
- [x] Experimental-list parity (Anthropic verified), equality test.
- [ ] **You:** enable GitHub secret scanning, push protection, Dependabot alerts/updates,
      private vulnerability reporting, and require the `gitleaks` check on `master`.
- [ ] **Every clone/agent:** `git config core.hooksPath .githooks` (and gitleaks on PATH).
- [ ] Trusted Types (`require-trusted-types-for 'script'`) would make the one remaining
      `dangerouslySetInnerHTML` sink policy-enforced — a CSP change, only on your decision.
- [x] `npm run eval` re-run after the dependency bumps: identical to v1.5.1 in every group.
- [ ] npm 10.9.8 fails on this lockfile (`edgesOut` arborist bug); use `npx npm@11 install`.
- [ ] OpenRouter `/models` sends the key twice to openrouter.ai (key check + catalog); the
      catalog is public — drop the header there if OpenRouter's catalog doesn't filter by key.

### v1.5.1 — stream CPU, reranker memory, search form (Phase 9)
- [x] Plan: not readable with the wrangler OAuth token (no billing scope); `usage_model`
      "standard". Assumed Free.
- [x] Coalesced deltas (50 ms / 4,096 chars), inline decode, IdentityTransformStream;
      `worker/bench`. Live CPU 27.2 → 13.2 ms (one call).
- [x] Reranker released after each rerank, 5 pairs per call; reload 38-44 ms from cache.
- [x] `searchForm` on both sides (embeddings, BM25, source match, chunk token counts);
      rebuilt English recall@1 doc 97.7 → 100, all 93.2 → 95.5 (plain 100 / 97.7).
- [ ] f6 ("What could hurt profits?") ranks the finance table first now that "profit" reads
      correctly there (rank 2 → all-documents recall@1 95.5%). Revisit with real reports.

### v1.5 — maths fidelity, kept PDF, This device only (Phase 8)
- [x] Text rebuilt from pdf.js geometry (`mathText.ts`): `^`/`_` scripts, `(num)/(den)` for
      barred fractions, ligatures rejoined; fidelity maths 97.7 → 99.9%, maths-heavy 93.0 →
      99.7%; lazy re-extraction ("Re-reading the PDF"); page region beside the verbatim block.
- [x] PDF kept in `pocketrag-files` (on by default, global + per-document off, 50 MB cap,
      QuotaExceeded fallback, removed by Delete document / Delete everything).
- [x] This device only: enforced in `egress.ts` + `deviceOnly.test.ts`; Receipt "Nothing sent".
- [x] Per-page OCR for low-confidence pages, consent-gated, Receipt purpose `page-ocr`.
- [x] Privacy page re-audit + privacyFacts tests; first-run download notice (159 MB / 16.5 MB).
- [ ] English recall@1 fell with the rebuild (100 → 95.5% doc, 97.7 → 90.9% all; recall@5 100%):
      rank-2 flips at cosine ties and one chunk-boundary move. Try embedding a notation-free
      copy of each chunk (keep the shown text rebuilt) if it shows up with real PDFs.
- [ ] Fractions without a drawn bar, radicals' extent, matrices, rotated text: plain reading.
      A script made of several items ("1", "0" as separate items) becomes `^1^0`.
- [ ] Hindi vowel signs: pdf.js 6.2 drops ActualText (keeps only MCID). A fix means reading
      the content stream's marked-content dicts ourselves; per-page OCR is the workaround.
- [ ] Cross-lingual all-documents recall@5 is 0% with seven fixture documents (doc scope 100%).
      Needs a multilingual reranker under the download budget, or language-aware fusion.
- [ ] Notes-tab files aren't kept (memory only). Keep them too if users ask (same store).
- [ ] Per-page OCR loses the page's highlight (OCR text has no item layout).
- [ ] Safari/WebKit: IndexedDB Blob storage and the quota path are unverified there.
- [ ] **Peak memory ~1 GB browser-wide, set by indexing** (v1.5.1 correction: the tab reaches
      752 MB on a 50-page PDF with no question asked; questions add 50-145 MB). The reranker
      is now released after each question (no measurable peak change; WASM memory doesn't
      shrink). Next: look at the e5 session and pdf.js parse during indexing (embed in
      smaller groups, release the page proxies sooner).
- [ ] **Streamed answer CPU 13.2 ms live (v1.5.1; 27.2 ms in v1.5.0)**, over the Free plan's
      nominal 10 ms; Cloudflare let it finish. Warm benchmark medians are 1.2-4.6 ms; the rest
      is cold code on fresh isolates. Options, each to be measured first: a smaller Worker
      bundle (62.8 KB today), or the shared tier non-streaming for method-mode answers
      (non-streaming measured 4.85 ms, at the cost of no text until the end).
- [ ] A worked example split across chunks: a four-part question got Example 2's start only
      ("the text cuts off"). Extend `followMethod`-style page expansion to verbatim/explain
      questions, or chunk on example boundaries.

### v1.4 — diagram crop + click-to-verify (Phase 7d)
- [x] Figures cut from the cited page (operator list: images + merged vector paths), at most
      2 per answer, whole page "figure not isolated" / scans / notes, in the PDF export.
- [x] Click-to-verify dialog with pdf.js highlight; `itemRange` stored per chunk, text search
      for older chunks (36/36 fixture chunks both ways); scans/notes without highlight.
- [ ] Safari/WebKit and a real screen reader on the dialog (Chromium + Firefox only).
- [ ] Figures from a multi-page scanned note: OCR notes have no page numbers, so page 1 is
      shown. Needs per-page OCR text to fix.
- [ ] Vector figures made only of text (a text-box "diagram") aren't found; a table counts as
      a figure. Both are heuristic limits; revisit with real user PDFs.
- [x] Store the PDF itself so figures and highlights survive a reload — done in v1.5 (on by
      default with off switches; see above).

### v1.3 — streaming (Phase 7c)
- [x] Streamed answers (Gemini shared + BYOK, OpenAI, Anthropic), Stop, interrupted turns,
      Receipt `interrupted`, Discord phase, loading stages, download bytes, indexing bars.
- [ ] Live-verify OpenAI and Anthropic streaming (fixture-tested only; no key files).
- [ ] Very long OpenAI answers (~2,000 tokens) approach the Free plan's 10 ms CPU (benchmark
      p90 9 ms for the pump alone). If it bites: Workers Paid, or cap output tokens.
- [ ] Include the tokenizer (17.1 MB) in the download-bytes line (loaded separately today).
- [ ] Stream web-search answers only after a Search Suggestions compliance check.
- [ ] Streaming for Grok and OpenRouter (both offer OpenAI-shaped SSE; needs fixtures + live keys).

### v1.2 — edit / regenerate / branch, dark-mode fields, axe (Phase 7b)
- [x] Edit any question / regenerate an answer → a sibling version with a fresh retrieval;
      "‹ n/m ›" navigator; active branch persisted; history from the active path only;
      Retry stays separate (same turn).
- [x] Point 11: dark-mode key field, picker and options, placeholders, autofill rules
      (stylesheet only); axe-core over landing / app / picker / Receipts / privacy, both
      themes, Chromium + Firefox: 1 serious fixed, 0 left.
- [ ] Switching to an earlier turn's other version opens that branch's *newest* leaf, not
      the leaf last viewed in it (`latestLeafUnder`). Remember a per-branch last leaf if
      users find this surprising.
- [ ] Deleting a single version (not the whole conversation) isn't offered.
- [ ] Verify the branch announcements with a real screen reader (DOM-checked only).

### v1.1 — answers from your documents, any subject, any language (Phase 7a)
- [x] Eval harness (`npm run eval`, `eval/`): generated own-content fixtures (maths
      worked examples incl. new-number variants and hard negatives, finance table,
      biology, Hindi, Spanish, one scanned page), recall@1/3/5 + MRR per language,
      baseline recorded on the pre-v1.1 code. Optional answer eval skipped (no
      `/tmp/pocketrag-scratch/eval.key`).
- [x] Multilingual retrieval: `multilingual-e5-small` adopted on the numbers (ARCHITECTURE.md
      v1.1); BM25 Unicode tokenizer + no BM25 credit for zero-score chunks; reranker
      English-only (`shouldRerank`); per-document `embeddingModel` + one-time re-index;
      revision pins; embedding-client request queue.
- [x] Worked-example fidelity: verbatim "From your notes (page N)", `followMethod` method
      mode (Worker first), example + arithmetic note beside the answer, answer language
      follows the question.
- [ ] **pdf.js loses Devanagari text** that Chromium-made PDFs map only via marked-content
      ActualText (vowel signs, conjuncts; Poppler reads the same file). Options: read
      ActualText from the operator list, an upstream pdf.js fix, or point users to Notes
      OCR. Hindi recall@1 is 64.7% on our PDF vs 100% on clean text.
- [ ] pdf.js's own text join (no separator, space at EOL) fixes split `fi` ligatures
      ("pro fi t") and in-word spaces; measured no retrieval gain on the fixtures, so not
      shipped. Revisit with a fixture whose answer depends on a ligature word.
- [ ] Cross-lingual retrieval (English question, Hindi/Spanish notes) fell in the
      all-documents scope (recall@5 60 → 20, n=5). A multilingual reranker would help but
      the smallest found is ~118 MB (over the download budget).
- [ ] Re-indexing keeps old chunk boundaries (the PDF isn't stored). A re-upload re-chunks
      with the e5 tokenizer.
- [ ] transformers.js 4.2.0's `AutoTokenizer.from_pretrained` sends a 1-byte range probe to
      `resolve/main/tokenizer_config.json` (its `get_tokenizer_files()` ignores the
      revision). Bytes loaded are pinned. Fix: rewrite `/<model>/resolve/main/` to the pinned
      commit in `egress.ts`'s `downloadFetch`, or upgrade transformers.js once fixed.
- [x] Live-verify a multi-part Gemini answer end to end — done in v1.5 (Session 47): a
      four-part non-streaming shared answer came back whole (1,371 chars, 4.85 ms CPU).
- [ ] Add more Hindi/Telugu fixtures from non-Chromium producers (Word, LibreOffice) to
      see whether the ActualText loss is producer-specific.

### Worker hardening + error UX (Steps A-D)
- [x] **Step A** — provider failure classification (`key_rejected` /
      `provider_rate_limited` / `request_rejected` / `provider_unavailable`), error
      bodies scrubbed at source (`providerError()`), `redactKeys` backstop at log +
      Discord, key/model pattern validation, OpenAI non-chat denylist, OpenRouter
      `GET /key` gate, tier-aware Discord gating. Commit `85a925d`; Worker deployed as
      `b612f443` (rollback target: prior version `7cc4bd27`). See ARCHITECTURE.md
      (classification table) and SECURITY_REVIEW.md §6 (Step A update).
- [x] **Step B** — UI shows the Worker's `error` verbatim and picks an action from
      `code`/`source` (Check your key / Use your own key / Choose another model / Try
      again, with focus moves); explicit model choice after a fetch (only Gemini's
      pinned model is auto-selected); always-mounted `aria-live` failure regions;
      `FAILURE_CODES` parity test; `e2e/step-b-failures.cjs`. Commit `32e3d09`; Pages
      deployed as `f7043c66` (rollback target: `869ce49a`). See ARCHITECTURE.md (Step B
      entries) and AGENTS.md (Step B standing rules).
- [x] **Step C** — enforced CSP + security headers in `public/_headers` (report-only
      on a preview, then enforced on the preview, then production); `img-src 'self'`;
      DOMPurify 3.4.17 + memoized sanitizer; transformers.js pinned to exactly 4.2.0;
      ONNX Runtime kept on jsDelivr at a pinned path (self-hosting rejected: 4.3.x wasm
      is 25.62 MiB > Pages' cap) and the unused 22.48 MiB wasm no longer emitted; SRI
      tried and dropped (can't fail closed); `e2e/step-c-csp.cjs`. Commits `047a197`,
      `2146f71`, `41931e3`; production deployed as `8c992a01` (rollback target:
      `f7043c66`, via the Pages API `.../deployments/f7043c66-…/rollback`). See
      ARCHITECTURE.md (Step C), SECURITY_REVIEW.md §7, AGENTS.md (Step C rules).
- [ ] Toolchain bump commit: root vitest >= 4.1.11 plus a vite/postcss/nanoid/
      source-map-js refresh; worker wrangler 4.151.1 (+ vitest >= 4.1.11). Compare
      `wrangler deploy --dry-run` output before/after; don't redeploy the Worker unless
      it changed.
- [x] ~~Pin the Hugging Face model revisions~~ — done in v1.1 (Phase 7a): the new
      embedder `Xenova/multilingual-e5-small@761b726dd34fb83930e26aab4e9ac3899aa1fa78` and
      the reranker `Xenova/ms-marco-MiniLM-L-2-v2@b84c4fa7efd7b4801931e75773c940f002a494f5`
      (`src/lib/searchModels.ts`, tested to be full SHAs).
- [ ] Gemini search suggestions: resolve the ToS question before promoting web search
      (terms say not to modify Search Suggestions without written permission, and
      DOMPurify currently strips Google's leading `<style>`, so the widget renders
      unstyled). Persistence is settled: the history DB never stores it (Phase 1); it
      still sits in `QueryPanel`'s in-memory turns for the session's display.
- [x] Friendly error when the embedding model/runtime download fails, with a Try again
      that re-downloads (Phase 5b; the cached load promises are now dropped on failure).
- [ ] Safari verification (Playwright WebKit needs system libraries here; Safari loads
      a different ORT pair, `ort-wasm-simd-threaded.{mjs,wasm}`).
- [ ] Optional: make the API-key input uncontrolled, so React stops mirroring the key
      into the `value` attribute.
- [ ] COOP/COEP cross-origin-isolation experiment for threaded wasm (our cross-origin
      loads are all CORS fetches, so COEP may not break them — untested).
- [x] **Decide: KV failure mode before Step D.** Decided (Phase 3c): fail open on the
      Free plan. Every KV call is caught; a weak per-isolate in-memory fallback limiter;
      CORS-safe 500 safety net. See ARCHITECTURE.md "KV fails open".
- [ ] **Durable Objects for counters** — the per-IP buckets and the breaker are KV
      get-then-put (non-atomic, eventually consistent), and while KV fails the fallback
      limiter is per isolate. A Durable Object per bucket makes them exact. Do it if abuse
      shows up in the logs (`kv_call_failed` lines, shared quota burning faster than users).
- [ ] **The real EEA 403 is still unseen live** — `region_restricted` is covered by unit and
      mocked e2e only (no EEA egress from this machine). Check from an EU/UK/CH vantage
      point when one is available.
- [x] **Step D** (Phase 3c) — `retryAfterSeconds`/`resetAt` on our 429s and on
      rate-limited 502s when known (provider hint or the shared Gemini breaker), and a
      countdown in the UI. See ARCHITECTURE.md "Retry timing".
  - [x] Quota refund on shared-tier failures: **deliberately not built** (decided Phase
        3c). Every 502 still spends one request. Revisit only with evidence; own-key
        failures should never refund (fake-key spam).
  - [ ] A real Gemini 429 carrying RetryInfo has never been observed; the documented shape
        is a test fixture only.
- [x] **Phase 5a fix** — at the breaker cap, Try again waits for the Worker's additive
      `cooldownSeconds`, not midnight Pacific (`02f402d`, Worker `24733ba0`).
- [x] **Phase 5a automatic BYOK model picker** — `src/lib/modelLadder.ts` + ByokPanel
      proposal/higher/lower/confirm, manual model-id escape hatch, model-rejected steps
      down a rung (`663d1d5`). No model list rendered.
  - [ ] Gemini / OpenAI / Grok / OpenRouter pickers are fixture-tested only (no live key
        list checked).
  - [x] **Live Anthropic check through production** (Phase 6, v1.0.1): `/models` returned
        14 ids, ladder haiku-5-5 / sonnet-5-5 (Recommended) / opus-5-5; one answer on
        `claude-haiku-5-5` → 200, turn Receipt `api.anthropic.com` + model, restored on
        reload; fake key → 502 `key_rejected`. "(Experimental)" label removed (Pages).
  - [ ] Drop `'anthropic'` from the Worker's `EXPERIMENTAL_PROVIDERS` on the next Worker
        deploy (then restore exact equality in `experimentalProviders.test.ts`).
  - [ ] `claude-fable-*` ids are returned by Anthropic but ignored by the ladder (unknown
        family, by design); add a family rule if it should be offered.
  - [ ] Families the ladder doesn't know (e.g. a new Anthropic family name) are ignored by
        design; add a family rule in `modelLadder.ts` when one appears.
### Chat history + Receipts (per-answer egress ledger)
- [x] **Phase 1** — persisted history DB (`pocketrag-history`, separate from the
      documents DB), conversation tree ops, `chatStore`, and the egress wrapper every
      outbound request goes through (in-memory session log). No UI, no Worker change,
      not deployed. Commits `36ef802`, `3b81d47`. See ARCHITECTURE.md (history DB,
      egress), SECURITY_REVIEW.md §1.1 correction + §8, AGENTS.md (Phase 1 rules).
- [x] **Phase 2a** — store and egress plumbing + Worker echo (commits `36dea5b`,
      `c9d54c5`, `f8ab63a`, `5b90205`). Fixed: `settleTurn()` after a conversation
      switch, grounded entries freed on any conversation's delete. Worker deployed
      `483afdc9` (rollback target `b612f443-ed53-44e0-8cce-1877c8b7ce2b`); Pages not
      redeployed.
- [x] **Phase 2b** — chat-history UI + Receipts + e2e (`830ed48`, `7dd2306`, `b1339ef`,
      `ca947ac`), deployed to a Pages **preview only**: `https://phase2.pocketrag.pages.dev`
      (`41d6f8c8`). Step-b and step-c (Chromium + Firefox) green; every observed request
      reconciled to a Receipt row.
- [x] **Phase 2c** — UI fixes (`3731fea` not-retained cards show only the placeholder;
      `6599f8d` Receipt limits text split, the rest in "What this doesn't show";
      `96b94cb` This session grouped by purpose + host, no Size on downloads, step-c
      purpose check) and the **production Pages deploy: `785e99d2`** (2026-10-23, from
      `96b94cb`). Rollback target: `8c992a01-829a-4b8c-9a05-60d5c07d85e8` via the Pages API
      `POST .../accounts/da55acd99cee5a43df7d397dd80af4e3/pages/projects/pocketrag/deployments/8c992a01-829a-4b8c-9a05-60d5c07d85e8/rollback`
      (exact command in AGENTS.md Session 35). Live check passed: one real shared answer,
      Receipt matched the request, reload restore, Delete everything, no re-download.
      **Phase 2 is done.**
- [x] Copy (commit 8): landing page + README egress claims, approved as amended, shipped
      (`8e51588`) with the README Receipts showcase (`bf29927`) and index.html meta/OG
      (`5efe65a`); production `1fd1b422` (rollback target `785e99d2`). The free-tier
      data-use line was checked against the primary Gemini API terms (2026-03-23 version).
- [x] **Gemini terms: EEA/CH/UK users.** Geo-blocked (Phase 3b): the shared `/answer`
      and `/ocr` return 403 `region_restricted` for EU27 + IS/LI/NO + CH + GB
      (`worker/src/region.ts`), before the rate limit or any provider call; BYOK and
      `/models` unaffected. Landing + README say so; `ByokPanel` shows the free-tier
      data-use line while the shared tier is on. Worker `6beeb4b6`, Pages `f3f4aa6a`. Gaps
      (VPNs, wrong geo-IP, fail-open on unknown country) in SECURITY_REVIEW.md §9.
- [x] Favicon: the LockSimple mark from the og-image (Phase 5b).
- [ ] Re-check the free-tier data-use copy whenever the Gemini API terms change (the
      landing, README and og description quote it).
- [ ] Not verified yet: CORS preflights on Firefox against the live Worker (Chromium: one
      observed via CDP, paired with its POST); the `quota` banner with a real
      `QuotaExceededError` in a browser (Chromium's quota override had no effect;
      simulated for the screenshot); Safari/WebKit.
- [ ] e2e: step-c's preflight pairing reads Playwright `request` events, which surfaced no
      preflight even live; use a CDP `Network` session (as the Phase 2c production check
      did) if it should ever pair a real one.
- [ ] Shared `/answer` took 20.1 s in the production check (one sample, inside the 60 s
      timeout) — watch for a pattern before acting.
- [ ] e2e: root-cause the live `/models` hang on the long-lived route-mocked page (worked
      around with a route-free tab).
  - [ ] OpenRouter router ids (`openrouter/auto`): the echo repeats the requested id;
        the actual model is only in OpenRouter's response `model` field (not read).
- [ ] Deferred (decide later): branching UI (edit / regenerate / sibling switcher — the
      tree ops exist); OCR and `/models` egress persistence; history export/import
      (pairs with the documents export below; import is a new untrusted input; the
      grounding terms bar using grounded results "to create a database"); Worker echoing
      `{provider, model}` so shared-tier turns record their model instead of `null`
      (needs a Worker deploy); whether deleting a document should cascade to turns that
      cite it.
- [x] Shared-Gemini free-tier data-use disclosure on the landing page and README, and the
      egress claims reworded (Phase 3a, `8e51588`). Not yet in the app's main screen
      itself (only the landing page, shown once per browser).
- [x] Discord: webhook rotated 2026-11-08. Old and leaked webhooks deleted; one new
      webhook (`pocketrag_worker`, #worker-alerts); `DISCORD_WEBHOOK_URL` re-uploaded with
      `wrangler secret put` after a 204 test post. URL never committed.
- [ ] Discord positive check: a real alert from the Worker's own failure path has not
      been observed since the rotation (the 204 was a manual test post).
- [ ] Grok bad-key detection relies only on the message regex `/\bapi key\b/i` (its
      code is a generic `invalid-argument`) — breaks silently if xAI rewords it.
- [ ] Grok / OpenRouter success paths still unverified (no working key). Anthropic verified
      in Phase 6.
- [x] `index.html` title / meta description / canonical / Open Graph + Twitter tags and a
      1200×630 og-image (`5efe65a`).
- [x] Privacy and terms page (Phase 5b): in-app `#privacy` view, drift-tested.
  - [x] Repo made public; Pages `65077398` re-promoted; tagged `v1.0.0` (`50770af`).
- [x] Live-capture the answer Receipt's model + size on production — done in Phase 6 on
      the Anthropic turn (`li[data-egress-id]` outside "This session": 595 B = request
      body, model shown, identical after reload).
- [ ] Low priority: HSTS header in `public/_headers` (Pages serves none). The `.dev` TLD is
      HSTS-preloaded, so `pocketrag.pages.dev` should already be HTTPS-only in preloading
      browsers — unverified.
- [ ] Optional: `observability.logs.invocation_logs: false` on the Worker (keeps our failure
      lines, drops the per-request record the privacy page now discloses); needs a Worker
      deploy and a page update.
- [ ] IndexedDB export (documents + conversations) — see "Chat history + Receipts" for
      the grounded-turns constraint.
- [ ] Client-side error monitoring.
  - [ ] Client-side CSP violation collection (today `report-uri /__csp-report` points at
        nothing, so production violations aren't recorded).
- [ ] CI + E2E tests.
  - [ ] Wire `e2e/step-b-failures.cjs` and `e2e/step-c-csp.cjs` into CI when the CI
        item lands.
- [ ] a11y: `aria-live` for the answer itself and other status updates (failure
      banners done in Step B; branch changes done in v1.2). Autofill styling done in v1.2
      (stylesheet only; the autofill state itself can't be automated — check by hand once
      with a saved key in Chrome and Firefox). (API-key input label done in Step B.)
- [ ] Verify the `aria-live` announcements with a real screen reader (NVDA/Narrator);
      only DOM-checked so far.
- [ ] PWA (manifest + offline shell).

### Earlier sprint notes
Milestone 6 (multi-document, bulk upload, cross-document retrieval, restore-on-reload),
the deferred "delete a persisted document" scope, **Milestone 7a (BYOK, Gemini-only)**,
and now the first slice of **Milestone 7b (BYOK, OpenAI added as a second provider)**
are all complete and deployed.
- Frontend: https://pocketrag.pages.dev (Cloudflare Pages)
- API: https://pocketrag-answer.abhiram-dev.workers.dev (Cloudflare Worker)
OpenAI BYOK verified end-to-end against the **live production site** (Session 9, source
`152121b`): a real visitor can toggle "Use your own API key," pick OpenAI from the
provider selector, enter a real key, fetch the live model list, pick a model, and get a
real grounded answer — all on `pocketrag.pages.dev` itself, not local dev. Worker
deployed first (backward compatible — `SUPPORTED_PROVIDERS` gaining `'openai'` doesn't
affect existing `'gemini'` requests), then Pages. Bundle-hash-verified against the live
site. The `wrangler tail` key-leak check was completed via a workaround (run by the user
directly, outside the session's Bash tool — see AGENTS.md Session 9's Known Environment
Limitation note) after `wrangler tail` was confirmed unable to connect from this
session's execution environment.

**Milestone 7b — all 5 BYOK providers now exist and are live on `pocketrag.pages.dev`
(Session 11, source `305ef4a`).** Gemini and OpenAI remain fully proven (real
grounded-answer E2E verified live, per Sessions 8-9). Anthropic, Grok, and OpenRouter
are shipped as **Experimental**: selectable in `ByokPanel.tsx`'s provider picker (no
longer disabled/hidden — that was Session 10's now-superseded `VERIFIED_PROVIDERS`
gate) with a visible "(Experimental)" label and caveat text, since none of the three
has a working test key to prove a real *successful* answer/model-fetch call. What
**is** live-verified for all three, as of this session: the **failure path**. A
deliberately-invalid key was sent against the live Worker for each of the three,
producing a real `502` with the sanitized `"This provider isn't fully supported yet.
Please try Gemini or OpenAI for now — we're working on it."` message (never the raw
provider error) — and `wrangler tail`, run by the user per the established workaround,
confirmed the corresponding structured log entry (`logProviderError` in `index.ts`)
landed cleanly in Workers Logs for all three, with no trace of the fake key. This same
log-and-sanitize path was extended uniformly to Gemini/OpenAI too, not just the 3
Experimental providers. See AGENTS.md Session 11 for the honest scope-of-proof caveat
on what this specific check does and doesn't prove about key-leak resistance, and
Session 12 for the message-wording reword (`ebc1670`) and its live re-verification.

**Discord webhook notifications for provider-call failures — built and live
(Session 13).** Every failure across all 5 BYOK providers on both `/answer` and
`/models` now posts a sanitized embed (provider, model, status, message — the same
already-key-free string `logProviderError` uses) to a Discord channel via
`worker/src/discord.ts`, fire-and-forget via `ctx.waitUntil` (never blocks/delays the
response, never throws). Suppressed to one alert per `(provider, endpoint)` per
10-minute window (`discord-notify:<provider>:<answer|models>` in the existing
`RATE_LIMIT_KV`) — `/answer` and `/models` are tracked independently since they can
fail on their own. `DISCORD_WEBHOOK_URL` is an optional Worker secret (mirrors
`GEMINI_API_KEY`'s setup); the feature is fully inert until it's set.

Live-verified with real requests against the deployed Worker: suppression confirmed
(a same-provider, same-endpoint repeat within the window produced zero Discord
messages), endpoint-independence confirmed (`grok`'s `/answer` and `/models`
suppression windows fired independently), and genuine invalid-key rejections were
cleanly captured and delivered with no key leak for `openrouter`/`/answer` (`401
Missing Authentication header`), `grok`/`/models` (`400 Incorrect API key provided`),
and — re-verified once its suppression window naturally cleared — `grok`/`/answer`
itself with the correct model id (`grok-4`, not the stale `grok-beta` the first check
mistakenly used): `400 Incorrect API key provided`. **No open gaps remain**: all 5
providers' failure paths and the full Discord notification system are fully
live-verified. See AGENTS.md Session 13 for the full story.

**Milestone 7c + Milestone 8 + general styling/UX pass — built and live (Session 14).**
Combined per explicit user sequencing (queued at the end of Session 13). Minimalist
Swiss design system, light + dark (OS-preference only, no manual toggle), Inter font
(self-hosted, not Google Fonts CDN), `@phosphor-icons/react` (the one new dependency
this session). New shared primitives (`src/components/ui/Button.tsx`,
`StatusBanner.tsx`) and a real error taxonomy (`src/lib/errorTaxonomy.ts`) replace
every ad-hoc colored box and generic error string across `DropZone.tsx`,
`DocumentList.tsx`, `ByokPanel.tsx`, and `QueryPanel.tsx`. Rate-limit responses now
carry an exact `resetAt` timestamp (`worker/src/rateLimit.ts`/`index.ts`), formatted
in the user's local timezone — satisfies Milestone 8's literal requirement, which
nothing in the API carried structured data for before this session. A real keyboard-
accessibility bug (file-upload trigger unreachable via Tab, `display:none` vs.
`sr-only`) was caught by a Playwright pass and fixed. Frontend: 61/61 tests. Worker:
151/151. Deployed and bundle-hash-verified live. See AGENTS.md Session 14 for the
full design-system rationale, the `invalid-key` taxonomy scope correction found during
implementation, and per-file restyle details.

**Milestone 11 — Better retrieval, Phase A + B of 3 built and live (Sessions 15-16).**
Staged plan: Phase A (hybrid keyword+embedding search, Session 15) and Phase B
(client-side reranking, Session 16) done; Phase C (multi-turn conversation context)
remains, a separate future step — see AGENTS.md Sessions 15-16 for the full staging
rationale and the decisions locked in for C (frozen per-conversation Doc N labels,
client-side context blending for follow-ups, not LLM query rewriting).

Phase A: `src/lib/bm25.ts` + `hybridRankChunks` in `retrieval.ts` (Reciprocal Rank
Fusion, k=60), now the unconditional default for every query. Phase B: `src/lib/reranker.ts`
+ a second model in `embedding.worker.ts` (`Xenova/ms-marco-MiniLM-L-2-v2`, the
smaller of two real MS MARCO cross-encoder sizes checked — chosen specifically to
avoid roughly doubling the app's first-use download) — hybrid search now retrieves a
15-chunk pool, reranks it, keeps the top-3, with a graceful fallback to hybrid-only
results if reranking itself fails. Real progress UI added for the reranker's one-time
model download (`"Downloading reranking model — N%…"`, matching `DocumentList`'s
existing convention), not left as a silent gap.

Both phases live-verified with a real multi-chunk PDF — Phase A: a chunk with a
unique exact-match term correctly outranked two topically-similar-but-wrong chunks.
Phase B: displayed scores visibly switched from RRF values to real cross-encoder
logits, confirming live execution; same correct chunk still surfaced; ~3.9s full
round-trip including a cold model download. **Known follow-up, not yet fixed:** the
Sources list's displayed "score" uses two different, confusing scales depending on
whether reranking ran (bounded RRF value vs. unbounded raw logit) — noted for a
future UI polish pass, not a correctness issue. Frontend: 81/81 tests. Both phases
deployed frontend-only (neither touches Worker code).

**Milestone 11 Phase C — split into C1 (Session 17) and C2 (Session 18), both done.
Milestone 11 is now fully complete (Phases A, B, C1, C2 all live).** C1: frozen `Doc N`
labels across a conversation — the client now echoes back the `docLabels` map from its
last answer, and `assignDocLabels()` (`worker/src/labels.ts`) only appends labels for
newly-seen documents, never reassigning an existing one. New `docLabels` field on
`AnswerRequestBody`, capped at `MAX_DOC_LABELS` (20) and rejected on malformed/duplicate
entries. `checkGrounding()` needed no logic change — see AGENTS.md Session 17 for why.
Live-verified: direct-curl proof that an earlier document's label survives a turn where
it isn't retrieved, and a real 3-turn browser run with zero console errors.
ARCHITECTURE.md's "NOT stable across queries" note is superseded — see the updated
citation-labels bullet there.

**C2 (Session 18): client-side retrieval-query blending, prompt history, and the
conversation UI.** Two deliberately separate mechanisms per the locked Session 17
design: (1) `src/lib/conversation.ts`'s `buildRetrievalQuery()` folds only the
immediately preceding question (`RETRIEVAL_HISTORY_TURNS = 1`) into the query text used
for embedding + BM25 (`hybridRankChunks`) — never sent to the Worker as-is, and the
cross-encoder reranker still scores against the literal question. (2) A new capped
`history` field (`MAX_HISTORY_TURNS = 3`, `worker/src/validate.ts`) crosses the wire and
is interpolated into `buildPrompt()`'s "Conversation so far" section with an explicit
"don't cite from this" instruction — `checkGrounding()` needed no logic change (a
citation echoed from history that isn't in *this* turn's passages still correctly trips
`hasUnknownCitation`, documented in `grounding.ts`). `QueryPanel.tsx` stores a capped
(`MAX_STORED_TURNS = 10`) conversation-turn array, renders past turns in a collapsible
"Conversation" block (same box styling as the live answer, native `<details>` pattern
reused from "Sources"), and a new "Clear conversation" button resets turns + the frozen
`docLabels` map + the current answer, restarting `Doc N` numbering — without touching
document selection/scope. Worker: 177/177 tests (+13). Frontend: 87/87 (+5, including
new `src/lib/conversation.ts` + `conversation.test.ts`). Live-verified with a real
4-turn conversation across two hand-written PDFs (6 chunks total, so `TOP_K=3`
retrieval genuinely filters): a vague pronoun follow-up ("What page is that on?") still
surfaced the correct chunk in Sources via blending alone, the Doc N legend stayed
consistent across turns, and "Clear conversation" verifiably restarted numbering at
`Doc 1`. Deployed and bundle-hash-verified live on both `pocketrag-answer.abhiram-dev.workers.dev`
and `pocketrag.pages.dev` (`index-DS5Pe43A.js` / `index-C5Ba68Le.css` match exactly
between the local build and the live site). Two minor non-blocking follow-ups noted,
not fixed — see 🐛 Known Bugs below. See AGENTS.md Session 18 for full detail.

**Milestone 13 — Export conversation as PDF ✅ COMPLETE (Session 19).**
`buildConversationPdf()` (`src/lib/pdfExport.ts`) renders every turn in the current
conversation, in order, plus the current turn's retrieved chunks as a Sources section
(deliberately scoped to the current turn only — past turns' chunks were never retained
in `QueryPanel` state per Session 18's `ConversationTurn` shape). jsPDF chosen over
pdf-lib for its built-in `splitTextToSize()` text-flow — pdf-lib has no equivalent and
would have needed a hand-rolled line-wrapper first. jsPDF does not paginate on its own;
`ensureSpace()` is real manual page-break logic (checks remaining vertical space before
every wrapped line, calls `addPage()` and resets the cursor), directly exercised by a
test that forces a break and asserts content actually continues on the next page.
Live-verified with a real 8-turn, 2-document conversation (`wrangler dev` + Vite dev,
real Gemini): across two separate runs (2 pages and 3 pages, since real answer length
varies), all turns present in order, no truncated/overlapping text at any break, correct
`Doc N` legend on every turn, correct ungrounded-warning rendering, Sources appearing
exactly once for the current turn only. See AGENTS.md Session 19 for the full story,
including the new standing environment note on verifying PDFs in this project (below).

**Milestone 10 — Diagram-aware Q&A, Phase A of 3 ✅ COMPLETE (Session 20).**
Local-only diagram-likely detection, deliberately staged as the first of three phases
given this feature's trust-model weight (the first feature where a raster image, not
just a text snippet, could ever leave the browser — see the full staged plan at
`/home/abhi/.claude/plans/gentle-honking-lemon.md` for the provider-support research
and the three architectural forks resolved with the user before any code was written).
Phase A ships two independent, honestly-imperfect signals ORed together: a structural
one (`src/lib/pdf.ts`'s `pageHasImage()`, a real `pdfjsLib.getOperatorList()` check for
image-paint operators — misses vector-drawn diagrams, false-positives on decorative
images) and a lexical one (`src/lib/diagramHeuristic.ts`'s `isDiagramLikely()`,
word-boundary figure/fig./diagram/chart/graph/table/illustration match — misses
uncaptioned diagrams, false-positives on incidental mentions). Surfaces as a "📊 may
contain a diagram" hint in `QueryPanel.tsx`'s Sources list. No image is sent anywhere
in this phase, no Worker code touched. The structural signal was live-verified against
real generated PDFs (image-only, keyword-only, neither) in an actual browser, not just
unit-tested in isolation — confirms `getOperatorList()` really does return the expected
operators for a real embedded image, not just that the pure boolean-combination logic
is correct. See AGENTS.md Session 20 for the full story, including the DB_VERSION
clarification (no bump needed — IndexedDB has no field-level schema to migrate).
**Milestone 10 Phase B (on-demand page rendering, opt-in toggle, shared-Gemini-only
image sending) shipped and deployed in Session 21** — see TODO.md's Milestone 10
entry below and AGENTS.md Session 21. Phase C (BYOK extension) stays parked pending
a real per-provider vision-capability-detection mechanism.

**Milestone 9 Phase A (Handwritten/Scanned Notes, images only) shipped and deployed
in Session 22** — a structurally separate Notes tab, per-file OCR consent (no
"remember my choice" shortcut), Gemini-reuse transcription (no new provider/trust
surface), combined retrieval pool with a 📝/📄 provenance badge. Live-verified end
to end, including against a real, genuinely messy handwritten page — see AGENTS.md
Session 22 for the full story and the honestly-reported transcription imperfections.
Phase B (PDF support) stays parked pending explicit go-ahead. See TODO.md's
Milestone 9 entry below.

**Milestone 12 is now fully complete, in an honestly-scoped final state —
Session 25.** Brave Search (Session 23's first half) was reverted in full,
superseded by Gemini's own native "Grounding with Google Search" tool. Real live
verification was attempted four times across two sessions and never succeeded —
consistently `429 RESOURCE_EXHAUSTED` across three separate free keys/accounts,
while non-grounded calls on the same keys worked instantly — pointing to
free-tier Google Search grounding requiring a billing-linked Google Cloud
project to unlock any real quota. Rather than ship on an unverifiable
assumption, the feature was rescoped to **BYOK requests with provider "gemini"
only** (shared-tier eligibility removed entirely), shipped explicitly marked
"(Experimental)" in the UI and in this history, same honesty standard as
Milestone 10 Phase C. Committed, pushed, and deployed (both Worker and
frontend), live-verified post-deploy. See TODO.md's Milestone 12 entry below
for the full story, and AGENTS.md Session 25.

**Milestone 14 (landing page + full UI/UX pass) is fully complete — Session 24.**
The general UI/UX pass was already done in Session 14; the landing page (the one item
Session 14 deliberately deferred) shipped in Session 24. See AGENTS.md Session 24.

**Milestone 9 Phase B (PDF/multi-page support for the Notes tab) shipped and
deployed — Session 26. Milestone 9 is now fully complete (Phases A and B both
live).** Built on Session 24's approved plan (Option C: send the whole PDF as
one `inlineData` part, zero chunking/embedding pipeline changes) after
re-reading the actual shipped Phase A code to confirm nothing had drifted.
`worker/src/validate.ts`'s `OCR_ALLOWED_MIME_TYPES` gained `application/pdf`;
`MAX_OCR_BASE64_LENGTH` (21MB base64) confirmed unchanged against a real
measurement, not a guess — a real 23-page scanned notebook (`daa-unit2.pdf`)
came in at 9,117,320 base64 chars, ~57% under the cap, and the cap's original
derivation (Gemini's generic inline-request-size guidance) was never
image-specific to begin with. `OCR_PROMPT`'s wording generalized from "this
image" to "this file" — sent to Gemini itself, so this was a real accuracy fix,
not cosmetic. Two copy updates (`NotesDropZone.tsx`'s drop-zone label,
`App.tsx`'s Notes-tab subtitle) now name PDFs alongside photos. Live-verified
against the real `daa-unit2.pdf`: a direct `/ocr` call transcribed it correctly
in ~20.4s (well under the existing 120s `OCR_TIMEOUT_MS`, left unchanged), and
a full real-browser round trip (drop → consent → OCR → chunk → embed → ask a
question) produced a real grounded Gemini answer with correct `(Doc 1, page 1)`
citations and zero console errors. One finding recorded for future sessions,
not a bug: OCR'd documents don't chunk deterministically across re-uploads of
the same file (chunk counts varied 28-43 across identical re-runs), since
Gemini's transcribed text isn't byte-identical run to run — see
ARCHITECTURE.md's Key Architectural Decisions. 235/235 worker tests, 129/129
frontend tests, `tsc`/`oxlint` clean both sides. See AGENTS.md Session 26.

**Milestone 15 (security review) is now fully complete — Session 27.** Full audit
against this project's own accumulated trust-model claims, not a generic checklist —
see `SECURITY_REVIEW.md` for the complete claim → method → result → verdict report
across all 6 areas. Two real gaps found and fixed: an unsanitized
`dangerouslySetInnerHTML` on Gemini grounding's `searchEntryPointHtml` (now sanitized
via `dompurify` + a server-side length cap), and a high-severity `pdfjs-dist` CVE (now
upgraded to `6.2.108`, live-verified end to end with a real PDF). Everything else
checked — provider/shared/Discord key handling, 7 docs-vs-code trust-boundary claims,
rate-limiting/abuse surface (including a live burst test), CORS, and client-supplied
data reaching a provider without server-side revalidation — passed both static and
live adversarial checks. See AGENTS.md Session 27.

**Milestone 16, Session A of 4 (core document flow, retrieval, answer generation)
complete — Session 28.** Full live retest against production, all pass. Found and
fixed a real regression along the way: BYOK-Gemini's model auto-select picked a
since-deprecated model instead of the shared tier's already-trusted default —
fixed, deployed, live-re-verified. See TODO.md's Milestone 16 entry below and
AGENTS.md Session 28 for full detail, including the honest note on why a live
multi-turn conversation can't be literally preserved across sessions.

**Milestone 16, Session B of 4 (Notes tab, diagram Q&A) complete — Session 29.**
Full live retest against production using user-resupplied fixtures
(`daa-unit2.pdf`, a real handwritten-notes photo), all pass — image OCR, 23-page
PDF OCR, per-file consent (no remember-choice shortcut), combined
Notes+Documents retrieval badges, diagram-toggle default-off, and a live
image-attachment proof (Gemini correctly named the color of a swatch that exists
only in an embedded image's pixels, never in extractable PDF text). No source
changes. See AGENTS.md Session 29.

**Milestone 16, Session C of 4 (web search grounding, PDF export, error states,
landing page) complete — Session 30.** Full live retest, all 10 checks pass.
Area 6 (grounding): success path stays structurally unverifiable on a
free-tier key (still no billing-enabled key available) — retest covered
everything else live: toggle absent on shared tier, appears only for real
BYOK-gemini (fetched a real model list with a real key), absent again for
BYOK-openai, "(Experimental)" caveat text renders correctly, and a raw
shared-tier request with `enableWebSearch` forced true correctly 400s
server-side. Area 7 (PDF export): regenerated the conversation-reproduction
fixtures fresh (Session A's originals no longer existed in `/tmp`), built a
real 4-turn multi-document conversation against production, exported, and
round-tripped the actual downloaded PDF bytes through pdf.js — all 4 turns
present in order with correct grounding banners, `Doc N` legend, and a
current-turn Sources section. Area 8 (error states): live-verified all 4
`errorTaxonomy.ts` types against local `wrangler dev` — rate-limit (real
50-request burst tripped the shared bucket exactly at request 51, correct
warning banner + reset message), invalid BYOK key (sanitized 502, warning),
network failure (killed the local Worker mid-session, red error banner), and
webgpu-unsupported (info banner, this sandbox has no GPU). Area 9 (landing
page): fresh profile shows it once, reload skips straight to the app. No
source changes — pure retest. See AGENTS.md Session 30.

**Milestone 16, Session D of 4 (light/dark + responsive, delivery) complete —
Session 31. Milestone 16 is now fully complete (Sessions A-D all done), and
this closes the full Milestone 7-16 roadmap.** Area 10: Playwright against
production, 3 widths (375/768/1280) × 2 color schemes × 4 views (landing,
Documents tab, Notes tab, BYOK-expanded form) — 24/24 combinations zero
horizontal overflow, plus manual visual review of 8 representative
screenshots confirmed clean contrast and correct responsive reflow on the
two surfaces never before checked (landing page, Notes tab). No source
changes, no regressions. Delivery: root `README.md` written (what it is, the
two live URLs, stack, an honest proven-vs-experimental feature summary,
links to ARCHITECTURE.md/SECURITY_REVIEW.md) — one real correction made
during review: the opening paragraph originally implied the whole app is
local-only, corrected to scope that claim to the Documents tab specifically
and name the Notes-tab OCR upload as the disclosed exception, matching the
Features section below it. Doc-currency pass on `ARCHITECTURE.md` found and
fixed real drift: the Folder Structure and Key Files sections still
reflected an early-milestone file layout (missing `ByokPanel.tsx`,
`LandingPage.tsx`, `NotesDropZone.tsx`, the `ui/` primitives, most of
`src/lib/`, and the Worker's `providers/*.ts` split — some pointed at
`worker/src/gemini.ts`, which no longer exists), now updated to match the
real current tree; a leftover "frontend deploy not yet built" line
(contradicted by the same document's own deployment section) was removed.
`SECURITY_REVIEW.md` needed two placeholder fixes (pending-commit note
resolved to the real commit hash `9ace2ff`; closing status line updated to
reflect both fixes are live and re-confirmed current as of this retest) —
its actual audit findings needed no changes, all still accurate. Final
verification: 133/133 frontend tests, 236/236 worker tests (both unchanged),
`tsc` clean both sides, `oxlint` clean both sides (one pre-existing warning
noted honestly, `QueryPanel.tsx:419` exhaustive-deps — not introduced this
session, not fixed here, out of scope for a docs-only delivery session),
local build bundle hash (`index-DktHxhx3.js`) confirmed byte-identical to
the live production bundle via direct `curl`. See AGENTS.md Session 31.

**The app is feature-complete and fully deployed. This was the final
verification pass of the Milestone 16 retest plan and closes out the
Milestone 7-16 roadmap.** Two items are explicitly deferred as known future
work, not silently dropped: **Milestone 10 Phase C** (BYOK extension for
diagram-aware Q&A — parked pending a real per-provider vision-capability-
detection mechanism), and **BYOK success-path verification for
Anthropic/Grok/OpenRouter** (all three are code-complete and live with a
verified failure path; a real successful answer/model-fetch call remains
unverified for lack of a working test key — flip out of
`EXPERIMENTAL_PROVIDERS` once one is available; since Step A that means both
the Worker's and ByokPanel's copies, see AGENTS.md Standing Rules). Gemini's web search grounding success path (Milestone 12,
Experimental) remains similarly gated on a billing-linked API key, same
honest-scope standard, documented in README.md/ARCHITECTURE.md rather than
silently assumed fixed.

Full roadmap (Milestones 7-16) in 🟢 below.

---

## 🟡 Up Next
### Milestone 6 — Multi-document + bulk upload ✅ COMPLETE
- [x] Document list/picker UI — the multi-doc UX explicitly deferred back in
      Milestone 3 — Commit 2 (`DocumentList.tsx`, selection state in the store)
- [x] Bulk drag-and-drop: multiple PDFs at once, per-file rows, one failing file
      does not block the others (sequential embed queue; `processFile` resolves —
      never rejects — on ready or error) — Commit 4
- [x] Error-row action in the document list — Commit 4. Decision: **Remove (✕) only**.
      A failed file was never persisted (saveDocument runs only on full success), so an
      error row is a pure in-memory notice; removing it just clears that notice. Retry =
      re-drop the file (still on disk, runs the normal path) — simpler than retaining
      File objects for a retry pipeline. Deleting a *persisted* document is separate scope
      (see Backlog below).
- [x] Retrieval scope toggle: "this document" vs "all documents" for a query — Commit 4
      (`getAllChunks()` pools across docs; cosine scores compare across documents because
      every embedding is unit-normalized by the same model — see ARCHITECTURE.md)
- [x] Restore-on-reload — persisted docs come back as `ready` on load; `restoreDocuments`
      merges by id (StrictMode-safe, can't clobber a doc dropped the same instant) —
      Commit 4
- [x] Call `navigator.storage.persist()` on first save — best-effort, guarded,
      fire-and-forget (`requestPersistOnce` in `db.ts`) — Commit 4
- [x] Tests for multi-document ranking: document-scoped retrieval must not leak another
      doc's chunk, `getAllChunks` pooling, `assignDocLabels` mapping, `restoreDocuments`
      merge — Commit 5 (`db.test.ts`, `db.getall.test.ts`, `labels.test.ts`, `documentStore.test.ts`)

---

## 🟢 Backlog — Milestones 7-16, in order

### 7. BYOK (bring your own key)
- [x] **7a — Gemini only, full trust model end-to-end** — Session 8. Key never
      persisted (request-scoped variable server-side, local component state
      client-side); live model-list fetch (`POST /models`); real answer calls with a
      user-supplied key; `x-goog-api-key` header auth (not a URL query param) for both
      shared and BYOK paths; independent rate-limit buckets so BYOK never touches the
      shared-tier quota. Deployed and verified live on `pocketrag.pages.dev`.
- [x] **7b — OpenAI added as a second provider** — Session 9. Chat Completions API
      (`POST /v1/chat/completions`) chosen over the newer Responses API — stateless
      shape matches `providers/gemini.ts`'s pattern; `Authorization: Bearer` header
      auth; model list returned unfiltered (no capability field like Gemini's
      `supportedGenerationMethods` to filter chat-capable models — documented
      tradeoff, a wrong pick just 502s on the next question). Provider dispatch in
      `index.ts`, `SUPPORTED_PROVIDERS` allowlist extended, provider selector added
      to `ByokPanel.tsx`. Deployed and verified live on `pocketrag.pages.dev`.
- [~] 7b — Anthropic (Claude), Grok, OpenRouter: **all 5 providers code-complete and
      deployed, but Anthropic/Grok/OpenRouter's *success* path (a real answer/model-fetch
      call) remains unverified** — Sessions 10-11. Each has its own `worker/src/providers/
      *.ts` + mocked-response unit tests (10 each, same two-key-leak-test discipline as
      Gemini/OpenAI); `SUPPORTED_PROVIDERS` covers all 5. Grok's models list is at
      `/language-models` under a `models` key (not `/models`/`data` like every other
      provider); OpenRouter's chat call sends optional `HTTP-Referer`/`X-Title` headers.
      Session 10's `VERIFIED_PROVIDERS` disabled-gate (Anthropic hidden from the UI) was
      **superseded this session** by `EXPERIMENTAL_PROVIDERS` — all 5 are now selectable
      in `ByokPanel.tsx`, with the 3 unverified ones labeled "(Experimental)" plus a
      caveat, rather than blocked outright. Backing this: a new uniform
      log-and-sanitize path (`logProviderError` in `index.ts`) applied to **all 5**
      providers' failure handling, not just the experimental 3 — a provider-call failure
      logs a structured, key-free entry server-side (Workers Logs, no new infra) and
      returns a calm generic message to the client instead of raw provider error text.
      **Live-verified for the failure path only** (Session 11): a deliberately-invalid
      key against the live Worker for Anthropic/Grok/OpenRouter each produced a real 502
      + sanitized message, and `wrangler tail` (user-run) confirmed all three structured
      log entries landed clean, no key leak. The *success* path — an actual working
      answer through any of the 3 — is still unverified; that's what remains before they
      can be called fully proven like Gemini/OpenAI.
- [x] **7c — UI polish/error states — Session 14.** `Button`/`StatusBanner` primitives
      applied throughout `ByokPanel.tsx`: loading spinner, password show/hide toggle,
      Experimental caveat and fetch-error both through `StatusBanner`, real
      `errorTaxonomy.classify()` wiring instead of a raw message string.
- Never persist keys anywhere — no KV, no DB, no logs. In-memory for one request only.
- Model lists fetched live from each provider's own list-models endpoint, not hardcoded

### 8. Error UX overhaul ✅ COMPLETE — Session 14
- [x] Plain-language error taxonomy (`src/lib/errorTaxonomy.ts`) — rate limit (exact
      reset time in the user's local timezone, via a new `resetAt` field on the
      Worker's 429 response), provider-unavailable (covers "invalid key" too — see
      AGENTS.md Session 14 for why these aren't actually distinguishable client-side),
      network error, unreadable PDF, WebGPU unsupported (correctly `info` severity,
      not `error` — it's a working automatic fallback).

### 9. Handwritten/Scanned Notes ✅ COMPLETE — Session 26
- [x] **Phase A — Images only, shared-Gemini OCR — Session 22.** Separate Notes tab
      (`App.tsx` tab state), structurally distinct from Documents so its local-only
      guarantee holds by construction, not just by current behavior. Strict per-file
      consent (`NotesDropZone.tsx`, built from `Button`/`StatusBanner` only, no new
      modal primitive) — no "remember my choice" shortcut, since a whole file leaving
      the browser is a bigger exception than Milestone 10's per-query toggle. OCR
      reuses Gemini's vision capability (`worker/src/providers/gemini.ts`'s
      `transcribeImage`) rather than a dedicated OCR provider — no new trust surface,
      no new API key. `OcrRequestBody` (`validate.ts`) has no `keySource`/`apiKey`
      field at all, so the endpoint is structurally shared-tier-only. Dedicated `ocr`
      rate-limit bucket (20/day) and a failure-logging path
      (`logOcrFailure`/`notifyDiscordOfOcrFailure`) that has no `message` parameter to
      forward at all — /ocr sends real note content, not a snippet, so nothing here
      can log or Discord raw provider error text the way `/answer` safely does today.
      Transcribed text flows into the same chunker/embedder pipeline as typed PDFs
      unchanged; `DocumentRecord`/`DocEntry` gain a `source` field, retrieval pools
      both sources together with a 📝/📄 badge in Sources. Live-verified end to end,
      including against a genuinely messy real handwritten page — see AGENTS.md
      Session 22 for the full story and the honestly-reported transcription
      imperfections (this is Gemini's general vision OCR, not a specialized
      handwriting-recognition benchmark — good-but-imperfect is the expected outcome).
- [x] **Phase B — PDF/multi-page support — Session 26.** `OCR_ALLOWED_MIME_TYPES`
      gained `application/pdf`; zero pipeline changes (Option C — same one-`inlineData`-
      part request shape Phase A already used for images). `MAX_OCR_BASE64_LENGTH`
      confirmed unchanged against a real measured 23-page scan (`daa-unit2.pdf`,
      9,117,320 base64 chars, ~57% under the 21MB cap) rather than re-derived — its
      original derivation was never image-specific. `OCR_PROMPT` generalized "image" →
      "file". Live-verified: real `/ocr` call transcribed the real scan correctly in
      ~20.4s; full real-browser round trip (drop → consent → OCR → chunk → embed →
      question) produced a real grounded answer with correct citations. See AGENTS.md
      Session 26.
- Documents tab stays 100% local, unchanged — see ARCHITECTURE.md's two-tab privacy
  model note

### 10. Diagram-aware Q&A
- [x] **Phase A — Local-only diagram-likely detection — Session 20.** Structural
      signal (`pdf.ts`'s `pageHasImage()`, real `pdfjsLib.getOperatorList()` check
      against `OPS.paintImageXObject`/`paintImageXObjectRepeat`/`paintInlineImageXObject`)
      OR lexical signal (`diagramHeuristic.ts`'s `isDiagramLikely()`, word-boundary
      figure/fig./diagram/chart/graph/table/illustration match) → "📊 may contain a
      diagram" hint in `QueryPanel.tsx`'s Sources list. No image ever sent, no Worker
      change. Live-verified against real generated PDFs, not just the pure function.
      Frontend only, deployed. See AGENTS.md Session 20.
- [x] **Phase B — On-demand page rendering + opt-in toggle + shared-Gemini-only
      multimodal answer path — Session 21.** `sessionFiles.ts` (in-memory File map,
      never persisted) + `pageRender.ts` (on-demand JPEG render, 1024px/q0.8) +
      `diagramImageSetting.ts` (toggle, default OFF, localStorage). Worker:
      `validate.ts`'s `ImageAttachment`/`isValidImage()` (shared-tier only, BYOK
      rejected outright), `prompt.ts`'s `hasImage`-branched instructions,
      `providers/gemini.ts`'s additive `inlineData` part. Live-verified: real Gemini
      request with an attached image before the `hasImage` prompt flag existed showed
      the model ignoring it; fixed and confirmed. See AGENTS.md Session 21.
- [ ] **Phase C (deferred)** — BYOK extension (Anthropic first, then OpenAI once its
      request shape is live-verified). Grok/OpenRouter excluded indefinitely — no
      per-model vision-capability signal exists for either today.
- Fits the existing trust model: only relevant content leaves the browser

### 11. Better retrieval ✅ COMPLETE — Session 18
- [x] **Phase A — Hybrid keyword+embedding search — Session 15.** `src/lib/bm25.ts` +
      `hybridRankChunks` in `retrieval.ts`, Reciprocal Rank Fusion (k=60). Live-verified.
- [x] **Phase B — Reranking — Session 16.** Client-side cross-encoder
      (`Xenova/ms-marco-MiniLM-L-2-v2`), `src/lib/reranker.ts` + a second model in
      `embedding.worker.ts`. Live-verified. Known follow-up: Sources list score
      display uses two inconsistent scales (RRF vs. raw logit) — future UI polish.
- [x] **Phase C1 — Frozen Doc N labels across a conversation — Session 17.**
      `assignDocLabels()` takes an `existing` param; client echoes back `docLabels`.
- [x] **Phase C2 — Client-side retrieval-query blending, prompt history, conversation
      UI — Session 18.** `src/lib/conversation.ts`'s `buildRetrievalQuery()`
      (`RETRIEVAL_HISTORY_TURNS = 1`), a new `history` field on the Worker
      (`MAX_HISTORY_TURNS = 3`), `buildPrompt()`'s "Conversation so far" section, and
      `QueryPanel.tsx`'s Conversation UI + "Clear conversation" control. Live-verified
      and deployed.

### 12. Hybrid web search toggle ✅ COMPLETE (final honest scope) — Session 25
- Single toggle ("Allow Gemini to search the web"), not three named modes — the
  model decides per-query whether search is useful, so "web-only" and "hybrid"
  collapsed into the same mechanism once passages and grounding could coexist in
  one call.
- **Brave Search API — built, reviewed, shipped Worker-only, then fully reverted in
  the same session.** The user doesn't have card access for Brave's paid API.
  Cleanly reverted (commit `01cd5e7`) — `providers/brave.ts`, the `/websearch`
  endpoint, the `WebResult`/Web N grounding mechanism, the `websearch` rate-limit
  bucket and Discord endpoint, and `BRAVE_API_KEY` are all gone, not left as dead
  code. See AGENTS.md Session 23.
- **Superseded by Gemini's own native "Grounding with Google Search" tool** — no new
  provider, no new key, reuses the existing `GEMINI_API_KEY`. `tools:
  [{"google_search": {}}]` (snake_case in the raw REST body, confirmed against
  `ai.google.dev/gemini-api/docs/generate-content/google-search`) added alongside
  the existing prompt; response gains `candidates[0].groundingMetadata` with
  `groundingChunks[].web.{uri,title}` (real structured sources — replaces the
  reverted Brave design's fabricated Web-N label scheme entirely) and
  `searchEntryPoint.renderedContent` (Google's Grounding ToS-mandated widget,
  rendered alongside any grounded result shown to an end user).
- **Item 1 (live verification) attempted four times across two sessions, never
  resolved to a clean success — `429 RESOURCE_EXHAUSTED` every time a grounded
  call was actually attempted**, across three separate free keys/accounts (a temp
  key, the production key, and a third the user checked outside this session's
  scope), while non-grounded calls on the same keys succeeded instantly. A
  diagnostic call against a different, deprecated model (`gemini-2.5-flash-lite`)
  returned a clean, different `404` — confirming the key itself is valid and
  reachable, ruling out a fully-locked account, but not resolving the grounding
  quota question either way. Waited past the documented Pacific-midnight RPD
  reset window — still `429` afterward. Raw error bodies inspected directly:
  neither attempt carried a `retryDelay` or a `QuotaFailure` detail with a quota
  metric name, so the API's own error text never actually told us RPM vs. RPD.
  **Conclusion: free-tier Google Search grounding appears to require a
  billing-linked Google Cloud project to unlock any real quota** — consistent
  with multiple reports on Google's own developer forums. See AGENTS.md Session
  25 for the full blow-by-blow.
- **Final scope, decided in light of that evidence: BYOK requests with provider
  `"gemini"` only — shared-tier eligibility removed entirely, not narrowed.**
  `worker/src/validate.ts`'s shared branch no longer carries `enableWebSearch` at
  all; a shared-tier request with it set to `true` is rejected outright with a
  400, same "don't guess, reject" pattern as every other type-enforced
  restriction in this file. `worker/src/rateLimit.ts`'s `GROUNDING_DAILY_LIMIT`
  bucket removed entirely — no longer applicable once the shared tier can never
  trigger it (removing it actually restored `rateLimit.ts` to being
  byte-identical to its pre-Milestone-12 state). `src/components/QueryPanel.tsx`'s
  `isGeminiEffective` narrowed to BYOK-gemini only; the toggle carries an inline
  "(Experimental)" label and an unverified-account caveat, matching
  `ByokPanel.tsx`'s `EXPERIMENTAL_PROVIDERS` visual treatment exactly — same
  honesty standard as Milestone 10 Phase C and the three Experimental BYOK
  providers, never live-verified against a real billing-enabled grounding call.
  235/235 worker tests, 129/129 frontend tests, `tsc`/`oxlint` clean both sides,
  production build clean. Full literal content of every changed file shown for
  review before shipping.
- **Committed (`3543d01`), pushed, and deployed — both Worker and frontend.**
  Worker live-verified post-deploy: non-grounded `/answer` unaffected
  (backward compatible), shared-tier `enableWebSearch: true` correctly rejected
  with `400` in production. Frontend deployed and bundle-hash verified against
  the live production site, including confirming the live bundle literally
  contains the new "(Experimental)" toggle copy. Revisit shared-tier eligibility
  if a billing-enabled key becomes available to complete real live verification.

### 13. Export answer/chat as PDF ✅ COMPLETE — Session 19
- [x] `src/lib/pdfExport.ts` (jsPDF, manual page-break via `ensureSpace()`) + "Export
      as PDF" button in `QueryPanel.tsx`. Full conversation exported in order; Sources
      section scoped to the current turn only. Live-verified, deployed.

### 14. Landing page + full UI/UX pass ✅ COMPLETE — Session 24
- [x] **Full UI/UX pass — Session 14.** Design system (Minimalist Swiss, light+dark,
      Inter, Phosphor icons), responsive breakpoints, dark mode, shared primitives
      applied across `App.tsx` + all 4 components. See AGENTS.md Session 14.
- [x] **Landing page — Session 24.** `src/components/LandingPage.tsx` (new, composed
      entirely from existing `Button`/Phosphor-icon/Tailwind-token primitives, no new
      dependency), shown once per browser via `src/lib/landingVisitSetting.ts`'s
      localStorage flag (mirrors `diagramImageSetting.ts`/`webSearchSetting.ts`'s
      exact pattern). `App.tsx`'s `view: 'landing' | 'app'` state computed
      synchronously from the flag at mount — a returning visitor skips landing
      deterministically. Copy (headline, how-it-works, differentiators, CTA)
      proposed and approved before implementation — the BYOK line was revised before
      approval to distinguish Gemini/OpenAI (fully supported) from
      Anthropic/Grok/OpenRouter (experimental), matching `ByokPanel.tsx`'s own
      `EXPERIMENTAL_PROVIDERS` distinction rather than presenting all five as
      equally proven. Live-verified via Playwright (installed, used, uninstalled —
      not a standing dependency; this codebase has no component-render test
      infrastructure). Frontend-only, no Worker change. Deployed and bundle-hash
      verified against the live production site. See AGENTS.md Session 24.

### 15. Security review ✅ COMPLETE — Session 27
- [x] Full audit against this project's own accumulated trust-model claims (not a
      generic checklist) across 6 areas: secret-leak sweep (all 5 BYOK providers +
      shared key + Discord + Milestone 12's grounding path), docs-vs-code trust
      boundary reconciliation (7 claims checked), rate-limiting/abuse surface,
      dependency/supply-chain, CORS/origin validation, client-supplied data reaching
      a provider without server-side revalidation. Static read-through + live
      adversarial requests against local `wrangler dev` for every section. Findings
      logged in `SECURITY_REVIEW.md` (claim → method → result → verdict).
- [x] **Finding 1 (fixed): unsanitized `dangerouslySetInnerHTML` on Gemini grounding's
      `searchEntryPointHtml`** — Google's own docs never confirmed this widget HTML
      is safe to render raw (checked directly). Fixed with `dompurify`
      (`src/lib/sanitizeHtml.ts`) at both `QueryPanel.tsx` render sites, plus a
      defensive `MAX_SEARCH_ENTRY_POINT_HTML_LENGTH` (50,000 char) truncation
      server-side in `providers/gemini.ts`. Tested (script/event-handler/`javascript:`
      payloads stripped, benign widget shape preserved byte-for-byte); real-widget
      fidelity remains unverified for the same reason Milestone 12's grounding
      feature itself has never been live-verified (free-tier `429
      RESOURCE_EXHAUSTED`).
- [x] **Finding 2 (fixed): `pdfjs-dist@6.1.200` high-severity CVE** (arbitrary JS
      execution on a malicious PDF), directly reachable — every user-uploaded PDF is
      parsed by it in-browser. Upgraded to `6.2.108`. Live-verified end to end with a
      synthetic test PDF: upload → extraction → chunking → embedding → a real query
      → a real grounded Gemini answer, plus diagram-detection on a diagram-heavy
      page. Zero console errors.
- [x] Live rate-limit burst test (§3): tripped the `ocr` bucket for real against
      `wrangler dev` — confirmed the `429` path short-circuits before any Gemini
      call (2-3ms vs 470-494ms for a real provider call).
- [x] Everything else (provider/shared/Discord key handling, 7 docs-vs-code claims,
      CORS, client-data revalidation) passed both static and live adversarial
      checks — no further gaps found. Full report in `SECURITY_REVIEW.md`. See
      AGENTS.md Session 27.

### 16. Final E2E retest, GitHub remote + push, delivery ✅ COMPLETE — Session 31
GitHub remote + push already satisfied (has been in sync since early sessions —
confirmed, not new work). Real remaining scope is the staged E2E retest + delivery
plan at `~/.claude/plans/snoopy-stirring-tide.md` (Sessions A-D).
- [x] **Session A — Areas 1-3 (core document flow, retrieval, answer generation) —
      Session 28.** All pass, matching the original shipping sessions' live-verified
      outcomes. One real regression found and fixed along the way: BYOK-Gemini's
      model auto-select picked a since-deprecated model (`gemini-2.5-flash`, 404 for
      new users) instead of the shared tier's already-trusted pinned default —
      fixed in `ByokPanel.tsx` (prefer `gemini-3.5-flash-lite` when present in the
      fetched list), deployed, and live-re-verified against production with a real
      key. See AGENTS.md Session 28 for full per-area results and the honest scope
      note on why the multi-turn conversation itself can't be literally preserved
      across sessions (pure React state, never persisted) — only the document
      library + a reproducible script are, at `/tmp/pocketrag-m16-fixtures/`.
- [x] **Session B — Areas 4-5 (Notes tab, diagram Q&A) — Session 29.** All pass.
      Image OCR, 23-page PDF OCR, per-file consent (no remember-choice shortcut),
      combined Notes+Documents retrieval (📝/📄 badges both present), diagram
      toggle default-OFF confirmed on a fresh profile, and a live image-attachment
      proof (Gemini correctly named a color that exists only in an embedded
      image's pixels). Two new hand-rolled fixtures (`combo-doc.pdf`,
      `diagram-doc.pdf`, jsPDF + stdlib `zlib`, no new dependency) plus the user's
      re-supplied `daa-unit2.pdf`/handwritten-notes photo. See AGENTS.md Session 29.
- [x] **Session C — Areas 6-9 (web search grounding, PDF export, error states, landing
      page) — Session 30.** All 10 checks pass. Grounding success path still
      structurally unverifiable (no billing-enabled key); everything else
      live-verified, including a real 4-turn PDF export round-tripped through
      pdf.js and all 4 `errorTaxonomy.ts` types tripped for real against local
      `wrangler dev`. See AGENTS.md Session 30.
- [x] **Session D — Area 10 (light/dark + responsive) + delivery — Session 31.**
      24/24 width×theme×view combinations clean, no overflow, correct contrast
      and reflow on Notes tab/landing page (never checked before). `README.md`
      written; `ARCHITECTURE.md`/`SECURITY_REVIEW.md` doc-currency pass found and
      fixed real drift (stale folder/file references, a contradicted "not yet
      deployed" line, two stale placeholder notes). Milestone 16 now complete.
      See AGENTS.md Session 31.

---

## 🟢 Backlog — carried over, unscheduled

**Roadmap after v1.0.0** (same list as the README's Roadmap):
- [ ] Streaming answers
- [ ] Toolchain bump (see Current Sprint)
- [ ] Hugging Face model revision pins (see Current Sprint)
- [ ] Durable Objects for the rate-limit counters and the breaker
- [ ] Safari verification
- [ ] Force a smaller onnxruntime-web WASM variant (13MB/14MB vs current 22.5MB) —
      investigated in Session 5, deliberately deferred: the smaller variants may lack
      the async interop our dual WebGPU/WASM pipeline needs, and onnxruntime-web's
      published `ort.webgpu.mjs` hardcodes the asyncify variant rather than exposing
      a safe runtime/build switch. Real fix, not a shortcut — needs cross-browser
      testing before touching it. The build-time size guard (see Completed) is the
      interim mitigation, not a substitute for this.
- [ ] Stronger groundedness check (Milestone 4 grill-me answer): current check only
      catches citation-level inconsistency (citing a page not in the input, or citing
      nothing without admitting the gap). Doesn't catch a real page being cited with
      misattributed content — would need a second verification LLM call or human
      review. Not built; flagged as a known limitation, not silently absent.
- [ ] Custom domain for Pages (optional) — dashboard-only step, entirely on the user
      if ever wanted. Not needed; `pages.dev` subdomain works fine for a demo.

---

## ✅ Completed
- [x] Scaffold Vite + React + TypeScript + Tailwind project — Session 1, 2026-07-24
- [x] Drag-and-drop file input, accepts PDF — Session 1, 2026-07-24
- [x] pdf.js extracts raw text from dropped PDF — Session 1, 2026-07-24
- [x] Token-aware overlapping chunking — Session 1, 2026-07-24
- [x] Render chunk count + first few chunks in UI (proof of pipeline) — Session 1, 2026-07-24
- [x] Embedding Web Worker: transformers.js, Xenova/all-MiniLM-L6-v2 (q8), WebGPU
      primary / WASM fallback with distinguished failure states — Session 2, 2026-07-24
- [x] Model download progress surfaced in UI (real percent, not simulated) — Session 2, 2026-07-24
- [x] Chunker swapped to real per-atom subword token counts from the model's own
      tokenizer (Milestone-1 `ponytail:` debt resolved) — Session 2, 2026-07-24
- [x] In-memory embeddings for current document + vector-dimension/similarity proof
      in UI — Session 2, 2026-07-24
- [x] git init, .gitignore, first commit (Milestone 1+2) — Session 3, 2026-07-25
- [x] Per-page text extraction (pdf.js) so every chunk has an unambiguous page number
      — Session 3, 2026-07-25
- [x] IndexedDB storage layer (`idb`): Document + Chunk stores, `documentId` index,
      tested with `fake-indexeddb` — Session 3, 2026-07-25
- [x] Chunks + embeddings persisted to IndexedDB after each document embed —
      Session 3, 2026-07-25
- [x] Query UI: embed query text through the same Worker/model, cosine-rank against
      stored chunk embeddings pulled from IndexedDB, show top-3 with page + real
      score — Session 3, 2026-07-25
- [x] Cloudflare Worker (`worker/`): POST /answer, input validation/capping, grounded-QA
      prompt, citation-based groundedness check, KV rate limiting (50/day/IP), CORS —
      Session 4, 2026-07-25
- [x] Real Gemini call verified end-to-end (`wrangler dev` + Vite dev + real browser):
      correct answer, correct page citation, no grounding warning — Session 4, 2026-07-25
- [x] QueryPanel shows composed answer as primary result, raw ranked chunks as
      collapsible "Sources," visible (non-silent) failure note if the Worker call
      fails — Session 4, 2026-07-25
- [x] Worker deployed (code is live) — Session 4, 2026-07-25
- [x] `workers.dev` subdomain registered by user; live at
      `pocketrag-answer.abhiram-dev.workers.dev`; `.env.production` set — Session 5, 2026-07-25
- [x] Latency investigation: direct-to-Gemini and through-Worker calls both
      consistently under 1.5s (cold start, warm repeats, minimal and full-size
      prompts all tested) — the earlier 277s/30-280s observation did not reproduce.
      See AGENTS.md Session 5 for full numbers and caveats — Session 5, 2026-07-25
- [x] Honest "this can take up to a few minutes" expectation-setter added to
      QueryPanel, scoped to just the Gemini-wait phase — Session 5, 2026-07-25
- [x] Client-side ~60s timeout + manual "Try again" retry on the answer-composition
      request. Retry reuses the in-memory ranked chunks (no re-embed). A second
      timeout on retry falls back to the standard hard-failure note. Pure timeout
      logic (`attemptAnswer()`) unit-tested with a mocked hanging fetch + fake
      timers — Session 5, 2026-07-25
- [x] Verified Cloudflare Pages' 25 MiB per-file limit against actual docs (not
      assumed), measured the real onnxruntime-web WASM asset at 22.47 MiB (10.1%
      headroom, not "safely under"), investigated forcing a smaller variant (deferred,
      see Backlog — real risk, not a shortcut), and added `scripts/check-bundle-size.mjs`
      as a build-time guard (fails loudly at 24 MiB, before Cloudflare's hard 25 MiB
      cap) — Session 5, 2026-07-25
- [x] Deployed frontend to Cloudflare Pages: `pocketrag.pages.dev` (production,
      branch `main`) — Session 5, 2026-07-25
- [x] Updated `PAGES_ORIGIN` in `worker/wrangler.jsonc` to the real Pages URL,
      redeployed the Worker — Session 5, 2026-07-25
- [x] Verified full end-to-end against the **live production deployment** (not local
      dev): real browser hitting `pocketrag.pages.dev`, real PDF upload, real
      question, real Gemini answer with correct citation, correct CORS header for the
      real origin, zero console errors — Session 5, 2026-07-25
- [x] Milestone 6 — multi-document library (list/picker + selection), bulk
      drag-and-drop with per-file rows and independent failure, retrieval scope toggle
      (this document / all documents) with cross-document ranking, Worker-owned per-request
      `Doc N` citation labels, restore-on-reload from IndexedDB, and
      `navigator.storage.persist()` on first save. Multi-document tests added
      (`db.test.ts`, `db.getall.test.ts`, `labels.test.ts`, `documentStore.test.ts`); verified live in a real
      browser (batch drop → reload → cross-document query) — Session 6, 2026-08-01
- [x] Delete a persisted document: `deleteDocument()` (`db.ts`, atomic readwrite over
      `documents` + `chunks` via the `documentId` index), inline two-step "Delete
      permanently?" confirm on ready `DocumentList` rows (not `window.confirm()`),
      selection cleared if the deleted doc was active (existing `removeDocument`
      behavior, now covered by a direct test). `canRunQuery()` extracted to
      `queryScope.ts` as a pure, unit-tested helper. Verified live in a real browser:
      drop 2 docs, delete one via the confirm step, reload — only the survivor comes
      back — Session 7, 2026-08-08
- [x] Milestone 7a — BYOK, Gemini-only: key entry, live model-list fetch, real answer
      calls with a user-supplied key, key never persisted anywhere (request-scoped
      server-side, local component state client-side), header-based provider auth,
      independent shared/BYOK rate-limit buckets. Verified end-to-end on the live
      production site (not local dev) — Session 8, 2026-08-09
- [x] Milestone 7b (first provider) — BYOK, OpenAI added alongside Gemini: Chat
      Completions API chosen over the newer Responses API (stateless shape matches
      the existing `providers/` pattern), `Authorization: Bearer` header auth,
      unfiltered model list (documented tradeoff — no capability field to filter
      chat-capable models), provider dispatch in `index.ts`, provider selector in
      `ByokPanel.tsx`. Verified end-to-end on the live production site, including a
      `wrangler tail` key-leak check completed via a workaround (see Ideas/Notes) —
      Session 9, 2026-08-10

---

## 🐛 Known Bugs
- [ ] "Clear conversation" (`QueryPanel.tsx`) resets conversation turns, the frozen
      `docLabels` map, and the current answer/results, but does NOT reset the separate
      `error` state (set when chunk retrieval itself fails, not an answer-generation
      failure) — a stale retrieval-error banner could remain visible after clearing.
      Minor, non-blocking; noted Session 18, not fixed.
- [ ] The past-turns list in the "Conversation" collapsible (`QueryPanel.tsx`) uses the
      array index as the React `key` rather than a stable id. Currently safe in
      practice (the list is append-only, only ever bulk-cleared via "Clear
      conversation," never reordered or partially removed), but is a latent
      anti-pattern if that usage ever changes. Noted Session 18, not fixed.
- [ ] `oxlint`'s `react-hooks(exhaustive-deps)` warns that `handleExportPdf`'s
      `useCallback` (`QueryPanel.tsx`) depends on `titleFor`, which is redefined every
      render rather than memoized. Pre-existing unmemoized helper, also used directly
      elsewhere in the same file. Warning only (exit 0), doesn't fail lint/build, no
      behavioral bug — the callback still works, just isn't referentially stable.
      Noted Session 19, not fixed.

---

## 💡 Ideas / Notes
- **`EXPERIMENTAL_PROVIDERS` (Session 11) supersedes Session 10's `VERIFIED_PROVIDERS`
  disabled-gate as the standard pattern for shipping a BYOK provider whose Worker code
  is done but has no real key to live-verify against.** The disabled/"coming soon" gate
  (used for Anthropic in Session 10) was deliberately replaced, not just renamed: a
  key-less provider is now shipped **selectable** — real users with real keys can try
  it — labeled "(Experimental)" with a visible caveat instead of blocked outright. This
  only works because of the uniform log-and-sanitize path added the same session
  (`logProviderError` in `index.ts`, applied to all 5 providers): any failure is caught,
  logged server-side with full diagnostic detail (key-free, structured, lands in Workers
  Logs automatically), and the client only ever sees fixed per-code copy (never
  provider text; Step A/B) — so an
  Experimental provider's failure mode is safe to expose to real traffic even before its
  success path is proven. `worker/src/providers/<name>.ts` + full mocked-response unit
  tests (including the two key-leak tests) still ship and deploy on the Worker side
  immediately regardless of which gate is used. Move a provider from
  `EXPERIMENTAL_PROVIDERS` to fully proven once its *success* path — not just the
  failure path — is live-verified (a real grounded answer, not just a real invalid-key
  502). Apply this pattern to any future provider built without a test key.
- **Evaluated PixelRAG (StarTrail-org, Apache-2.0) — declined on architecture fit, not
  quality.** Screenshot-based RAG: embeds rendered page *images* with a Qwen3-VL-Embedding-2B
  model instead of parsed text, preserving tables/charts/layout. Real and well-built, but
  requires a Python serving backend + CUDA/MPS-class compute for embedding — incompatible
  with PocketRAG's browser-only, in-Worker embedding architecture and the "documents never
  leave the browser" guarantee. The underlying problem it solves (visual structure lost in
  text parsing) is already addressed compatibly by Milestone 10's page-image extraction,
  which sends only the relevant page image per matched chunk through the existing trust model.
- **IndexedDB storage ceiling (Milestone 6 grill-me, researched against current MDN
  docs):** not a size problem at personal scale. ~5KB/chunk (384-float embedding +
  text), ~500KB for a dense 20-page document, ~100MB for 200 documents. Chrome/Edge:
  60% of disk per origin. Firefox best-effort: `min(10% disk, 10 GiB)` per site group.
  Safari (current Storage Standard): ~60% of disk, matching Chrome — the old
  "1GB then prompt" behavior is superseded. All three orders of magnitude larger than
  realistic personal use. **The real risk is Safari's proactive eviction**: origins
  with no user click/tap in 7 days get their script-created data deleted outright,
  regardless of disk space — a real way to silently lose a whole document library for
  a tool people might not open daily. Mitigation: call `navigator.storage.persist()`
  on first save (exempts the origin from eviction on all three browsers). Source:
  https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- `resolveBackend()` (src/workers/backend.ts) is the one piece of Milestone 2 logic
  that couldn't be verified against real hardware in this sandbox (no GPU) — the
  `webgpu` and `wasm-failed` states are covered by exhaustive unit tests with a
  mocked GPU/pipeline instead of a live browser run. Re-verify against real WebGPU
  hardware when available.
- Milestone 3 deliberately does not restore documents from IndexedDB on page load —
  re-dropping the file is required. Confirmed with the user (2026-07-24 session) to
  avoid guessing at multi-document UX before it's actually decided. Schema already
  supports it (`documentId` foreign key) so this is a UI-only addition later, not a
  migration.
- `gemini-2.5-flash-lite` (named in the original CLAUDE.md/ARCHITECTURE.md) returns a
  404 "no longer available to new users" for this project's API key. Pinned to
  `gemini-3.5-flash-lite` instead — deliberately, not via the floating
  `gemini-flash-lite-latest` alias. CLAUDE.md/ARCHITECTURE.md updated to match.
- **`wrangler tail` cannot connect from this session's Bash execution environment**
  (Session 9 finding, confirmed via five separate methods including a 60-second
  wait) — it hangs indefinitely on its initial connecting spinner. Not a general
  network block: plain HTTPS via `curl` to both `api.cloudflare.com` and the
  deployed Worker's own `*.workers.dev` URL work instantly, and `wrangler dev` /
  `deploy` / `pages deploy` all work normally. The restriction is specific to
  whatever connection `wrangler tail`'s log-streaming relay needs (likely
  WebSocket-based) — distinct from the Session 4/5 DNS-propagation issue below,
  which was transient and self-resolved. **Workaround:** run `wrangler tail`
  directly in a terminal the user controls, outside the session's Bash tool, while
  Claude fires the live request via `curl` at the user's signal; the user reads
  their own terminal's output and reports back. Don't re-attempt `wrangler tail`
  from within the session expecting a different result.
- **Playwright's bundled Chromium ships without a PDF viewer** (Session 19 finding) —
  navigating to a local PDF, whether via `<embed type="application/pdf">`, an
  `<iframe src="file://...">`, or direct top-frame `page.goto('file://...pdf')` (even
  with `acceptDownloads:false` on the context), never renders it: the `<embed>` shows
  "Couldn't load plugin," the `<iframe>` comes up blank, and direct navigation throws
  `"Download is starting"` outright. This is deliberate on Playwright's part, not a
  bug — keeps download-triggering tests deterministic. **Workaround for visually
  verifying any generated PDF in this project:** reuse `pdf.js` (already a dependency)
  inside a real page context by importing it through Vite dev server's
  `/@fs/<absolute-path>` route (serves any on-disk file under a real `http://` origin
  the page can `import()` from), render each page to a `<canvas>`, screenshot the
  canvas. No new dependency needed. Don't re-attempt `<embed>`/`<iframe>`/direct
  navigation expecting a different result — same discipline as the `wrangler tail`
  note below.
- CORRECTION to a Session 4/5 note: the earlier "this sandbox cannot reach
  `*.workers.dev`" finding was **DNS propagation delay for a brand-new subdomain**,
  not a persistent egress restriction — confirmed in Session 5 by re-testing after
  time had passed (both `pocketrag-answer.abhiram-dev.workers.dev` and
  `pocketrag.pages.dev` are directly reachable from this sandbox now). Future
  sessions: a freshly-registered subdomain may take a few minutes to resolve/route;
  don't conclude "sandbox network restriction" from one early failed attempt — retry
  after a delay before assuming it's unreachable.
- `wrangler pages deploy` tried to delegate to a newer unified "Workers with static
  assets" deployment model on first run, failed (no `wrangler.jsonc` for that model),
  and explicitly suggested `--force` to use the classic direct Pages path instead —
  used it, worked. Also: the Pages project didn't exist yet and needed
  `wrangler pages project create` first; and the first deploy landed as a Preview
  (branch `master`, not the configured production branch `main`) — fixed by
  redeploying with `--branch=main` explicitly. Both are one-time project-setup
  quirks, not expected on future deploys to the same project.
