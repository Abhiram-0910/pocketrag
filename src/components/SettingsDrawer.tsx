import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowSquareOut, X } from '@phosphor-icons/react'
import { deleteAllStoredFiles, MAX_STORED_BYTES } from '../lib/fileStore'
import { getKeepPdf, setKeepPdf } from '../lib/keepPdfSetting'
import { APP_VERSION } from '../lib/featureFlags'
import { PROVIDER_LABELS } from '../lib/models'
import { REPO_URL } from '../lib/privacyFacts'
import { formatBytes } from '../lib/receipts'
import { useChatStore } from '../store/chatStore'
import { useDocumentStore } from '../store/documentStore'
import { useUiStore } from '../store/uiStore'
import { DataControls } from './ConversationList'
import { BACKEND_LABEL } from '../lib/labels'
import { classifyWebgpuFallback } from '../lib/errorTaxonomy'
import { SessionReceipts } from './Receipts'
import { receiptSummary } from '../lib/receipts'
import type { AskFlow } from './useAskFlow'
import { IconButton } from './ui/Button'
import { InfoTip } from './ui/InfoTip'
import { Switch } from './ui/Switch'

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-b border-line px-5 py-5 last:border-b-0">
      <h3 id={id} className="mb-2 text-sm font-semibold text-fg">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** v1.5: keep each PDF in this browser's storage (never uploaded), so pages draw after a reload. */
function KeepPdfSetting() {
  const [keep, setKeep] = useState(getKeepPdf)
  const kept = useDocumentStore((s) => s.documents.reduce((sum, d) => sum + (d.pdf?.kept ? d.pdf.bytes : 0), 0))
  return (
    <Switch
      data-keep-pdf
      checked={keep}
      label="Keep PDFs on this device"
      status={kept > 0 ? `${formatBytes(kept)} kept in this browser` : 'Nothing kept yet'}
      info={
        <span data-keep-pdf-disclosure>
          Kept only in this browser&apos;s storage, never uploaded, so figures and highlights work after a reload. Up to{' '}
          {MAX_STORED_BYTES / 1024 / 1024} MB per file. Turning this off removes the kept copies.
        </span>
      }
      onChange={(on) => {
        setKeep(on)
        setKeepPdf(on)
        if (!on) {
          void deleteAllStoredFiles()
            .then(() => {
              const { documents: docs, updateDocument } = useDocumentStore.getState()
              for (const d of docs) if (d.source === 'document' && d.pdf) updateDocument(d.id, { pdf: { kept: false, reason: 'off' } })
            })
            .catch(() => {})
        }
      }}
    />
  )
}

/** Every receipt of the open conversation, in order. */
function ReceiptsHistory({ f }: { f: AskFlow }) {
  const turns = f.path
  return (
    <div className="mt-3">
      <div className="flex items-center gap-1 text-sm font-medium text-fg">
        Receipts for this chat
        <InfoTip label="About receipts">
          Every answer has a receipt of exactly what left your browser for it: which server, how many passages and characters. Open one from the
          Receipt button under the answer.
        </InfoTip>
      </div>
      {turns.length === 0 ? (
        <p className="mt-1 text-xs text-muted">No questions in this chat yet.</p>
      ) : (
        <ol className="mt-1 divide-y divide-line rounded-sm border border-line" data-receipts-history>
          {turns.map((t) => (
            <li key={t.id} className="flex items-baseline gap-3 px-2.5 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate text-fg">{t.question}</span>
              <span className="shrink-0 tabular-nums text-muted">
                {t.egress.length === 0 ? 'Nothing sent' : receiptSummary(t.egress)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/**
 * Settings: Privacy, Answers, Your API key, About. A modal <dialog> drawer that stays mounted
 * while closed — the API key lives only in ByokPanel's local state, so unmounting would lose it.
 */
export function SettingsDrawer({ f, byok }: { f: AskFlow; byok: ReactNode }) {
  const open = useUiStore((s) => s.settingsOpen)
  const setOpen = useUiStore((s) => s.setSettingsOpen)
  const backend = useDocumentStore((s) => s.backend)
  const backendDetail = useDocumentStore((s) => s.backendDetail)
  const storage = useChatStore((s) => s.storage)
  const ref = useRef<HTMLDialogElement>(null)
  // A layout effect, so a caller that opens Settings inside flushSync (a failure banner's "Check
  // your key") can move focus into the open dialog right after.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  const model =
    f.keyConfig?.keySource === 'own'
      ? `${f.keyConfig.model} (${PROVIDER_LABELS[f.keyConfig.provider]}, your key)`
      : f.keyConfig === null
        ? 'Not chosen yet: finish setting up your key below'
        : 'Auto: PocketRAG’s shared Gemini model'

  return (
    <dialog
      ref={ref}
      onClose={() => setOpen(false)}
      aria-labelledby="settings-title"
      data-settings
      className="m-0 ml-auto h-dvh max-h-dvh w-[440px] max-w-full border-l border-line bg-canvas p-0 text-fg shadow-xl backdrop:bg-black/30"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-canvas px-5 py-3">
        <h2 id="settings-title" className="text-base font-semibold">
          Settings
        </h2>
        <IconButton label="Close settings" onClick={() => setOpen(false)}>
          <X className="size-4" aria-hidden="true" />
        </IconButton>
      </div>

      <Section id="settings-privacy" title="Privacy">
        <Switch
          data-device-only-toggle
          checked={f.deviceOnly}
          onChange={f.toggleDeviceOnly}
          label="This device only"
          info="Questions search your documents here and show the best passages. No model is asked and nothing is sent."
        />
        <KeepPdfSetting />
        <ReceiptsHistory f={f} />
        <SessionReceipts />
        <div className="mt-4">
          <DataControls />
        </div>
      </Section>

      <Section id="settings-answers" title="Answers">
        <Switch
          data-ai-fill-toggle
          checked={f.aiFill}
          onChange={f.toggleAiFill}
          label="Let AI fill gaps"
          info="On: when your notes don’t cover something, the model answers from general knowledge and that part is labelled AI. Off: answers use only your notes; if they don’t cover the question, it says nothing was found."

        />
        <div className="py-2">
          <div className="flex items-center gap-1 text-sm font-medium text-fg">
            Model
            <InfoTip label="About the model">
              Without your own key, answers come from PocketRAG’s shared Gemini model; the server picks it. With your own key, you confirm a model once in
              Your API key below.
            </InfoTip>
          </div>
          <p className="text-xs text-muted" data-model-line>
            {model}
          </p>
        </div>
      </Section>

      <Section id="settings-key" title="Your API key">
        {byok}
      </Section>

      <Section id="settings-about" title="About">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted">Version</dt>
          <dd className="tabular-nums">{APP_VERSION}</dd>
          <dt className="text-muted">Search runs on</dt>
          <dd className="flex items-center gap-1">
            {backend ? BACKEND_LABEL[backend] : 'Not loaded yet'}
            {(backend === 'wasm-unavailable' || backend === 'wasm-failed') && (
              <InfoTip label="About the WASM backend" side="top" align="end">
                <span data-webgpu-fallback>{classifyWebgpuFallback(backend, backendDetail ?? '').message}</span>
              </InfoTip>
            )}
          </dd>
          <dt className="text-muted">History storage</dt>
          <dd>{storage === 'ok' ? 'This browser' : 'Unavailable'}</dd>
        </dl>
        <ul className="mt-3 space-y-1 text-sm">
          <li>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                window.location.hash = 'privacy'
              }}
              className="cursor-pointer text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              Privacy and terms
            </button>
          </li>
          <li>
            <a
              href={REPO_URL}
              rel="noopener noreferrer"
              target="_blank"
              className="inline-flex items-center gap-1 text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              Source on GitHub
              <ArrowSquareOut className="size-3.5" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </Section>
    </dialog>
  )
}
