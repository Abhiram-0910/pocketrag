import { setAiFill, setVerifyBook } from '../lib/answerSettings'
import { setDeviceOnly } from '../lib/deviceOnlySetting'
import type { AskFlow } from './useAskFlow'
import { Button } from './ui/Button'

/** "This device only". */
export function DeviceOnlySetting({ f }: { f: AskFlow }) {
  return (
    <>
        {/* v1.5: "This device only" — prominent, above everything that would send data. */}
        <label
          data-device-only-toggle
          className={`mb-3 flex cursor-pointer items-start gap-3 rounded border p-3 text-sm ${
            f.deviceOnly
              ? 'border-emerald-400 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100'
              : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
          }`}
        >
          <input
            type="checkbox"
            role="switch"
            checked={f.deviceOnly}
            onChange={(e) => {
              f.setDeviceOnlyState(e.target.checked)
              setDeviceOnly(e.target.checked)
            }}
            className="mt-0.5 size-4 cursor-pointer"
          />
          <span>
            <span className="block font-medium">This device only</span>
            <span className="block text-xs">
              {f.deviceOnly
                ? 'On: questions search your documents here and show the best passages. No model is asked and nothing is sent.'
                : 'Search and show passages without asking a model. Nothing is sent.'}
            </span>
          </span>
        </label>
    </>
  )
}

/** "Let AI fill gaps" and "Check book answers". */
export function AnswerSettings({ f }: { f: AskFlow }) {
  return (
    <>
        {/* v1.8 (Settings in Phase 13): answer beyond your notes, labelled AI; check book answers. */}
        {!f.deviceOnly && (
          <div className="mb-3 flex flex-col gap-2 text-sm text-slate-700 dark:text-slate-300">
            <label data-ai-fill-toggle className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                role="switch"
                checked={f.aiFill}
                onChange={(e) => {
                  f.setAiFillState(e.target.checked)
                  setAiFill(e.target.checked)
                }}
                className="mt-0.5 size-4 cursor-pointer"
              />
              <span>
                <span className="block font-medium">Let AI fill gaps</span>
                <span className="block text-xs text-slate-600 dark:text-slate-400">
                  {f.aiFill
                    ? 'On: when your notes don\u2019t cover something, the model answers from general knowledge and that part is labelled AI.'
                    : 'Off: answers use only your notes; if they don\u2019t cover the question, it says nothing was found.'}
                </span>
              </span>
            </label>
            <label data-verify-toggle className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                role="switch"
                checked={f.verifyBook}
                onChange={(e) => {
                  f.setVerifyBookState(e.target.checked)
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
    </>
  )
}

/** Scope, Export as PDF and New conversation. */
export function ThreadToolbar({ f }: { f: AskFlow }) {
  return (
    <>
        {f.hasReadyDoc && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex overflow-hidden rounded border border-slate-200 text-xs dark:border-slate-700">
              {(['document', 'all'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => f.setScope(option)}
                  className={`min-h-11 cursor-pointer px-3 py-1.5 transition-colors duration-150 ${
                    f.scope === option
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  {option === 'document' ? 'This document' : 'All documents'}
                </button>
              ))}
            </div>
            {f.path.length > 0 && (
              <div className="flex gap-2">
                <Button variant="secondary" onClick={f.handleExportPdf}>
                  Export as PDF
                </Button>
                <Button variant="secondary" onClick={f.handleNewConversation}>
                  New conversation
                </Button>
              </div>
            )}
          </div>
        )}
    </>
  )
}

/** The page-image and web-search opt-ins. */
export function AttachmentSettings({ f }: { f: AskFlow }) {
  return (
    <>
        {f.hasReadyDoc && !f.deviceOnly && f.keyConfig?.keySource === 'shared' && (
          <label className="mb-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={f.diagramImagesEnabled}
              onChange={(e) => f.handleToggleDiagramImages(e.target.checked)}
              className="h-4 w-4 cursor-pointer"
            />
            Send a page image when a matched chunk looks like it has a diagram
          </label>
        )}
        {f.hasReadyDoc && !f.deviceOnly && f.isGeminiEffective && (
          <label className="mb-2 flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={f.webSearchEnabled}
              onChange={(e) => f.handleToggleWebSearch(e.target.checked)}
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
    </>
  )
}
