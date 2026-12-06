import { isDiagramLikely } from '../lib/diagramHeuristic'
import { unitPages } from '../lib/pageStructure'
import { UnitText } from './UnitView'
import { CitationDialog } from './CitationDialog'
import type { AskFlow } from './useAskFlow'

/** The leaf's Sources list. */
export function SourceList({ f }: { f: AskFlow }) {
  return (
    <>
        {f.leafSources && f.leafSources.chunks.length > 0 && (
          <details className="mt-4" open={f.leaf?.status !== 'answered'}>
            <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-300">
              Sources ({f.leafSources.chunks.length})
            </summary>
            <ul className="mt-3 space-y-3">
              {f.leafSources.chunks.map(({ chunk, score }) => {
                const unit = f.leafUnits?.hits.find((h) => h.chunk.id === chunk.id)?.unit
                if (unit) {
                  return (
                    <li
                      key={chunk.id}
                      data-source-unit={unit.id}
                      className="rounded border border-slate-200 p-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-300"
                    >
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-700 dark:text-slate-300">{f.titleFor(unit.documentId)}</span> ·{' '}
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
                      title={f.sourceFor(chunk.documentId) === 'note' ? 'From the Notes tab — OCR extracted' : 'From the Documents tab — local only'}
                    >
                      {f.sourceFor(chunk.documentId) === 'note' ? '📝' : '📄'}
                    </span>{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-300">{f.titleFor(chunk.documentId)}</span> ·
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
        {f.leafSources && f.leafSources.chunks.length === 0 && f.leaf?.citations.length === 0 && (
          <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">No chunks found.</p>
        )}
        {f.leafSources && !f.leafSources.complete && (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Some sources for this answer came from a document that has since been deleted.
          </p>
        )}


    </>
  )
}

/** The cited page, from the user's own file, with the cited passages highlighted. */
export function SourcePanel({ f }: { f: AskFlow }) {
  return (
    <>
        {f.citeTarget && (
          <CitationDialog
            target={f.citeTarget}
            fileName={f.titleFor(f.citeTarget.documentId)}
            note={f.sourceFor(f.citeTarget.documentId) === 'note'}
            onClose={() => f.setCiteTarget(null)}
          />
        )}
    </>
  )
}
