# SECURITY_REVIEW.md — PocketRAG (Milestone 15)

Audit date: 2026-08-26. Checked against this project's own accumulated trust-model
decisions (AGENTS.md, ARCHITECTURE.md), not a generic checklist — see the approved
audit plan for the six claims this review is structured around. Each finding below is
logged as **claim → method → result → verdict**. No fixes are applied inline except
where explicitly noted (one severity exception, approved mid-review — see §1, Finding
1.1).

Scope note: this review covers the areas in the approved plan (secrets, docs-vs-code
trust boundaries, rate-limiting/abuse, dependencies, CORS, client-data revalidation).
It does not cover LLM prompt-injection resistance (a RAG-inherent, model-behavior
concern distinct from the trust-boundary/secret-handling scope this review targets) or
general code quality/QA issues found along the way that carry no security implication.

---

## 1. Secret-leak sweep

**Scope:** the 5 BYOK provider keys, the shared `GEMINI_API_KEY`, `DISCORD_WEBHOOK_URL`,
and — per an explicit addition to the approved plan — the Milestone 12 grounding path
(`webGrounding`/`webSources`/`searchEntryPointHtml`), traced end-to-end as the newest
code touching the request pipeline rather than assumed safe by proximity to
already-reviewed code.

### Finding 1.1 — `searchEntryPointHtml` rendered via unsanitized `dangerouslySetInnerHTML` (FIXED)

- **Claim:** the code comment at `QueryPanel.tsx`'s grounding-widget render site
  asserted `searchEntryPointHtml` is "trusted content from our own configured Gemini
  API response, not user-supplied," and rendered it via `dangerouslySetInnerHTML`
  with no sanitization step anywhere in the pipeline.
- **Method:** static trace of the full data path — `providers/gemini.ts`'s
  `extractGrounding()` reads `groundingMetadata.searchEntryPoint.renderedContent`
  straight out of Gemini's raw API response → returned unmodified through
  `callGemini()` → `index.ts`'s `handleAnswer` puts it directly into the JSON response
  → `QueryPanel.tsx` renders it raw at two sites (current-answer and past-turns
  history) via `dangerouslySetInnerHTML={{ __html: searchEntryPointHtml }}`. Confirmed
  no `dompurify`/`sanitize-html` existed in either `package.json` before this fix.
  Followed up with a time-boxed check of Google's own documentation
  (`ai.google.dev/gemini-api/docs/grounding`, `ai.google.dev/gemini-api/terms`,
  `ai.google.dev/gemini-api/docs/generate-content/google-search`) specifically for
  any statement that this widget's HTML is safe to render unsanitized, or any
  sanitization guidance.
- **Result:** Google's documentation and ToS require the widget be **displayed**
  (and forbid framing/caching/syndicating it) but say **nothing** about its safety
  for direct DOM injection — the security question is genuinely unaddressed by
  Google's own docs, not resolved either way. The existing code comment's "trusted...
  not user-supplied" framing was an unverified assumption. Given this app's specific
  threat model — an XSS in this origin has direct access to the IndexedDB store
  holding the user's full document text, i.e. the one thing this project exists to
  keep local — rendering any externally-sourced HTML unsanitized here is a real gap,
  independent of how trustworthy Google's widget is presumed to be.
- **Correction (2026-10-19, from the primary text):** "forbid framing/caching/syndicating"
  was accurate but incomplete. Re-read directly at `ai.google.dev/gemini-api/terms`
  ("Effective March 23, 2026"), section *Grounding with Google Search → Use Restrictions*:
  - **Chat-history exception:** "You may copy and store, for up to two (2) years, the
    text of the Grounded Result(s) … (2) in chat history of an end user of your
    application only for the purpose of allowing that end user to view their chat
    history." It names only *the text of the Grounded Result*.
  - **Search Suggestions and Links are not in that exception.** The general rule is "will
    not … copy, store … Grounded Results or Search Suggestions, except that…", and the
    only exception naming Search Suggestions is "solely … for the minimum time necessary
    to comply with applicable law". "Links" (URLs plus their titles/labels) are a
    separately defined term and aren't named in the chat-history exception either.
  - **Display:** "will only display the Grounded Results with the associated Search
    Suggestion(s) to the end user who submitted the prompt."
  - **No modification:** "Unless permitted by Google in writing, you: (1) will not
    modify, or intersperse any other content with, the Grounded Results or Search
    Suggestions" — DOMPurify dropping the widget's leading `<style>` is a modification
    (open item in TODO.md).
  - **End-user copies:** "You may allow end user(s) to copy and store individual Grounded
    Results that were displayed to them … as long as you do not allow Grounded Results
    to be … used to create a database."
  - **Resubmission:** storing "temporarily for the purpose of resubmitting the text of
    the Grounded Result in a subsequent prompt that you submit to Google via a function
    call to obtain a refined or improved Grounded Result" — a function-call refinement,
    not general conversation context.

  **What this project does (Phase 1, `historyDb.ts` / `chatStore.ts`), stricter than the
  exception:** a grounded answer's text is never persisted (`answer: null`,
  `webGrounded: true`; kept in memory for the session only); `searchEntryPointHtml` and
  `webSources` are never persisted; grounded answers are never sent upstream as
  `history`. **Unverified from the text:** whether showing a stored grounded answer
  without its Search Suggestions in a history view satisfies the display rule (moot here,
  since the text isn't stored); whether keeping the widget in in-memory component state
  for the session counts as "cache" (not defined); the "Client Application Guidelines"
  the terms reference (not read). `ai.google.dev/gemini-api/docs/grounding/search-suggestions`
  now redirects to `/docs/google-search`, which only says "Full usage requirements are
  detailed in the Terms of Service". Note: `QueryPanel.tsx`, not yet moved onto
  `chatStore`, still sends grounded answers as in-session `history` — Phase 2 item.
- **Verdict: GAP FOUND — FIXED INLINE as a severity exception** (approved mid-review
  rather than deferred to the batch-fix pass, since production was live with this gap
  and the fix was well-understood and low-risk).
  - **Fix:** added `dompurify` (new dependency, pre-approved for this exception) and
    a `sanitizeGroundingHtml()` helper (`src/lib/sanitizeHtml.ts`) wrapping
    `DOMPurify.sanitize()` with its default config — verified directly against
    DOMPurify's source that the default allowlist includes `<style>` tags/attributes
    (needed for the widget's light/dark CSS) while stripping `<script>`,
    event-handler attributes, and `javascript:` URIs. Applied at both render sites in
    `QueryPanel.tsx` (current-answer and past-turns history).
  - **Defense-in-depth:** added `MAX_SEARCH_ENTRY_POINT_HTML_LENGTH` (50,000 chars,
    a defensive circuit-breaker rather than an empirically measured bound — no
    sample response was available to measure against, unlike `MAX_IMAGE_BASE64_LENGTH`)
    in `providers/gemini.ts`'s `extractGrounding()`, truncating before the value
    ever reaches the client. This lives Worker-side in `gemini.ts`, not in
    `validate.ts` — `validate.ts` only shapes client-to-Worker input, and this field
    flows the other direction (Worker-to-client, sourced from Gemini's response).
  - **Tests:** `src/lib/sanitizeHtml.test.ts` (4 new tests, jsdom environment) proves
    a `<script>` tag, an `onerror` handler, and a `javascript:` URI are all stripped,
    and that benign structural/style content (the shape the real widget uses) passes
    through unchanged. `worker/src/providers/gemini.test.ts` gained one test proving
    an oversized `renderedContent` is truncated to exactly 50,000 chars.
  - **Fidelity verification:** attempted a real live BYOK-gemini grounded call against
    local `wrangler dev` with a real Gemini key to visually confirm the actual widget
    still renders correctly post-sanitization — blocked by the same pre-existing
    `429 RESOURCE_EXHAUSTED` free-tier quota limitation this project already
    documented and accepted in Milestone 12 (AGENTS.md Session 25); not a regression
    from this fix, and not something this fix could resolve. As a substitute, ran
    `DOMPurify.sanitize()` (via `jsdom`) against a realistic Search-Suggestions-widget
    HTML shape (a `<style>` block with a `prefers-color-scheme` media query, a
    `<div class="carousel">`, an `<a>` chip) and confirmed byte-for-byte identical
    output — the sanitizer does not mangle legitimate widget content of the expected
    shape. **This is not the same as confirming fidelity against Gemini's actual
    live-generated widget markup**, which remains unverified for the same reason
    Milestone 12's own grounding feature has never been live-verified — logged
    honestly here rather than overclaimed, matching this project's standing
    documentation practice for this exact feature.
  - **Verification run:** frontend 133/133 tests (was 129, +4), Worker 236/236 tests
    (was 235, +1), `tsc`/`oxlint` clean both sides, production build clean (bundle-size
    guard passes — `dompurify` added ~non-trivial but unremarkable weight, well within
    guard limits).
  - **Commit:** `9ace2ff` — "Sanitize Gemini grounding HTML and upgrade pdfjs-dist
    (Milestone 15 security review)".

### Remaining §1 checks (all provider keys, shared key, Discord)

- **Claim:** every provider key lives only in a request-scoped variable, is passed
  only via an auth header (never a URL), and is never logged or echoed to the client
  or Discord; `logProviderError`/`sendDiscordAlert` only ever carry the sanitized
  `{provider, model, status, message}` shape, never a raw request body or `apiKey`
  field.
- **Method:** read all 5 provider files in full
  (`providers/{gemini,openai,anthropic,grok,openrouter}.ts`) — confirmed each puts
  its key only in `x-goog-api-key` / `Authorization: Bearer` / `x-api-key` headers,
  never a URL, and the key parameter never gets assigned to anything outside the
  function's local scope. Read `index.ts`'s `logProviderError`, `notifyDiscordOfFailure`,
  `logOcrFailure`, `notifyDiscordOfOcrFailure`, and `discord.ts`'s `buildDiscordPayload`
  in full — confirmed `apiKey`/raw request `body` are never parameters to any of
  these functions (the OCR-specific loggers go further: no `message`/`err` parameter
  at all, by design, since OCR requests carry real note content). Cross-referenced
  against `index.test.ts`'s existing `realSecretKey`-based regression tests (lines
  402, 437, 684, 714 and others), which already encode this exact guarantee as
  automated tests — not just a one-time manual check.
  Live adversarial test: sent a distinctive fake key
  (`sk-DISTINCTIVE-FAKE-KEY-abhitest-1234567890`) against local `wrangler dev` for
  all 5 providers on both `/answer` and `/models` (10 requests total) and confirmed
  the fake key string never appeared in any response body.
- **Result:** all 10 adversarial requests passed — 502s (or one 200 from OpenRouter,
  see informational note below) with no key leakage in any response body. Static read
  confirms the same structurally, not just per this one test run. Additional live
  corroboration: `DISCORD_WEBHOOK_URL` was configured in local `.dev.vars`, so the
  same adversarial batch fired real Discord notifications — the user independently
  watched the actual Discord channel receive all 9 expected alerts (one per failed
  call: 5 providers × `/answer`, plus 4 of 5 on `/models` since OpenRouter's returned
  `200`), each showing only the sanitized `{provider, model, status, message}` shape.
  One alert (OpenAI) contained a masked partial-key fragment (`sk-DISTI***7890`) in
  its `message` field — confirmed to be OpenAI's own masked echo of the invalid key in
  their error response body (matching the fake key's first/last characters), not a
  PocketRAG-side leak: `extractFailureDetails` and `logProviderError`/`sendDiscordAlert`
  pass the provider's raw error body through as-is, and OpenAI itself truncates the key
  to a non-reversible fragment before including it — no code change indicated.
- **Verdict: PASS.**

**Informational, not a PocketRAG finding:** the OpenRouter `/models` fake-key request
returned `200` with a full real model catalog (31KB of model data), not a `401` like
the other 4 providers. This is OpenRouter's own API design — their `/v1/models`
endpoint is publicly listable without a valid key — not a gap in this project's code.
`checkRateLimit`'s `byok` bucket still gates the request either way, so this isn't an
unrestricted endpoint from PocketRAG's side; it just means an invalid BYOK key won't
be caught until the first real `/answer` call for OpenRouter specifically.

---

## 2. Docs-vs-code trust boundary reconciliation

| Claim (from ARCHITECTURE.md/AGENTS.md) | Method | Result | Verdict |
|---|---|---|---|
| Documents tab has zero network calls anywhere in its pipeline | Read `src/lib/pdf.ts`, `chunker.ts`, `embedding.worker.ts` in full | No `fetch`/network call in any of the three — confirmed structurally, not just by absence of a grep hit (traced each file's full control flow) | PASS |
| `image` restricted to shared-tier, enforced at the type level, not just a runtime `if` | Read `validate.ts`'s `ValidationResult` union in full | Confirmed: the `'shared'` branch has an `image` field, the `'own'` branch has no such field at all — a BYOK code path cannot read `validation.image` even by typo, since it doesn't exist on that branch's type. Runtime check (`validatedImage && resolvedKeySource !== 'shared'` → reject) also present, not just the type. Live-adversarially confirmed: a raw JSON request with `keySource: 'own'` + `image` attached → `400`, never reached a provider call | PASS |
| `enableWebSearch` restricted to BYOK+gemini only, same type-level rigor | Read `validate.ts`'s `ValidationResult` union | Confirmed: the `'shared'` branch has no `enableWebSearch` field at all (deliberately, per its doc comment mirroring `image`'s pattern). Two independent runtime checks exist (`resolvedEnableWebSearch && resolvedKeySource === 'shared'` → reject; `resolvedEnableWebSearch && provider !== 'gemini'` → reject). Live-adversarially confirmed both: shared-tier + `enableWebSearch: true` → `400`; BYOK+openai + `enableWebSearch: true` → `400` | PASS |
| Chunk count capped at 5, 2000 chars/chunk, enforced server-side, not just documented | Read `validate.ts`'s `validateAnswerRequest` | `chunks.slice(0, MAX_CHUNKS)` (line 224) and `chunk.text.slice(0, MAX_CHUNK_TEXT_LENGTH)` (line 233) both run before the chunks are ever used in `buildPrompt()`. Live-adversarially confirmed by sending 20 chunks with distinct `documentId`s and reading back the response's `docLabels` — exactly 5 came through, proving the cap is enforced on the actual data flow, not just present in validation logic that could theoretically be bypassed downstream | PASS |
| `MAX_OCR_BASE64_LENGTH` (21MB) left unchanged for Phase B, PDF requests checked against the same cap as images | Read `validate.ts`'s `validateOcrRequest` and `OCR_ALLOWED_MIME_TYPES` | `base64.length > MAX_OCR_BASE64_LENGTH` check applies uniformly regardless of `mimeType` — no PDF-specific carve-out or separate (larger/smaller) cap exists | PASS |
| Worker rate-limits by `CF-Connecting-IP`, not a spoofable header | Read `index.ts`'s `fetch` handler | `const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'` — this header is set by Cloudflare's edge and cannot be client-spoofed for traffic actually routed through Cloudflare (a client-supplied `CF-Connecting-IP` is overwritten at the edge). No fallback to `X-Forwarded-For` or any other client-controllable header | PASS |
| `docLabels` frozen per conversation, capped, rejected on malformed/duplicate | Read `validate.ts`'s `isValidDocLabel`/`hasDuplicateDocLabels`, `labels.ts`'s `assignDocLabels` | Capped at `MAX_DOC_LABELS` (20) via `slice`, each entry shape-checked, duplicate `documentId`/`label` both explicitly rejected (fail-closed, not "guess which to keep"). Live-adversarially confirmed both duplicate cases → `400` | PASS |

**Verdict: PASS on all 7 claims checked.** No docs-vs-code gap found this session
(unlike the 100MB PDF-limit precedent this review was specifically watching for) — the
type-level enforcement claims in particular held up under both static trace and live
adversarial bypass attempts.

**Minor observation, not logged as a finding (no security implication):** `assignDocLabels`
can output more than `MAX_DOC_LABELS` (20) entries in a single response if a
conversation's `existing` map is already near the cap and new chunks introduce several
more distinct documents in one turn — the *next* request's incoming `docLabels` then
gets silently re-capped to 20 by `validate.ts`, meaning the oldest overflow label(s)
from that response could be dropped/renumbered in a very long, many-document
conversation. This is a functional edge case (potential citation mislabeling in an
unusual scenario), not a trust-boundary or secret-handling issue, so it's out of this
review's scope — noting it here for whoever picks up general QA next, not as a
security finding.

---

## 3. Rate-limiting & abuse surface

- **Claim:** all reachable endpoints sit behind a rate-limit check before any
  provider call, using three buckets (`shared` 50/day, `byok` 500/day, `ocr` 20/day),
  and none is reachable without tripping its bucket.
- **Method:** read `index.ts`'s three handlers (`handleAnswer`, `handleModels`,
  `handleOcr`) and the top-level `fetch` dispatcher in full — confirmed the only three
  POST routes (`/answer`, `/models`, `/ocr`) each call `checkRateLimit` before any
  provider dispatch, and the `OPTIONS` preflight handler does nothing but return CORS
  headers (no provider work reachable there). Read `rateLimit.ts` in full — confirmed
  the three limit values and their documented rationale (`shared` protects this
  project's own Gemini quota; `byok`/`ocr` guard against the Worker being used as an
  anonymizing relay, sized looser since the abuser burns their own key/quota).
- **Result:** all three endpoints confirmed to call `checkRateLimit` on every request
  before any provider work; the non-atomic KV get-then-put (`ponytail:`-marked
  in `rateLimit.ts`) is an accepted, documented soft-cap tradeoff, not a silent gap —
  re-confirmed this is still accurate (no Durable Object was introduced elsewhere that
  would make this stale).
- **Live burst test:** sent 22 real requests to `/ocr` against local `wrangler dev`
  (the `ocr` bucket, limit 20 — the smallest of the three, so the fastest one to
  actually trip live) with a validation-passing but garbage image payload. Local KV
  already carried 6 counted requests from earlier in the same UTC day (Session 26's
  own live OCR verification, persisted on disk across `wrangler dev` restarts — itself
  useful corroboration that the KV counter is genuinely persistent, not just an
  in-process counter that resets on restart), so the trip landed at request 15 rather
  than 21 — consistent with, not contradicting, the 20/day limit.
- **Result:** requests 1-14 each returned `502` (Gemini genuinely called and failing
  to parse the garbage image, confirmed by exactly 14 matching `ocr_call_failed` log
  lines) at 470-494ms latency each. Every request from 15 onward returned `429` with a
  `resetAt` timestamp, at **2-3ms latency** — a ~150-200x difference that directly
  proves those requests short-circuited before any network call to Gemini, not after
  one. Zero `ocr_call_failed` log lines exist for any of the 429'd requests, confirming
  no provider call was attempted once the bucket tripped.
- **Verdict: PASS** — both the static code-path guarantee (§3 above) and a live trip
  confirm the same thing: the rate limit check provably gates the provider call, not
  just the billing/response after the fact.

---

## 4. Dependency / supply-chain check

Ran `npm audit` in both the frontend root and `worker/` (separate npm projects,
separate lockfiles, checked independently as planned) and triaged every finding
against actual reachability, per the plan's three-way outcome (not-reachable /
accepted-risk / fixed).

### Frontend

| Package | Severity | Reachable at runtime? | Notes | Verdict |
|---|---|---|---|---|
| `pdfjs-dist@6.1.200` → `6.2.108` | High — "Arbitrary JavaScript execution upon opening a malicious PDF" | **Yes** — direct runtime dependency, ships to the browser, parses every user-uploaded PDF | The one finding with real relevance to this app's actual attack surface: a user opens an arbitrary PDF (their own, but also potentially a PDF from an untrusted source if they're testing/exploring) | **GAP FOUND — FIXED** (severity exception, approved). See below for the upgrade, test, and live-verification detail. |
| `@huggingface/transformers@4.2.0` (pulls in `onnxruntime-node`, `sharp`, `adm-zip`) | High (via transitive Node-only bindings) | **No** — confirmed via `grep` that this package is imported only from `src/workers/embedding.worker.ts`, which runs exclusively in-browser (WebGPU/WASM path per ARCHITECTURE.md); the vulnerable Node-native bindings (`onnxruntime-node`, `sharp`) are optional dependencies resolved at `npm install` time but never bundled into the Vite browser build | Not-reachable in production. No fix currently published upstream for these transitive packages either way | **Accepted — not reachable.** |
| `nanoid` (via `vite` → `postcss`), `postcss` | High / Moderate | **No** — build-tooling only, never shipped to the browser bundle or the deployed Worker | Fixes available for both; cheap to pick up via a routine `npm audit fix` on `vite`'s chain but not urgent since unreachable by an attacker of the live app | **Accepted — not reachable, low-priority cleanup available.** |

### Worker

| Package | Severity | Reachable at runtime? | Notes | Verdict |
|---|---|---|---|---|
| `wrangler`, `miniflare`, `undici` | Moderate / High | **No** — all three are local CLI/dev-tooling (`wrangler dev`, local test runner), never part of the deployed Worker bundle that runs on Cloudflare's edge | The deployed Worker's actual runtime is Cloudflare's own `workerd`, not `undici`/`miniflare` — those only run on the developer's machine | **Accepted — not reachable in production.** |

### `pdfjs-dist` fix detail

- **Upgrade:** `pdfjs-dist` `6.1.200` → `6.2.108` (`npm install pdfjs-dist@6.2.108`) —
  confirmed via `npm audit` that this was the only change needed to drop the finding
  from the report (audit count went from 7 → 6 vulnerabilities, `pdfjs-dist` no longer
  listed; the remaining 6 are the pre-existing not-reachable findings above, unchanged).
  A minor version bump within major version 6, so no API surface change was expected
  for this project's usage (`GlobalWorkerOptions.workerSrc` + `getDocument()`, both
  stable pdf.js APIs) — verified rather than assumed, see live verification below.
- **Test suite:** frontend 133/133 (unchanged count — no test needed updating),
  `tsc`/`oxlint` clean, production build clean (bundle-size guard passes).
- **Live verification:** generated a synthetic two-page test PDF (via `jspdf`, already
  a project dependency) — page 1 real extractable paragraph text (distinct,
  semantically separable sentences for a real embedding/retrieval test), page 2 a
  diagram (boxes, arrows, labels: "Browser" → "Cloudflare Worker" → "Gemini API") to
  exercise the diagram-detection/image-rendering path. Drove a real browser session
  (Playwright, installed temporarily for this one-off verification and uninstalled
  after, per this project's standing practice) against the local dev server + local
  `wrangler dev`:
  - Upload accepted, text extracted correctly from both pages (verified verbatim
    against the source content, including page 2's diagram labels)
  - Chunked into 2 chunks (one per page, matching the documented per-page chunking
    architecture), embedded with zero console errors
  - Page 2 correctly flagged "📊 may contain a diagram" in the Sources list, confirming
    `isDiagramLikely` still works against `pdfjs-dist`'s post-upgrade text extraction
  - Asked a real question ("What does the document say the mitochondrion produces?")
    against the shared tier — got back a real, correctly grounded, correctly cited
    Gemini answer: *"Based on the provided document, the mitochondrion produces ATP
    through oxidative phosphorylation (Doc 1, page 1)."*, with the "Grounded in your
    documents" banner and `Doc 1 = security-review-test.pdf` legend rendering correctly
  - Zero console errors across the entire session
- **Verdict: FIXED, live-verified end to end** (upload → extraction → chunking →
  embedding → real query → real grounded answer, plus the diagram-detection path).

**Overall §4 verdict:** one real, actionable gap found (`pdfjs-dist`) — **fixed and
live-verified**. Everything else triaged as not-reachable with a traced reason,
matching the plan's "pass" bar (every finding explicitly triaged, not silently
ignored).

---

## 5. CORS & origin validation

- **Claim:** `resolveCorsOrigin()` only allows an exact match against `DEV_ORIGINS`
  or the configured `PAGES_ORIGIN`; every response path uses it (no hardcoded `*`,
  no raw-origin echo); a `null` result means no CORS headers at all, never a
  permissive fallback.
- **Method:** read `cors.ts` in full (18 lines — the whole file). Traced every `json()`
  call site in `index.ts` (all success and error paths across all three handlers, plus
  the `404` fallback and the `OPTIONS` handler) — confirmed every single one derives
  `origin` from `resolveCorsOrigin(request.headers.get('Origin'), env.PAGES_ORIGIN)`,
  computed once at the top of `fetch()` and threaded through as a parameter, never
  recomputed or bypassed in an individual handler.
- **Result (live adversarial test):** sent a request with `Origin: https://evil.example.com`
  against `/answer` — response came back with **no** `Access-Control-Allow-Origin`
  header (confirmed by inspecting the full response header set), while a matching
  `Origin: http://localhost:5173` (a `DEV_ORIGINS` entry) correctly received one in
  the earlier adversarial batch.
- **Verdict: PASS.**

---

## 6. Client-supplied data reaching a provider without server-side revalidation

- **Claim:** every client-originating field on `AnswerRequestBody`/`ModelsRequestBody`/
  `OcrRequestBody` has a server-side enforcement point independent of whatever the
  frontend's own UI would ever produce.
- **Method:** traced each field from `validate.ts`'s validation function through to
  its point of use, then live-adversarially sent raw JSON (bypassing the frontend
  entirely) violating each one:

| Field | Server-side guarantee | Live adversarial result |
|---|---|---|
| `chunks` (cap 5 / 2000 chars) | Truncated via `.slice()` before `buildPrompt()` | 20-chunk request → capped to 5 (confirmed via response `docLabels`), not rejected |
| `history` (cap `MAX_HISTORY_TURNS`=3, independent of `SENT_HISTORY_TURNS` the frontend sends) | Truncated via `.slice()`, re-capped regardless of client behavior | 10-turn request → accepted (not rejected, correctly truncated per the "app's own content, not attacker payload" reasoning) |
| `docLabels` (cap 20, shape-checked, duplicates rejected) | Rejected outright (fail-closed) on any malformed/duplicate entry | Duplicate `documentId` → `400`; duplicate `label` → `400` |
| `provider` (must be one of 5 known values) | Checked against `SUPPORTED_PROVIDERS.includes()` before any dispatch | `provider: 'evil-provider'` → `400`, never reached the `switch` dispatch |
| `image` (shared-tier only) | Rejected outright if present on a BYOK request | BYOK + `image` → `400` |
| `enableWebSearch` (BYOK+gemini only) | Rejected outright on shared tier or non-gemini BYOK | Both variants → `400` |
| `model` (BYOK, pattern-checked per provider — Step A, `85a925d`) | `GEMINI_MODEL_PATTERN` (`^[A-Za-z0-9._-]{1,128}$`) for Gemini, which puts the model in the URL path (`models/<model>:generateContent`) — no `/`, `:`, `?`, `#`, `%`. `MODEL_PATTERN` (`^[A-Za-z0-9._:/~-]{1,128}$`) for the other four, which put it in a JSON body where `/`, `:`, and OpenRouter's `~` alias prefix are real id characters. `..` is rejected for **every** provider before either pattern runs. Still not an allowlist of model ids: the user's own key on the user's own account decides what exists, so an unknown-but-well-formed id just fails at the provider (`request_rejected`). `worker/src/fixtures/openrouterModelIds.ts` (471-id snapshot of OpenRouter's public catalog, 2026-10-18, test-only) proves `MODEL_PATTERN` doesn't reject a real id | Live probes against `b612f443` (2026-10-18): path traversal (`..`) and non-ASCII model ids → `400` at validation, never reached a provider; a well-formed id passed validation and failed at the provider → `502` |
| `apiKey` (BYOK, `API_KEY_PATTERN`) | `^[\x21-\x7E]{8,200}$` — printable ASCII, no spaces, 8-200 chars. The key goes into an HTTP header; a newline or non-latin1 char makes `fetch()` throw a `TypeError` whose message can carry the header value (the key) into our own logs, so it's rejected before any fetch. The validation error never echoes the value. Only ever reaches the specific provider's own hardcoded `API_BASE` (never client-influenceable) via that provider's dedicated wrapper function | Provider allowlist (above) prevents `apiKey` from ever being routed to an unintended endpoint — the pairing of (validated `provider` → fixed `API_BASE` per provider file) means a client can't use its own key against a URL of its choosing. Newline/non-ASCII keys → `400` live (2026-10-18) |
| `mimeType` (OCR, exact allowlist) | Checked against `OCR_ALLOWED_MIME_TYPES`, exact match not a wildcard | Disallowed mimeType with extraneous `keySource`/`apiKey` fields present → `400`, confirming those extra fields are simply never read (not silently accepted then ignored downstream — genuinely absent from the type) |

- **Verdict: PASS on all fields checked.** Every client-originating field that could
  plausibly matter for a trust-boundary violation has an independent server-side
  enforcement point, verified both by reading the code and by a live adversarial
  request that bypassed the frontend entirely. No gap found in this section this
  session (this was the section flagged as highest-value in the approved plan,
  precisely because it's where "the frontend wouldn't send this" vs. "the server
  doesn't trust that it won't" gaps tend to hide).

### Step A update (2026-10-18, `85a925d`, deployed `b612f443`)

**Model lists.** OpenAI's `/models` filtering (`worker/src/providers/openai.ts`) is a
**denylist**, not an allowlist: `NON_CHAT_MODEL_PATTERN` drops embedding, moderation,
audio/TTS/transcribe/realtime, image/DALL-E/Sora, legacy completion
(`davinci`/`babbage`/`instruct`) ids and the Responses-API-only `o1-pro`/`o3-pro`/
`gpt-5-pro`/`gpt-5-codex` families. Anything new OpenAI ships passes through until
it's added. `codex-mini-latest` and `*-deep-research` are **unverified** — their docs
don't say whether Chat Completions works — and are deliberately not listed.
OpenRouter's `/models` is a public catalog that returns 200 for any key (see §1), so
`listOpenRouterModels` first calls `GET /key`, which returns 401 for a fake key
(confirmed live 2026-10-18); a bad key now fails at model fetch instead of
showing a full model list and failing on the first `/answer`.

**Error handling.** A provider's error body never reaches the client and is never
stored whole:

1. **Scrubbed at source** (`worker/src/providers/errors.ts`'s `providerError()`, the
   only way provider files throw): the body is parsed for its message and code, then
   dropped. The message is (a) exact-key scrubbed (`replaceAll(apiKey, '[redacted]')`)
   *before* truncation so a cut can't stop the key matching, then (b) capped at 200
   chars, then (c) run through the prompt-echo guard: if any 20-char window of the
   truncated text appears in the prompt, the whole message becomes
   `[withheld: echoed request content]`. The guard samples at stride 5, so an echo
   shorter than 24 chars, or one cut at the 200-char edge, can slip through. That's
   acceptable for log hygiene; the client never sees this text anyway. The provider
   code is capped at 64 chars, must match `^[\w.:-]+$`, and is dropped if it
   contains the key.
2. **`redactKeys` backstop at both sinks.** `logProviderError` (Workers Logs) and
   `notifyDiscordOfFailure` (Discord embed) run the scrubbed message through a
   pattern redactor (`sk-`/`xai-` prefixed keys including `sk-ant-`/`sk-or-`,
   `AIza…`, `Bearer …`) that catches key-shaped strings that aren't the exact key
   sent, e.g. OpenAI's masked `sk-abcd***wxyz` echo. Neither sink is passed `err`
   or `apiKey`, only the classified failure.
3. **Client sees only fixed copy.** The response body is
   `{error, code, source?}`: `error` comes from a fixed copy table keyed by
   failure code (see ARCHITECTURE.md), never provider text. HTTP status stays 502.

Live check against `b612f443`: fake keys on all 5 providers × `/answer` + `/models`
(10 requests) all returned 502 `key_rejected` with the fixed copy, with no trace of
the fake key or a planted prompt marker in any response.

---

## 7. Content-Security-Policy and security headers (Step C, 2026-10-19)

Commits `047a197` (DOMPurify 3.4.17, transformers.js pinned to exactly 4.2.0),
`2146f71` (report-only CSP + headers, ORT path pin, CSP e2e), `41931e3` (enforce).
Rolled out report-only on a Pages preview, then enforced on the preview
(`733f90e8`), then enforced in production (`8c992a01`; rollback target `f7043c66`).
The policy and the measurement behind each directive are in ARCHITECTURE.md (Step C).

**Claim:** the enforced CSP blocks exfiltration to unlisted hosts, injected inline
script, remote images and framing, without breaking any app flow.

**Method:** `e2e/step-c-csp.cjs` (12 flows, Worker calls mocked, reports read off the
`report-uri` request) on the preview and in production, plus attack controls run from
the page context (Chromium).

| Control | Preview (enforced, `733f90e8`) | Production (`8c992a01`) |
|---|---|---|
| (a) `fetch('https://example.com')` | rejected (`TypeError: Failed to fetch`); report `connect-src` blocked `https://example.com/` | same |
| (b) `fetch` to the Worker origin | 200 (mocked) | live: BYOK OpenAI with a fake key → real Worker 502 `key_rejected`, "Check your key" banner, focus to the key input |
| (c) inline `<script>` setting `window.__pwned` | not executed (`undefined`); report `script-src-elem` `inline` | same |
| (d) `<img src="https://example.com/x.png">` | not loaded; report `img-src`; request failed `csp` | not run |
| (e) framed from a second origin | refused; report `frame-ancestors`; frame ends on `chrome-error://chromewebdata/` | not run |
| e2e, Chromium (WASM) | 12/12 flows, 0 unexpected violations | 12/12, 0 unexpected |
| e2e, Chromium (WebGPU via SwiftShader) | 12/12, 0 unexpected | not run |
| e2e, Firefox 153 | 12/12, 0 unexpected | 12/12, 0 unexpected |

The only allowlisted report is Chromium's `style-src-elem` for the Gemini
search-suggestions widget's leading `<style>`, raised while DOMPurify parses it;
DOMPurify drops that `<style>` anyway, so nothing renders differently.

**Not protected / not verified:**
- **ONNX Runtime bytes on jsDelivr are not integrity-checked at runtime.** SRI was
  implemented and dropped: with a corrupted hash, onnxruntime-web re-fetched the
  `.wasm` through `XMLHttpRequest` and re-imported the `.mjs` with `import()`, and
  neither can carry a hash — embedding still completed in 3 of 4 corrupted-hash cases
  (only a corrupted `.mjs` under the enforced CSP failed, because `script-src` blocks
  the cross-origin import). A compromised file at the pinned jsDelivr path would run
  in the embedding worker with this origin's privileges (including IndexedDB); the
  enforced `connect-src` limits where it could send data to our Worker, Hugging Face,
  and that same jsDelivr path.
- **Safari/WebKit: unverified.** Playwright's WebKit needs system libraries not
  installed here. Safari also loads a different ORT pair (`ort-wasm-simd-threaded.{mjs,wasm}`).
- **Firefox worker-side violations are unobservable.** Firefox does enforce the
  policy inside the worker (a deliberately strict policy broke embedding there), but
  its worker reports never surface to Playwright, so Firefox's "0 violations" covers
  the page only.
- **No production violation collection.** `report-uri /__csp-report` points at a path
  nothing serves; real users' violations are not recorded.

**Verdict: ENFORCED, PASS** for the controls above, with the gaps listed.

DOMPurify 3.4.17 also landed here: the two advisories against 3.4.14
(GHSA-p98j-92pf-mc4p, GHSA-6688-9rhm-gjv2) affect only `IN_PLACE` mode, which this app
doesn't use (`sanitize(string)`); bumped anyway.

---

## 8. Egress ledger visibility and chat history at rest (Phase 1, 2026-10-19)

**Claim:** every request the app itself makes is recorded by `src/lib/egress.ts`, and
anything it can't record is bounded by the enforced CSP.

**Method:** routed `/answer`, `/models`, `/ocr` through `egressFetch()` and set
transformers.js's `env.fetch` to `downloadFetch()` in the embedding worker (traced in
`node_modules/@huggingface/transformers/src`: `utils/hub.js` `getFile()` and
`backends/utils/cacheWasm.js` both call `env.fetch`). `egress.test.ts` calls each real
request builder with only `fetch` stubbed and asserts the exact recorded categories.
`egress.bypass.test.ts` scans `src/` for raw network calls; it was shown failing on a
temporarily added `fetch(` in `src/lib/retrieval.ts`, then passing after the revert.
`e2e/step-c-csp.cjs` (local `wrangler pages dev`, Chromium WASM): 12/12 flows, 0
unexpected violations, ORT `.wasm`/`.mjs` still loaded from the pinned jsDelivr path
through the wrapped `env.fetch`.

**What the ledger cannot see**, and what bounds it:

| Not recorded | Why | Bound |
|---|---|---|
| ORT fallback re-fetch (`XMLHttpRequest`) and re-import (`import()`) after a failed cached load (§7) | onnxruntime-web's own code, not `env.fetch` | `connect-src` allows only the pinned jsDelivr path; `script-src` blocks the cross-origin `import()` |
| Intermediate redirect hops | `fetch` follows them; only the first and final URL are visible | every hop must be in `connect-src` (`*.hf.co`) |
| CORS preflight (`OPTIONS`) before each Worker POST | browser-initiated: `Content-Type: application/json` makes every POST non-simple, and `worker/src/cors.ts` sends no `Access-Control-Max-Age`, so Chromium re-checks after ~5 s. No body; it reveals the origin, the method and the header names | same Worker origin in `connect-src`; carries no user data |
| Same-origin browser loads (app shell, bundles, fonts, pdf.js worker) | browser-initiated | `'self'` only; no user data |
| Navigations (clicked web-source links, `window.open`) | not network calls the app makes | **not bounded by CSP** (`navigate-to` was dropped from the spec) |
| WebRTC | not used by the app | **not bounded by CSP** |
| `CrossOriginStorageCache.js`'s raw `fetch` in transformers.js | not via `env.fetch` | `connect-src`; believed off by default — **unverified** |

The ledger is the app's own account of what it sent; the CSP is the hard bound. A
Phase 2 e2e will reconcile them (every cross-origin request Playwright observes must
match a ledger record).

**Chat history at rest:** `pocketrag-history` stores questions and (non-grounded) answers
**in plaintext** in IndexedDB, like the document text and embeddings already in
`pocketrag`. Anyone with access to the browser profile can read it, and so can any script
running in this origin. The XSS mitigation is the enforced CSP (§7: no inline script, no
`'unsafe-eval'`, `connect-src` limiting where stolen data could go) plus rendering every
answer as a React text node — a restored answer containing `<img onerror>` renders as
escaped text (`chatStore.test.ts`). Nothing is encrypted at rest; a key held by the same
origin wouldn't stop a script running in it.

**Phase 2a update (2026-10-19, Worker `483afdc9`, Pages not redeployed).** Per-turn
egress plumbing (`chatStore.appendEgress`, `egressFetch`'s `onRecord`), payload counts,
and a 200-record cap on the session log — which, enforced in `recordEgress`, never takes
an `/answer` record. Until the UI passes `onEgress` (Phase 2b), the shipped `QueryPanel`'s
answer requests are therefore recorded nowhere; nothing displayed them before either. The
Worker now echoes `{provider, model}` on a 200 `/answer`. That echo, like the "forwarded
to" host, is **the Worker's own report** of what it did — the browser can't observe the
hop to the provider — and the client drops a malformed one (`parseServedBy`). Live check
against `483afdc9`: one shared-tier `/answer` → `200`, `"provider":"gemini","model":"gemini-3.5-flash-lite"`.

**Phase 2b update (2026-10-19, Pages preview `41d6f8c8` only; production Pages NOT
redeployed — still `8c992a01`).** The Receipts UI renders each turn's persisted egress and
the session log. `e2e/step-c-csp.cjs` now reconciles every cross-origin request the browser
made against the Receipt / This-session rows read off the DOM (`data-host`,
`data-final-host`); local `wrangler pages dev`, 15 flows:

| | Chromium (WASM) | Firefox |
|---|---|---|
| Observed requests (redirect chains counted once) | 25 (4 `huggingface.co` → `*.hf.co` chains) | 25 (4 chains) |
| Ledger rows in the DOM | 25, of which 14 recorded inside the embedding worker | 25, 14 from the worker |
| Matched / unmatched / ledger rows not observed | 25 / 0 / 0 | 25 / 0 / 0 |
| CORS preflights observed | 0 | 0 |
| Unexpected CSP violations | 0 | 0 |

That closes the earlier gap: **the worker → main-thread egress path is now verified in a
real browser** (the worker's download records reach the This-session DOM and match the
network requests). Playwright's Firefox does surface the dedicated worker's requests too.

**Not verified:** CORS preflights — with the Worker route-mocked, Playwright surfaced no
`OPTIONS` requests on either browser, so the preflight pairing check ran but had nothing
to pair; real preflights against the live Worker are not observed by any test. Firefox's
worker-side CSP *reports* remain unobservable (§7). Safari/WebKit: unverified. The `quota`
and `blocked` storage banners were only screenshotted with simulated triggers (Chromium's
quota override had no effect here; `blocked` can't occur at history v1); their store
handling is unit-tested.

**Phase 2c update (2026-10-23): frontend deployed to production as `785e99d2`** (from
`96b94cb`; rollback target `8c992a01`). Headers on `https://pocketrag.pages.dev` after the
deploy: the enforced CSP is byte-identical to `public/_headers` (`cmp` exit 0, 447 bytes);
X-Frame-Options, Referrer-Policy, Permissions-Policy, COOP and nosniff present; no
report-only header. Production check (Chromium, real Worker, no route mocks, exactly one
shared-tier `/answer`):

- `/answer` → `200`, `provider: gemini`, `model: gemini-3.5-flash-lite`. The Receipt row
  shows the same host, `gemini-3.5-flash-lite` under "Then to", and `538 B`, which is
  the observed request body (538 bytes).
- Reload: library, conversation and Receipt restored (same egress id). Delete everything
  cleared both; re-embedding after a reload made 0 cross-origin requests.
- **Preflights observed:** 1 `OPTIONS` (`/answer`, status 200), paired with the one
  `POST` in the same phase. It was visible only through a CDP `Network` session;
  Playwright's own `request` event surfaced none, which is why the mocked e2e never saw
  one. It carries no user data, so the Receipt still doesn't list it (the limits text
  says so).
- 0 CSP reports, 0 in-page `securitypolicyviolation` events, 0 page errors.
- step-c (local, Chromium + Firefox) now also checks download labels: each model's
  observed requests equal its rows of that purpose (6/6 embed, 6/6 rerank).

**Remaining gaps:** preflights verified on Chromium only (one call; Firefox not run
against the live Worker); Firefox worker-side CSP reports unobservable (§7); no
production CSP violation collection; Safari/WebKit unverified; `quota`/`blocked` banners
simulated only; navigations and WebRTC outside CSP; history plaintext at rest.

**Verdict: PASS, with the listed gaps.**

---

## 9. Shared tier region restriction (Phase 3b, 2026-10-27)

- **Basis:** Gemini API Additional Terms, Use Restrictions: "You may use only Paid
  Services when making API Clients available to users in the European Economic Area,
  Switzerland, or the United Kingdom." The shared tier runs on an unpaid key.
- **Control:** `worker/src/region.ts` + `index.ts`. A shared `/answer` and every `/ocr`
  get **403 `region_restricted`** when `request.cf.country` is EU27, IS, LI, NO, CH or
  GB. The check sits after body validation and before `checkRateLimit`, any KV access and
  any provider `fetch`; unit tests assert zero KV `get`/`put`, zero `fetch`, zero
  `console.error` and zero `waitUntil` (no Discord) for a refused request, and that 60
  refusals leave the shared bucket untouched. Nothing records the country or IP.
- **Not restricted:** BYOK `/answer` and `/models` (the user's own key and terms).
- **What it can't catch:** it trusts Cloudflare's geo-IP. A VPN or proxy exit outside
  the region gets through; a wrong geo-IP entry can refuse someone outside it (they can
  still use their own key). Missing or non-country values (`undefined` in local dev,
  `XX` unknown, `T1` Tor) **fail open** on purpose, so Tor users in the region get
  through too. It is a good-faith gate on the service's availability, not proof of
  where a user is.
- **Live check:** one shared `/answer` from India (this machine) against production
  after the deploy — see AGENTS.md Session 37.

---

## 10. KV fail-open, the shared-tier breaker, and retry timing (Phase 3c, 2026-10-27)

- **Decision:** on the Workers Free plan (1,000 KV writes/day, assumed — the plan isn't
  readable with wrangler's token), a KV error now means **allow**. Before, it threw out of
  `fetch` and the runtime returned a CORS-less 500 — every user, shared or BYOK, blocked
  for the rest of the UTC day once the write cap was spent.
- **What fail-open costs.** While KV is failing, the per-IP daily limits are enforced only
  by a per-isolate in-memory counter. Cloudflare spreads traffic over many short-lived
  isolates, so an abuser hitting many isolates (or simply waiting for isolate churn) gets
  well past 50 shared answers/day per IP. Exposure: the shared Gemini key's own quota —
  Google's free-tier limits still cap the total, so the worst case is the shared tier
  being used up for everyone until midnight Pacific (which the breaker then reports
  honestly), not an unbounded bill (unpaid key). BYOK abuse spends the abuser's own key.
  The one-per-hour-per-isolate Discord alert and the `kv_call_failed` log lines make the
  condition visible. The KV write cap is also self-healing: it resets at 00:00 UTC.
- **Abuse surface of the breaker.** Requests that hit an active cooldown never call Gemini
  and never write KV (one read each), so they can't extend it, and the cooldown can only
  be written by a real Gemini 429. A client can't set or clear it. Reads are 100,000/day
  on Free; a spammer burning reads would trip fail-open (allow), not lock users out.
  The cooldown is global for the shared tier: one heavy user can earn everyone a 60 s–15
  min pause, but only by actually exhausting Gemini's quota, which would block everyone
  anyway. KV eventual consistency (~60 s) means a few extra 429s in other colos, not a leak.
- **Hint parsing** takes only a number from provider data: strict regexes, rounding,
  clamp 1–3600, and only `{seconds, source}` leaves the parser. The scrub and echo guard
  on the message are untouched (test: a key inside RetryInfo/Retry-After never reaches the
  hint or the message).
- **Safety net:** any uncaught exception returns JSON 500 with CORS and fixed copy; the log
  line carries no error text (an error can quote a request body or key).
- **Future fix:** a Durable Object per counter (and for the breaker) gives exact, atomic
  limits independent of KV's write cap and consistency. Logged in TODO.md.

---

## 11. Public-repo history scan, privacy page facts, Anthropic verified (Phase 6, v1.0.1, 2026-11-08)

- **History scan (repo now public).** All 104 commits on every ref (`master`, `v1.0.0`; no
  stash) searched with `git grep` over `git rev-list --all` plus `git log --all -S` for
  Discord webhook URLs, `AIza`, `sk-`, `sk-ant-`, `xai-`, `gsk_`, `Bearer `, and
  high-entropy strings in every `.env*`, `wrangler.*`, `.dev.vars*` and `*.md` blob (159
  blobs). **No secret found.** Every match is a test fixture (`/api/webhooks/1/...`,
  `{id}/{token}`, `sk-...fake...`), a placeholder (`.dev.vars.example` values are
  lowercase words), a key-shaped regex, or a Cloudflare API path. Values were classified by
  shape and hash only, never printed.
- **Public but internal:** the Cloudflare account id (AGENTS.md ×6, TODO.md ×1, in rollback
  commands; an identifier, not a credential) and the KV namespace id in
  `worker/wrangler.jsonc`; local paths under `/home/abhi/`; TODO's note that the old Discord
  webhook is compromised and not yet rotated; the listed gaps in §§7-10 (fail-open limiter,
  VPN bypass of the region block, ORT bytes not integrity-checked).
- **Update 2026-11-08:** the Discord webhook has been rotated (old and leaked webhooks
  deleted, new webhook created, `DISCORD_WEBHOOK_URL` re-uploaded). The "not yet rotated"
  note above is the state at scan time, not current.
- **Privacy page.** Every claim was checked against code (`AGENTS.md` Session 41 has the
  table). Three were wrong and are fixed with tests in `privacyFacts.test.ts`: the ONNX
  runtime sits in Cache Storage `transformers-cache` (transformers.js `useWasmCache`), not
  the HTTP cache; the diagram image is triggered by the best-matching passage's page, not
  the question; and the server *does* keep request records: `observability.enabled` with
  `head_sampling_rate: 1` puts an invocation log for every request in Workers Logs (3 days
  Free / 7 days Paid). Also added: the KV TTLs, the `discord-notify:*` keys, the in-memory
  fallback counters and the exact Discord alert fields.
- **Anthropic BYOK verified live** on production (`claude-haiku-5-5`, 200, Receipt shows
  `api.anthropic.com` + the model, survives reload); the "(Experimental)" label is gone
  from the UI. The Worker's `EXPERIMENTAL_PROVIDERS` still lists it (Worker not redeployed),
  which only affects the copy for unclassified failures and Discord alerts on own-key
  `request_rejected`.
- **HSTS (low priority, unverified):** Pages sends no `Strict-Transport-Security`. The
  whole `.dev` TLD is on browsers' HSTS preload list, so `pocketrag.pages.dev` should
  already be HTTPS-only in preloading browsers. Not verified here.

## 12. Key-safety audit and hardening (Phase 10, v1.6.0, 2026-12-05/06)

**Claim:** a user's BYOK key and our secrets (`GEMINI_API_KEY`, `DISCORD_WEBHOOK_URL`) are
never stored, logged, echoed, alerted, exported, or sent anywhere except the provider call
that needs them. **Method:** canaries (fake keys only; zero shared answer calls) through
every path, with every surface recorded and scanned. **Verdict: PASS after two fixes,
with listed limits.**

**Worker** (`worker/src/canary.test.ts`, 209 cases, 204 run: 5 skip where a key can't be a
model id). A hostile provider mock echoes whatever key it receives into error bodies,
status text, thrown messages, response headers, `response.url` and SSE error events. Every
path ran with `console.*`, every outbound `fetch` (Discord payload included), KV get/put
and the full response recorded. Two BYOK canaries per provider: one in the provider's
shape, one matching no pattern (only exact redaction can catch it).

| Path | Looked in | Canary found |
|---|---|---|
| `/answer` non-stream × 5 providers × {401, HTML 500, fetch throws, 200 non-JSON, 429, 200} × 2 key shapes | console, fetch URLs/headers/bodies, Discord payload, KV, response headers/body, client error string | nowhere but the provider auth header |
| `/answer` stream × {Gemini, OpenAI, Anthropic} × {401, throws, 429, error event, upstream read throws, ok} × 2 | same + SSE events | nowhere but the auth header |
| `/models` × 5 × {401, 500, throws, non-JSON, 429, ok} × 2 | same | nowhere but the auth header(s) |
| shared `/answer` (stream and not), `/ocr` × hostile modes (`GEMINI_API_KEY` canary) | same | nowhere but `x-goog-api-key` |
| region 403 (`/answer`, `/ocr`), breaker, our rate limit, validation 400 (×6 shapes, key echoed in the body), 404 | same | nowhere; 0 provider calls |
| KV throwing an error quoting the key; safety-net 500 (`waitUntil` throws with the key); Discord delivery throwing with the webhook and key | same | nowhere (webhook only as the Discord POST URL) |
| model id = the pasted key (Gemini: URL path; others: body) | console, Discord, response | nowhere outside the call to that provider |

- **Fixed (found by the canary test; the old code fails 20 cases):** (1) a non-`ProviderError`
  throw (a fetch `TypeError`, which workerd can build from a header value) had its raw
  message logged and sent to Discord; only key-*shaped* strings were masked, so a key of
  any other shape — BYOK or `GEMINI_API_KEY` — went out verbatim; (2) a model id that is a
  pasted key was logged and alerted. `classify()` now scrubs message, provider code and model
  against the request's secrets.
- **One `redact()`** (`worker/src/redact.ts`): exact secrets first (request key, both env
  secrets), then `sk-`/`sk-ant-`/`sk-or-`, `AIza`, `xai-`, `gsk_`, `Bearer`, Discord webhook
  URLs; token characters only, so a redacted JSON line stays valid. Every console line goes
  through one `log()` helper; the whole Discord body is redacted on the way out.
- **Transport** (tested): Gemini `x-goog-api-key`, OpenAI/Grok/OpenRouter `Authorization:
  Bearer`, Anthropic `x-api-key` — never a URL or body. Gemini was already header-only.
  OpenRouter's `/models` makes two calls to openrouter.ai (key check, then catalog), both
  carrying the key.
- **Client-visible errors** are asserted against the fixed Worker copy (17 strings); none
  carries provider text.

**Cloudflare logs.** The OAuth token can't read the Workers Observability API
(`no_access_to_workers_observability`), so what invocation logs store could not be proven.
Invocation logs are now off and traces explicitly off (`wrangler.jsonc`; live settings read
back: `invocation_logs: false`, `traces.enabled: false`). Our own `console` lines still go to
Workers Logs. What could be observed: `wrangler tail` during the production canary (4
events) carries each request's method, URL, all request headers (including
`cf-connecting-ip`), the `cf` object (30 keys) and our log lines — **no request body**, and
the canary 0 times. OpenAI's masked echo (`sk-proj-…`) arrived as `[redacted]`. Not
verifiable: what Cloudflare's edge and analytics retain beyond this (stated on the privacy
page).

**Client** (`e2e/step-k-key-canary.cjs`, Chromium and Firefox against `wrangler pages dev`
with the production headers, and Chromium against production): a canary typed key by key,
then 12 flows — key input attributes; `/models` `key_rejected` → Check your key → picker
higher/lower → confirm; streamed answer; `/answer` `key_rejected` → re-confirm; Stop;
`provider_unavailable` → Try again; regenerate and edit; provider change; Gemini web search
with a hostile widget and hostile source links; This device only; PDF export; Delete
everything.

| Surface | Chromium | Firefox | Production |
|---|---|---|---|
| localStorage, sessionStorage, `document.cookie`, context cookies | 0 | 0 | 0 |
| IndexedDB `pocketrag`, `pocketrag-files`, `pocketrag-history` (all rows and keys, Blobs read; before and after Delete everything) | 0 | 0 | 0 |
| Cache Storage (URLs, headers, small bodies) | 0 | 0 | 0 |
| URL and hash | 0 | 0 | 0 |
| DOM outerHTML (the key is never an attribute), Receipts / This session rows, history turns | 0 | 0 | 0 |
| console, page errors | 0 | 0 | 0 |
| every request URL and headers; bodies to every non-Worker host | 0 | 0 | 0 |
| bodies to the Worker origin | 12 (expected) | 12 | 12 |
| PDF export bytes | 0 | 0 | 0 |
| every `Worker.prototype.postMessage` payload (75 / 74 / 75) | 0 | 0 | 0 |

- **Hardened:** the key input is uncontrolled (React had mirrored the key into the `value`
  attribute — into the serialized DOM and within reach of CSS attribute selectors), with
  `name="byok-credential"`, `autocomplete="new-password"`, spellcheck/autocapitalize/
  autocorrect off, `data-1p-ignore`, `data-lpignore`, `data-bwignore`, no `<form>`. Changing
  provider or switching own-key off now clears the key (before, a key left in the box went
  to the next provider's `/models`: an OpenAI key to Google).

**HTML sinks** (`src/lib/htmlSinks.test.ts`, 48 tests; the inventory fails on any new sink):

| Sink | Where | Protection |
|---|---|---|
| `dangerouslySetInnerHTML` (×2) | Gemini `searchEntryPointHtml`, `QueryPanel.tsx` | DOMPurify: https-only URIs, links forced `target=_blank rel="noopener noreferrer"`, no form/input/button/iframe/object/embed/svg/math/meta/link/base, no srcset/action/formaction/ping; inline `<style>` survives but the CSP (`style-src 'self'`) blocks it — the e2e sees one `style-src-elem inline` report and the injected rule does not apply to the key input |
| `<a href>` (×2) | web source links | `safeExternalUrl` (absolute https only, else plain text) — `WebSources.tsx` |
| React text | answers, file names, PDF/chunk text, source titles | escaped by React; hostile answer test |
| `target="_blank"` | App, PrivacyPage, WebSources | all `rel="noopener noreferrer"` (tested) |
| `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`srcdoc`/`document.write`/`eval`/`new Function`/`javascript:`/`createContextualFragment` | — | none in `src/` (tested) |

Payloads: script, onerror, svg onload, svg/math script, javascript:/JaVaScRiPt:/data:/relative/
http links, iframe srcdoc, object/embed, a key-phishing form, meta refresh, base, link
stylesheet, style attribute and `<style>` CSS exfiltration, `@import`, srcset, ping, a
`</style>` breakout, a noscript mXSS. In the real browser: `window.__pwned` stayed unset,
0 requests to the hostile host, 0 non-https hrefs. **CSP unchanged** — no hole found.

**Bundle and repo.** `dist/` ships no source maps (pdf.js keeps a `sourceMappingURL`
comment to a map that isn't deployed); no secret-shaped string and neither
`GEMINI_API_KEY` nor `DISCORD_WEBHOOK_URL` in it. gitleaks 8.30.1 (checksum-verified) over
all 125 commits: 2 findings, both fake test keys (`key-12345678`, `sk-proj-EXACTKEY…`), now
allowlisted by value in `.gitleaks.toml` → clean. Working tree: only `worker/.dev.vars`
(the real local secrets file, gitignored, never committed). CI: `.github/workflows/
gitleaks.yml` (full history, every push/PR). Hook: `.githooks/pre-commit` (blocked a staged
fake token in a test; `git config core.hooksPath .githooks` per clone). `.env` added to
`.gitignore`.

**Dependencies.** Before: root 12 advisories (runtime: dompurify direct; transformers via
its Node-only `onnxruntime-node`/`adm-zip`/`sharp`), worker 10 (all dev). After: **0 and 0**.
dompurify 3.5.1; vite 8.4.1, vitest 4.1.12, plugin-react 6.3.1; postcss 8.5.34, nanoid
3.3.20, source-map-js 1.3.0, undici updated; npm `overrides` adm-zip 0.6.1 and sharp
0.35.6 (transformers stays pinned at 4.2.0 — 4.3.x's ORT wasm exceeds Pages' 25 MiB cap;
these two are Node-only and never in the browser bundle; the eval harness, which runs
transformers in Node, was re-run afterwards and matches v1.5.1 exactly); wrangler 4.171.0, workers-types 5.20261203.1.
jsdom 29.1.1 declared (it had only been an optional peer; npm 11 stopped installing it).

**What is proven and what is not.**
- Proven by tests: the Worker writes no secret to a log line, alert, KV entry, response or
  any request other than the provider's, on every path above; the client keeps the key out
  of every storage, export, log, DOM and network surface listed; hostile grounding HTML and
  links don't run.
- Not proven: **the key passes through our Worker in transit** (HTTPS to Cloudflare, then
  to the provider) and is readable there while the request runs; it is protected by code and
  tests, not cryptographically. Cloudflare's own edge logs and analytics; browser extensions
  and the OS; Safari/WebKit; memory forensics of the open tab.

**GitHub settings to enable** (Settings → Code security): secret scanning and push
protection (free for this public repo); Dependabot alerts and security updates; private
vulnerability reporting; a branch rule on `master` requiring the `gitleaks` check.

## 13. Answer engine: a second HTML sink, untrusted maths, forged labels (Phase 12, v1.8.0, 2026-12-06)

- **New raw-HTML sink, inventoried.** `components/Markdown.tsx` MathSpan is the second
  `dangerouslySetInnerHTML` (after the grounding widget). Its only input is `lib/math.ts
  renderMath`: KaTeX with `output: 'mathml'`, `trust: false` (no `\href`, `\url`,
  `\includegraphics`, `\html*`), `throwOnError: false`, `strict: 'ignore'`, `maxExpand: 1000`,
  `maxSize: 10`; KaTeX's own `style` attributes stripped; then DOMPurify with the MathML profile,
  `FORBID_ATTR: ['style']`, annotation contents dropped. `htmlSinks.test.ts` pins the inventory
  (Markdown 1, QueryPanel 2), the options, and renders 9 hostile TeX payloads (javascript: links,
  `\htmlStyle`, `</math><img onerror>`, `<script>` inside `\text{}`) with no link, style, script
  or event attribute surviving.
- **Markdown is data, not HTML.** `lib/markdown.ts` parses to a tree rendered as React elements:
  raw HTML shows as text, images (`![](…)`) show as text and are never fetched, bare URLs stay text,
  links only for http(s) with `rel="noopener noreferrer nofollow"` and `target="_blank"` (opened on
  click only). Tests: `[x](javascript:…)`, `data:`, relative and protocol-relative links inert.
- **katex advisory.** GHSA-238p-pmpm-9mq7 (prototype pollution can bypass `trust`) covers
  ≤ 0.18.1; the approved dependency is pinned at 0.19.1 (released 2026-10-23). `npm audit` 0 / 0.
- **A PDF can't forge provenance.** Passage text is untrusted. Before any request,
  `neutralizePassage` rewrites tag-like strings (`<ai>` → `‹ai›`) and citation-like strings
  ("Doc 1, page 9" → "source 1, p. 9"); a fixture page with both is a unit test, including a model
  copying it verbatim (no AI run, no notes label). Labels are computed client-side against the
  pages actually sent; a citation to anything else demotes the paragraph.
- **Egress unchanged on the wire.** ≤ 5 passages × 2,000 characters, as v1.7. New body keys
  `allowGeneral`, `wholeUnit`, `verify` are settings (egress ledger categories: none). "Check book
  answers" (off by default) sends two extra requests with the question and the problem text only.
  Receipts now show passages, pages and characters per request.
- **Canaries.** Worker: 210 canary tests (6 new for the flag paths on every provider, streamed and
  not), 0 leaks. Client: `e2e/step-k-key-canary.cjs` re-run in Chromium and Firefox against the
  v1.8 build: 0 findings. CSP unchanged (`git diff 6158529 -- public/_headers` empty); production
  headers + streamed maths: 0 inline style attributes, 0 CSP console errors. gitleaks clean.

## Summary

| # | Area | Verdict | Action |
|---|---|---|---|
| 1.1 | `searchEntryPointHtml` unsanitized `dangerouslySetInnerHTML` | **GAP FOUND — FIXED** | DOMPurify + length cap + tests, live corroborated via Discord alert inspection; pending commit |
| 1 (rest) | Provider/shared/Discord key handling | PASS | none |
| 2 | Docs-vs-code trust boundary claims (7 checked) | PASS | none (one non-security functional observation noted, not a finding) |
| 3 | Rate-limiting & abuse surface | PASS | live burst test run (§3) — trip confirmed at ~150-200x latency difference, no provider call once tripped |
| 4 | Dependency/supply-chain | **GAP FOUND — FIXED** (`pdfjs-dist` 6.1.200 → 6.2.108) | upgraded, full test suite green, live-verified end to end with a real PDF including diagram detection; 6 other findings triaged not-reachable |
| 5 | CORS & origin validation | PASS | none |
| 6 | Client-supplied data reaching a provider without revalidation | PASS | none |
| 7 | Content-Security-Policy & security headers (Step C) | **ENFORCED — PASS, with listed gaps** | production `8c992a01`; ORT bytes not integrity-checked, Safari unverified, Firefox worker reports unobservable, no production violation collection |
| 10 | KV fail-open, shared-tier breaker, retry timing (Phase 3c, Worker `06d7917b`) | **PASS, with listed gaps** | KV errors allow; per-isolate fallback limiter is weak (a floor, not a quota); breaker can't be extended by spam; hints are numbers only; Durable Objects are the exact fix |
| 9 | Shared tier region restriction (EEA/CH/UK, Gemini terms) | **PASS, with listed gaps** | Worker `6beeb4b6`: 403 `region_restricted` before KV/provider, no logging of country/IP; can't see through VPNs/proxies, trusts geo-IP, fails open on missing/`XX`/`T1` |
| 8 | Egress ledger visibility, chat history at rest (Phase 1, 2a, 2b, 2c) | **PASS, with listed gaps** | Worker echo live (`483afdc9`); history + Receipts UI in production (`785e99d2`, rollback `8c992a01`); every observed request reconciled to a ledger row on Chromium and Firefox; one real CORS preflight observed (CDP, Chromium) and paired with its POST, not recorded in the ledger by design; navigations/WebRTC outside CSP; history plaintext at rest; Safari unverified |
| 11 | Public-repo history scan, privacy page facts, Anthropic (Phase 6, v1.0.1) | **PASS** | no secret in any commit; 3 privacy-page claims corrected + drift-tested; Anthropic BYOK verified live; HSTS low priority (`.dev` preload, unverified) |
| 12 | Key safety (Phase 10, v1.6.0) | **2 GAPS FOUND — FIXED; PASS, with listed limits** | Worker canaries on every path (log/alert leak of non-key-shaped keys and pasted-key model ids fixed); invocation logs off; client canaries in Chromium/Firefox/production, 0 hits on 32-33 surfaces; key input uncontrolled + cleared on provider change; sinks hardened, CSP unchanged; gitleaks CI + hook, history clean; 0 advisories; key readable by the Worker in transit (not cryptographic) |

**Status (v1.6.0, 2026-12-06): every gap found in §§1-12 is fixed; the rest carry listed
limits.** Milestone 15's two gaps (1.1, 4) were fixed in `9ace2ff`. Phase 10's fixes are in
`2ea67ae` and `8ad2ef6` and live in production: the Worker log/alert leaks of non-key-shaped
keys and of pasted-key model ids, the key input's mirrored `value` attribute, and the key
carried over to the next provider. That is Worker `3498c96b`, Pages `90f64b8a`, re-checked
with a fake key against production. `npm audit` reports 0 for both packages, and the gitleaks
CI check passes on the full history. Open by design or outside this repo: the BYOK key is
readable by the Worker in transit (protected by code and tests, not cryptographically); what
Cloudflare's edge and analytics keep is unverified; Safari/WebKit is unverified; GitHub secret
scanning and push protection await the owner (§12); Trusted Types is a CSP change awaiting a
decision.

## 14. Smaller surface (v2.0.0, 2026-12-14)

- **Web search is gone**, client and Worker: `enableWebSearch`, the `google_search` tool, the
  Search Suggestions widget, its sanitizer and the web-source links. §1.1, the `enableWebSearch`
  rows in §2 and §6 and the widget flow in §12 describe code that no longer exists.
- **One raw-HTML sink is left:** the maths in `components/Markdown.tsx` (KaTeX MathML, then
  DOMPurify). `htmlSinks.test.ts` fails the build on a second. It also renders every hostile HTML
  payload from §12 as answer text and finds no element made from it.
- **Check book answers is gone**: no request is made that the user didn't ask for.
- **No page image goes with a question.** The Worker keeps its `image` field, validation and size
  cap (shared tier only, rejected for own keys), unused by the client, for a later version that
  asks first.
