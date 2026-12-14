import type { ReactNode } from 'react'
import type { EgressRecord } from '../lib/egress'
import { contentsLabels, formatBytes, forwardedHost } from '../lib/receipts'
import { RERANK_DOWNLOAD_BYTES, SEARCH_DOWNLOAD_BYTES } from '../lib/downloadSize'
import { AI_LABEL } from '../lib/turnStatus'
import { Button } from './ui/Button'

// The three examples are one real session over eval/fixtures/figures-notes.pdf (this project's own sample
// notes), captured 2026-12-14: the page crop as the app drew it, one sentence of an AI-only
// answer word for word, and that answer's egress record, worded by the same code as a Receipt.
const EXAMPLE_FILE = 'figures-notes.pdf'
const EXAMPLE_AI_QUESTION = 'How does the light reaction differ from respiration in animals?'
const EXAMPLE_AI_TEXT =
  'In contrast, respiration in animals breaks down organic molecules (like glucose) to release stored chemical energy in the form of ATP to power cellular processes.'
const EXAMPLE_RECEIPT = {
  host: 'pocketrag-answer.abhiram-dev.workers.dev',
  via: 'worker',
  upstream: 'gemini',
  categories: ['question', 'passage-text', 'document-ids'],
  counts: { question: 1, 'passage-text': 3, 'document-ids': 1 },
  passageChars: 1781,
  passagePages: 2,
  bytesSent: 2254,
} satisfies Partial<EgressRecord>

function Proof({ title, text, children }: { title: string; text: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-line py-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-10">
      <div>
        <h2 className="text-lg font-semibold text-balance text-fg">{title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">{text}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  )
}

/** Shown once per browser (landingVisitSetting.ts). */
export function LandingPage({ onGetStarted }: { onGetStarted: () => void }) {
  return (
    <>
      <p className="text-sm font-semibold text-fg">PocketRAG</p>
      <h1 className="mt-10 max-w-[22ch] text-3xl font-semibold tracking-tight text-balance text-fg sm:text-4xl">
        Answers from your own PDFs, with the page they came from
      </h1>
      <p className="mt-4 max-w-[60ch] text-base leading-relaxed text-muted">
        PocketRAG reads and searches your documents in this browser. Ask a question and it shows the matching page first, then an answer
        that cites it.
      </p>
      <Button variant="primary" onClick={onGetStarted} className="mt-6">
        Open the app
      </Button>
      <p className="mt-2 text-xs text-muted">
        No account. The first PDF downloads the search model, about {formatBytes(SEARCH_DOWNLOAD_BYTES)}, once; the first English question adds
        about {formatBytes(RERANK_DOWNLOAD_BYTES)}.
      </p>

      <div className="mt-12">
        <Proof
          title="Your own page, not a paraphrase"
          text="The question, worked example or section that matches is cut from your PDF exactly as it looks there, with its figures and tables."
        >
          <figure className="overflow-hidden rounded-md border border-line">
            <img
              src="/landing-page-crop.webp"
              width={1073}
              height={609}
              alt="Part of a page of biology notes headed Photosynthesis: a paragraph, a labelled drawing of the light reactions, and its caption."
              className="block h-auto w-full"
            />
            <figcaption className="border-t border-line bg-surface px-3 py-2 text-xs text-muted">Photosynthesis · page 1 · {EXAMPLE_FILE}</figcaption>
          </figure>
        </Proof>

        <Proof
          title="AI-written text is always marked"
          text="Text your notes back up reads as plain text with its page citation. Anything the model added from its own knowledge carries a rule and a label. Or turn that off, and it answers from your notes or says nothing was found."
        >
          <figure className="rounded-md border border-line bg-surface p-4">
            <figcaption className="text-xs text-muted">Asked of {EXAMPLE_FILE}: “{EXAMPLE_AI_QUESTION}”</figcaption>
            <div className="mt-3 border-l border-line-strong pl-3">
              <p className="text-xs leading-none">
                <span className="inline-block rounded-sm border border-line-strong px-1.5 py-1 font-medium text-muted">{AI_LABEL}</span>
              </p>
              <p className="mt-3 text-[15px] leading-[1.6] text-fg">… {EXAMPLE_AI_TEXT}</p>
            </div>
          </figure>
        </Proof>

        <Proof
          title="Nothing uploaded unless you ask"
          text="Adding a PDF uploads nothing. Asking a question sends the question, up to 5 passages (at most 10,000 characters of your documents) and your last few questions and answers. Photos and scans need OCR, so those are sent, and you agree to each one first. Every answer has a Receipt of what left your browser."
        >
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-md border border-line bg-surface p-4 text-sm" data-landing-receipt>
            <dt className="text-muted">Sent</dt>
            <dd className="text-fg">{contentsLabels(EXAMPLE_RECEIPT).join(' · ')}</dd>
            <dt className="text-muted">Size</dt>
            <dd className="tabular-nums text-fg">{formatBytes(EXAMPLE_RECEIPT.bytesSent)}</dd>
            <dt className="text-muted">To</dt>
            <dd className="break-all text-fg">{EXAMPLE_RECEIPT.host}</dd>
            <dt className="text-muted">Then to</dt>
            <dd className="break-all text-fg">{forwardedHost(EXAMPLE_RECEIPT)}</dd>
          </dl>
          <p className="mt-2 text-xs text-muted">The Receipt of the answer above.</p>
        </Proof>

        <section className="border-t border-line py-8">
          <h2 className="text-lg font-semibold text-fg">Who it is for</h2>
          <div className="mt-3 grid gap-6 text-sm leading-relaxed text-muted md:grid-cols-2 md:gap-10">
            <p>
              <strong className="font-semibold text-fg">Students.</strong> Ask for a question or problem by its number and get it from your own notes or textbook,
              with the book&apos;s solution next to it when there is one.
            </p>
            <p data-landing-device-only>
              <strong className="font-semibold text-fg">Professionals.</strong> Find the clause, table or figure and the page it is on. For confidential documents, use
              “This device only”, which asks no model and sends nothing, or your own paid API key. On the free shared tier, Google uses what is sent to improve its
              products, and people may read it. That tier isn&apos;t offered in the EEA, Switzerland or the UK.
            </p>
          </div>
        </section>
      </div>
    </>
  )
}
