# PocketRAG

**Chat with your PDFs without uploading them.** PocketRAG reads, indexes and searches
your documents entirely in your browser, then sends your question and a few
matching passages to an AI model to compose a cited answer. Every answer comes with a
**Receipt**: each request that carried your data, where it went, what it carried and how
big it was, so you can check exactly what left your device instead of trusting a promise.
Use the free shared tier (Google Gemini) or bring your own key for Gemini, OpenAI,
Claude, Grok or OpenRouter.

**Live:** https://pocketrag.pages.dev · API: https://pocketrag-answer.abhiram-dev.workers.dev ·
[Privacy and terms](https://pocketrag.pages.dev/#privacy)

On the free shared tier, Google uses what's sent and the answers to provide, improve and
develop its products and machine-learning technologies, and human reviewers may read
them ([Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms), "Unpaid
Services"). Use your own paid key to avoid that. The free shared tier isn't available in
the EEA, Switzerland or the UK (Google's terms); bring your own key there.

What an answer sends: your question, up to 5 passages from your documents (at most 10,000
characters of their text in all: usually the matching section or question, plus its worked
solution when the book has one), up to 3 earlier questions and answers, random document IDs (never file names), and, only if you turn on
diagram images (off by default, free tier only), an image of the best-matching page when it
has a picture or mentions a chart or diagram. It goes through PocketRAG's Cloudflare Worker to Google Gemini, or to
your own provider with your own key. The one exception to "files stay in the browser" is
the **Notes tab**: handwritten or scanned files are sent whole to Gemini for OCR, after a
consent prompt for every file. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full
privacy model.

**This device only:** switch it on and nothing is sent at all. Questions are searched in
your browser and you get the passage quoted from your notes and the best-matching passages,
with no model call. The app refuses every request to its server while it's on (enforced in
`src/lib/egress.ts` and tested), and each answer's Receipt reads "Nothing sent".

## What it does

1. Drop in a PDF, or a photo/PDF of handwritten or scanned notes.
2. Ask a question, in English or another language (search is multilingual; measured on
   English, Hindi and Spanish).
3. Get a grounded answer, with citations back to the source document and page. Click a
   citation to see that page with the passage highlighted; a figure next to the cited text
   is shown cut from your own page.

PDF parsing, chunking, embedding, and retrieval on the Documents tab all run
client-side (WebGPU with a WASM fallback) — the answer request (your question, a few
retrieved passages, recent conversation turns) is the only request on that path that
carries your content. The first visit also downloads the embedding and reranking
models from Hugging Face and the ONNX runtime from jsDelivr; those carry nothing from
your documents but see your IP address. Two disclosed exceptions to "nothing leaves the browser": Notes-tab OCR
(above) and an opt-in toggle that sends a page image for diagram-aware questions,
default off — see Features below for both.

### Versions of a question

| 360 px | 1280 px |
| --- | --- |
| ![Branching at 360px: a question with a "‹ 2/2 ›" version navigator, Edit question and Regenerate answer](docs/screenshots/branching-360.png) | ![Branching at 1280px: the conversation with an earlier turn's versions and the current answer](docs/screenshots/branching-1280.png) |

### Figures and click-to-verify

| 360 px | 1280 px |
| --- | --- |
| ![An answer at 360px with the water-cycle diagram cut from page 2 of the user's PDF](docs/screenshots/figure-360.jpg) | ![The same answer card at 1280px, with the figure, its caption and "Cut from your own file in this browser; nothing was sent."](docs/screenshots/figure-1280.jpg) |
| ![The citation dialog at 360px: page 1 with the cited passage highlighted, and the passage text below](docs/screenshots/verify-360.jpg) | ![The citation dialog at 1280px: "Doc 1, page 1" with the cited passage highlighted in yellow](docs/screenshots/verify-1280.jpg) |

## How answers are grounded

1. **Search runs in your browser.** Each passage is embedded with `multilingual-e5-small`
   (about 100 languages). A question is matched by meaning (embeddings) and by words
   (BM25, which reads any script), the two rankings are fused, and English questions are
   reranked by a small cross-encoder. That reranker is English-only, and on Hindi it made
   results worse, so other languages skip it.
2. **Your own question, word for word.** If a top passage holds your question almost
   exactly, numbers included, the app shows **"From your notes (page N)"** with the
   source's own solution, quoted as written and expanded to the whole page so it isn't
   cut off. No model is involved; the check is a fixed rule (word overlap weighted by
   rarity, plus a meaning-similarity floor).
3. **Same method, different numbers.** If the wording matches a worked example but your
   numbers differ, the answer request tells the model to use that example's method, steps
   and notation with your values, show every step, name the steps it followed, never switch
   method, and say so if your notes have no such method. The example is shown next to the
   answer with **"Check the arithmetic: the model can make calculation mistakes."** The
   app never claims the new numbers are exact.
4. **Everything else** is a normal grounded answer: only from the passages, cited as
   `(Doc N, page M)`, with a warning when the citations don't check out. Answers come in
   the question's language; quotes stay in the source's language.

**Measured, with limits.** `npm run eval` runs the app's own chunker, search and models over
generated fixture PDFs (our own text: maths worked examples, a finance table, biology
notes, Hindi and Spanish notes, one scanned page) and reports retrieval recall@1/3/5 and
MRR per language. Moving to v1.1 changed recall@1 for "this document" searches from 91.2% to
100% in English (34 questions), 41.2% to 64.7% in Hindi (17) and 94.4% to 100% in Spanish
(18); recall@3 is now 100% for all three. These are small, hand-written fixture sets and
measure retrieval only, not answer quality. They are not an accuracy figure. English
questions about Hindi or Spanish notes got worse (5 questions; see Known limitations).
Results: `eval/results/`; method and caveats: `eval/retrieval.eval.ts`.

## Stack

- **Frontend:** React + Vite + TypeScript + Tailwind CSS v4 + Zustand
- **In-browser ML:** `@huggingface/transformers` (`multilingual-e5-small` embeddings,
  an English cross-encoder reranker, both pinned to Hugging Face commits), `pdf.js` (PDF
  parsing), a client-side BM25 + cosine hybrid retriever
- **Storage:** IndexedDB (documents, chunks, embeddings, and chat history in plain
  text; web-grounded answers are never stored — never source bytes for OCR'd notes, see
  [ARCHITECTURE.md](./ARCHITECTURE.md))
- **Answer composition:** Cloudflare Worker (TypeScript) — shared-tier Gemini by
  default, or bring your own API key
- **Deployment:** Cloudflare Pages (frontend) + Cloudflare Workers (API), both live,
  continuously deployed — no separate build/install artifact to hand off

## Features

**Fully proven** (live-verified end-to-end against production, repeatedly, across the
Milestone 16 retest):
- Shared-tier Gemini answers, with citation-level groundedness checking
- Bring-your-own-key for **Gemini**, **OpenAI** and **Anthropic** — live model-list
  fetch, real grounded answers (Anthropic verified on production in v1.0.1)
- Hybrid retrieval (BM25 + embeddings via Reciprocal Rank Fusion) with cross-encoder
  reranking
- Multi-document library: bulk upload, per-document and cross-document retrieval,
  restore-on-reload, delete
- Multi-turn conversations with frozen `Doc N` citation labels and retrieval-query
  blending for follow-up questions
- Handwritten/scanned notes (photos and PDFs) via OCR, with per-file upload consent
- Diagram-aware Q&A — opt-in: sends the best-matching passage's page as an image when
  that page has a picture or the passage mentions a figure, chart or table
- Figures from your own pages: when an answer cites a page with a figure next to the cited
  text (or the diagram hint fires), the figure is cut from your PDF and shown in the answer
  card as it appears, at most two per answer. Found from the PDF's own drawing commands
  (images and drawn shapes), with no model and no network; if a figure can't be isolated,
  the whole page is shown, labelled "figure not isolated". Scanned pages and notes are shown
  whole. Included in the PDF export
- Click-to-verify: a citation such as "(Doc 1, page 3)" opens that page with the cited
  passage highlighted, from pdf.js's text positions. Drawn in your browser; nothing is sent
- **Maths read as written (v1.5):** text is rebuilt from pdf.js's item positions before
  it's indexed. Superscripts and subscripts become `^` and `_` (`(1.08)^3`, `C_6H_12O_6`),
  a stacked fraction with a drawn bar becomes `(num)/(den)`, and split ligatures are
  rejoined ("pro fi t" → "profit"). Measured on the fixtures with a character-level
  fidelity metric: maths notes 97.7% → 99.9%, maths-heavy notes 93.0% → 99.7%, no
  fixture worse. Documents from before v1.5 are re-read once, from the PDF, the first time
  it's available ("Re-reading the PDF")
- **Type maths the way you like (v1.5.1):** search compares one normalized form on both
  sides, so a question typed as `x^2`, `x²`, `r/100`, `½`, `2*3` or `2 x 3` finds notes
  rebuilt as `x^2`, `(r)/(100)`, `1/2` or `2 × 3`. The quoted passage still shows the notes
  as written. Documents indexed before v1.5.1 are re-indexed once from their stored text
  ("Updating search index")
- **The page beside the quote (v1.5):** "From your notes" shows the page region the passage
  comes from, drawn in your browser from your PDF, next to the quoted text
- **Your PDF kept on this device (v1.5):** the original file is stored in this browser
  (IndexedDB, up to 50 MB per file, on by default), so figures, highlights and page regions
  work after a reload without choosing the file again. Switch it off for all files, or
  "Don't keep" one; deleting a document or everything removes it. If the browser is out of
  space, the row says so and you choose the file again after a reload, as before. Nothing
  about it touches the network
- **This device only (v1.5):** retrieval, the quoted passage and the top passages, with no
  model call and nothing sent; the Receipt reads "Nothing sent"
- **One page with OCR (v1.5):** a PDF page that reads poorly (almost no text, or lost
  characters) can be read with OCR, one page at a time, after a consent prompt that says the
  page image goes to Gemini. Listed under This session as "Page read with OCR"
- **First-run download notice (v1.5):** before the first model download, the app says how
  big it is (about 159 MB once, plus about 16.5 MB for the reranker on the first English
  question). Not shown once the model is cached
- Export a conversation as a PDF
- Receipts: every answer lists each request that carried your data — where it went,
  what it carried (question, passage and turn counts, never the text itself), its size
  and outcome, retries included — saved with the answer; a "This session" list covers
  model downloads, OCR uploads and model-list checks (see [Receipts](#receipts) below)
- Streaming answers (Gemini on the free tier or your own key, OpenAI, Anthropic): text
  appears as it's written, with a Stop button. A stopped answer stays marked "Stopped" and
  is never treated as complete. Grok and OpenRouter answers arrive in one piece, and the
  app says so. Web-search answers are never streamed
- Edit, regenerate and branch: edit any earlier question or regenerate an answer, and each
  becomes a new version of that turn, with a fresh search. Step between versions with
  "‹ 1/2 ›"; the version you're on is what's sent as context, and it's kept across reloads
  (see the screenshots below)
- Chat history: conversations saved in this browser and reopened on reload; delete one,
  all history, or everything (documents + history). Web-grounded answers are never
  stored
- Automatic model picker for your own key: PocketRAG reads the models your key can use
  and proposes one, with higher/lower steps (see [below](#bring-your-own-key-the-model-picker))
- Plain-language error handling (rate limits, invalid keys, network failures, a blocked
  model download with a retry) and Discord alerting on provider failures
- Rate-limit countdowns: when the free tier is busy, the answer shows when you can try
  again and the button waits for it, from the server's own numbers, never a guess
- Region notice: the free shared tier refuses the EEA, Switzerland and the UK (Google's
  terms) with a plain message pointing to your own key
- [Privacy and terms](https://pocketrag.pages.dev/#privacy) page, drift-tested against
  the code (storage keys, destinations, region list, providers)
- Light/dark mode (OS preference), responsive down to mobile

**Experimental** — shipped, but the success path isn't independently verifiable yet,
so treat these as best-effort, not proven:
- Bring-your-own-key for **Grok and OpenRouter** — fully implemented
  (same trust model as Gemini/OpenAI: key never persisted, request-scoped only), and
  their *failure* paths are live-verified (a bad key correctly produces a sanitized
  error, no key leak). Their *success* path — a real working answer — has no test key
  available yet to confirm.
- Web search grounding (Gemini's native "Grounding with Google Search," BYOK-Gemini
  only) — everything except the actual successful search call is live-verified
  (gating, UI, negative paths). The success call has consistently hit a free-tier
  Google Cloud quota limit (`429 RESOURCE_EXHAUSTED`) across every attempt so far;
  believed to require a billing-linked project to unlock.

## Bring your own key: the model picker

Choose a provider, paste your key, press **Find a model**. PocketRAG asks the provider
which models your key can use, ranks them, and proposes one: "We'll use … (Balanced) ·
Recommended". **Use a higher model** / **Use a lower model** step one rung at a time and
each step needs confirming again; the question box stays disabled until you confirm.
No model list is shown. The key and the chosen model stay in memory only.

- **How it ranks.** By model family and version, never by a hardcoded list
  (`src/lib/modelLadder.ts`): Gemini flash-lite < flash < pro, Claude haiku < sonnet <
  opus, OpenAI gpt-* nano < mini < full, Grok mini < full. Within a family it takes the
  newest version, stable over preview, the plain alias over a dated snapshot. A newer
  model in a known family is picked up with no code change; ids it doesn't recognise
  (other families, image/audio/embedding models, OpenAI's o-series) are left out.
- **"Recommended"** is the middle (Balanced) rung: a sensible default for answering
  questions over short passages. It isn't a claim that it's the best model.
- **What it can't know.** Prices, how capable a model is, and whether your account can
  actually use a listed model. Higher models usually cost more per question; check your
  provider's pricing.
- **When it can't help.** If nothing on the list qualifies, or the provider rejects a
  model when you ask a question, you can step down a rung (the picker reopens one rung
  lower, waiting for your confirmation) or type a model ID under **Enter a model ID
  yourself**. OpenRouter always uses `openrouter/auto`, which lets OpenRouter pick the
  model per question, so it has no higher/lower steps.

| 360 px | 1280 px |
| --- | --- |
| ![The model picker proposing gpt-5-mini (Balanced, Recommended) with Use this model, higher and lower buttons, at 360px](docs/screenshots/byok-model-proposal-360.png) | ![The same proposal at 1280px](docs/screenshots/byok-model-proposal-1280.png) |

The screenshots use a mocked model list.

## Receipts

Every answer has a **Receipt**: one row per request that carried your data for it,
retries included. Each row shows where the request went, what it carried, its size and
its outcome. The **This session** list covers everything else the page fetched: model
and runtime downloads, OCR uploads, model-list checks.

| A failed request and its retry | The limits, on a phone |
|---|---|
| ![Receipt with a failed request (502) and a successful retry, each sent to PocketRAG's server and then to Gemini](docs/screenshots/receipt-failed-then-retried.png) | ![Receipt at 360px with the "What this doesn't show" section open](docs/screenshots/receipt-limits-mobile.png) |

| This session: downloads, grouped | A restored web-grounded answer |
|---|---|
| ![This session list grouped by purpose and host: search model, AI runtime, reranking model](docs/screenshots/this-session.png) | ![A restored web-grounded turn: the answer isn't kept, its Receipt is](docs/screenshots/restored-not-retained-mobile.png) |

The screenshots come from a local build with PocketRAG's server mocked: it failed the first
answer on purpose. The model downloads in them are real.

### Check a receipt yourself

You don't have to take the Receipt's word for it. Your browser's developer tools show
the same requests.

1. Open https://pocketrag.pages.dev, open DevTools (F12) → **Network**, and tick
   **Preserve log**.
2. Add a PDF and ask a question. Expand the answer's **Receipt**.
3. In Network, find the `POST` to `pocketrag-answer.abhiram-dev.workers.dev/answer`.
   Compare it with the Receipt row:
   - **To:** the request's host.
   - **Sent:** the **Payload** tab (Firefox: **Request**) shows the JSON body. `question` is your question,
     `chunks` are the passages (count them), `history` holds the earlier turns, and
     `image` appears only when a page image was sent. The document IDs inside `chunks`
     are random, not file names. With your own key, `apiKey` is in the body too.
   - **Size:** the body's byte count. It's the `Content-Length` request header
     (**Headers** → Request Headers). DevTools' Size column shows the *response*, not
     what you sent. Receipts use decimal units (1 kB = 1000 B).
   - **Status:** the response status, so a failed try shows as its own row.
4. You may also see an `OPTIONS` request to the same URL just before the `POST`. That's
   the browser's CORS preflight. It carries none of your data, so it is deliberately not
   a Receipt row (the Receipt says so under "What this doesn't show").
5. To see the security policy that limits where the page can send data, click the first
   request (the page itself; reload if it's gone) → **Headers** → Response Headers →
   `content-security-policy`. Its `connect-src` lists the only hosts this page's own
   requests can reach. From a terminal:
   `curl -sI https://pocketrag.pages.dev | grep -i content-security-policy`.

**The automated check.** `e2e/step-c-csp.cjs` runs 15 flows (upload, questions, the
diagram path, OCR, BYOK model list, reload, deletes) in a real browser. It then
reconciles every cross-origin request the browser made against the Receipt and This
session rows on the page, and checks that each model's downloads match their rows. It
passes on Chromium and Firefox with 0 unmatched requests. It needs Playwright installed
globally:

```bash
npm run build && npx wrangler pages dev dist --port 8788 --compatibility-date=2026-07-29 &
NODE_PATH=$(npm root -g) node e2e/step-c-csp.cjs                    # Chromium
BROWSER=firefox NODE_PATH=$(npm root -g) node e2e/step-c-csp.cjs    # Firefox
```

PocketRAG's server is mocked in that test (no shared quota spent). The Hugging Face and
jsDelivr downloads are real.

**What this does not prove:**
- **"Then to"** (PocketRAG's server → Gemini or your provider) and the model name are the
  server's own report. Your browser can't see past that server.
- Size counts the request body only, not headers or preflights.
- Safari/WebKit is unverified.
- Links you click and the browser's own navigation aren't limited by the security policy
  and aren't listed. One fallback download the AI runtime can make on its own isn't
  listed either. See [SECURITY_REVIEW.md](./SECURITY_REVIEW.md) §8 for everything the
  ledger can't see and what limits it.

## Privacy and terms

[pocketrag.pages.dev/#privacy](https://pocketrag.pages.dev/#privacy), linked from the app
and landing footers: what's stored in your browser, what leaves it, what the server keeps
(per-IP daily counters, not hashed, expiring 24 hours after their last update; failure
logs without request bodies, kept up to 7 days; per-request invocation logs are off), how to
delete it, and short plain terms. Its lists are tested against the code,
so they fail the build's tests if they drift.

| 360 px | 1280 px |
| --- | --- |
| ![The privacy and terms page at 360px](docs/screenshots/privacy-360.png) | ![The privacy and terms page at 1280px](docs/screenshots/privacy-1280.png) |

## Security

What's checked, and how (details and per-path results in
[SECURITY_REVIEW.md](SECURITY_REVIEW.md) §12):

- **Your API key (bring your own key).** Kept in the tab's memory only. It is sent with
  each request to PocketRAG's server (a Cloudflare Worker) over HTTPS, which passes it to
  your provider in that provider's auth header and keeps it nowhere. That is enforced by
  code and tests, not cryptography: the server can read the key while the request runs.
  - Worker: `worker/src/canary.test.ts` sends fake keys through every route and refusal
    path against a provider mock that echoes the key back in every way it can, and checks
    console output, every outbound request (Discord alerts included), KV and the response.
    The key turns up only in the provider's auth header. Every log line and alert goes
    through one `redact()`.
  - Browser: `e2e/step-k-key-canary.cjs` types a fake key and runs every flow that touches
    it in Chromium and Firefox, then scans storage, IndexedDB, Cache Storage, cookies, the
    URL, the DOM, console, every request, Receipts, history, the PDF export and Web Worker
    messages. The key appears only in requests to the Worker. The key box is never written
    to the page's HTML, is ignored by password managers, and is cleared when you change
    provider.
- **Untrusted HTML.** The only HTML injected into the page is Gemini's search-suggestion
  widget, sanitized with DOMPurify (https-only links, no forms, frames or SVG) under a CSP
  with no `unsafe-inline`; web source links must be https. Hostile-payload tests cover each
  place untrusted text reaches the page (`src/lib/htmlSinks.test.ts`).
- **Server logs.** Cloudflare's per-request invocation logs are off; only the server's own
  key-free failure lines are kept, for up to 7 days.
- **Repo.** gitleaks scans the full history in CI and staged changes in a pre-commit hook
  (`git config core.hooksPath .githooks`). `npm audit` is clean for both packages.

Not covered: what Cloudflare's edge keeps, browser extensions, Safari.

## Known limitations

- **Safari/WebKit is unverified.** Tested on Chromium and Firefox only.
- **The Receipt can't see past PocketRAG's server.** "Then to" (the server's onward hop
  to Gemini or your provider) and the model name are the server's own report.
- **The free shared tier is rate-limited** (per IP per day, plus Google's own quota). When
  it's busy you get a countdown, or the raw matched passages, instead of an answer.
- **No free shared tier in the EEA, Switzerland or the UK.** Bring your own key there.
- Grok and OpenRouter answers are experimental: their failure paths are
  live-verified, a real successful answer isn't yet.
- Chat history is stored unencrypted in your browser.
- **Hindi (Devanagari) PDFs can lose vowel signs.** pdf.js drops text that some PDFs only
  carry as "actual text" (measured on Chromium-made PDFs; Poppler reads the same file
  correctly). Search still works, but less well: Hindi recall@1 is 64.7% on our PDF and
  100% on the same text extracted cleanly. For such files, the Notes tab (OCR) reads the
  page image instead.
- **Maths notation is reconstructed, not understood.** Scripts and stacked fractions with a
  drawn bar are rebuilt into `^`, `_` and `(num)/(den)`; a fraction without a bar (or one
  drawn as text), a radical's extent, matrices and anything rotated keep the plain reading.
  English recall@1 on the fixtures (44 questions): 100% in this-document scope, as before
  the rebuild; 95.5% across all documents (97.7% without the rebuild; v1.5.0 had 90.9%).
  The remaining miss is a question whose answer competes with a table that now reads
  "profit" correctly. Recall@5 is 100% everywhere.
- **Streaming and the citation check.** The check needs the whole answer, so a missing or
  wrong citation is flagged only when the stream ends. Cloudflare's free plan allows the
  server about 10 ms of CPU per request. A long streamed method-mode answer measured 27 ms
  in v1.5.0 and 13 ms in v1.5.1 (text now sent in 50 ms batches); Cloudflare let both
  finish. Most of what's left is the cost of code running for the first time on a fresh
  server instance. If an answer is ever cut off, it shows as a stopped partial answer.
- **Changed-number answers are calculated by the model.** The method comes from your
  notes; the arithmetic can still be wrong. Check it.
- **English questions about notes in another language work in one document, not across
  many.** Asking in English about Hindi or Spanish notes finds the right passage in the top 5
  every time when that document is selected (recall@5 100%, recall@1 20%), but 0% across all
  documents with the seven fixture documents loaded: English passages outrank them (5
  questions, v1.5.1 eval). Pick the document, or ask in the notes' language. The e5
  `query:`/`passage:` prefixes are applied on both sides; the reranker isn't the cause.
- **A scanned page in a PDF has no text** on the Documents tab. Use the Notes tab.
- **Highlights are for typed PDFs only.** A scanned page (one image covering the page) and
  notes (photos or scans read by OCR) are shown without a highlight, and the dialog says
  so. A multi-page scanned note shows its first page, because OCR'd notes have no page
  numbers.
- **Figures, highlights and page regions need the PDF.** It's kept on this device by
  default (up to 50 MB per file); without a kept copy (switched off, too large, or no space
  left) it asks you to choose the file again after a reload. Notes-tab files are never
  kept. Figure detection is a heuristic: a table's borders
  count as a figure, a figure made only of text isn't found, and a decorative image near
  the cited text can be shown.
- **First visit downloads about 159 MB** (search model 118.3 MB + tokenizer 17.1 MB + AI
  runtime 23.6 MB), plus about 16.5 MB for the reranker on the first English question.
  Documents saved before v1.1 are re-indexed once from their stored text ("Updating search
  index").
- **Memory: about 1 GB at peak.** Indexing a 50-page PDF peaks at about 0.75 GB in the tab
  (0.97 GB across Chromium's processes), measured with Chromium's own memory tracing; asking
  questions adds 0.05 to 0.15 GB (peaks 1.05 to 1.08 GB in all). The ranking model is
  released after every question (reloading it from the browser cache takes about 40 ms).


## Roadmap

Deferred, not started:
- Streaming for Grok and OpenRouter, and for web-search answers
- Toolchain bump (vitest, vite, wrangler)
- Durable Objects for the rate-limit counters and the breaker (exact instead of
  best-effort)
- Safari verification

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — codebase map, data flow, and the reasoning
  behind every non-obvious decision
- [SECURITY_REVIEW.md](./SECURITY_REVIEW.md) — the Milestone 15 security audit
- [TODO.md](./TODO.md) — project history and what's left
- [Privacy and terms](https://pocketrag.pages.dev/#privacy) — what's stored, what's
  sent, what the server keeps; source: `src/components/PrivacyPage.tsx`
