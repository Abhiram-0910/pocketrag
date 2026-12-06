import { useEffect, useState, useSyncExternalStore } from 'react'
import type { UnitRecord } from '../lib/db'
import { unitPageName, unitPages } from '../lib/pageStructure'
import { renderRegions } from '../lib/pageView'
import { getSessionFile, sessionFilesVersion, subscribeSessionFiles } from '../lib/sessionFiles'
import { partnerOf, type UnitContext } from '../lib/units'
import { BitmapCanvas, ChooseFileAgain } from './PageImages'

// Pages of a unit drawn as crops (its passage budget too: pageStructure.ts MAX_UNIT_PAGES).
const MAX_CROP_PAGES = 3

const KIND_LABEL: Record<UnitRecord['kind'], string> = {
  question: 'Question',
  problem: 'Problem',
  solution: 'Solution',
  example: 'Example',
  definition: 'Definition',
  theorem: 'Theorem',
  section: 'Section',
  toc: 'Contents',
}


/** A unit's extracted text, collapsed: what search and the model read, never the page itself. */
export function UnitText({ unit }: { unit: UnitRecord }) {
  return (
    <details className="mt-2" data-unit-text>
      <summary className="min-h-11 cursor-pointer py-2 text-xs font-medium text-slate-700 dark:text-slate-300">Text view</summary>
      <div className="space-y-2">
        {unit.parts.map((p) => (
          <div key={p.page}>
            <p className="text-xs text-slate-500 dark:text-slate-400">{unitPageName(unit, p.page)}</p>
            <p className="whitespace-pre-wrap break-words text-sm text-slate-800 dark:text-slate-200">{p.text}</p>
          </div>
        ))}
      </div>
    </details>
  )
}

function UnitCard({
  unit,
  role,
  fileName,
  note,
  onOpenPage,
}: {
  unit: UnitRecord
  role: string
  fileName: string
  note: boolean
  onOpenPage: (documentId: string, page: number) => void
}) {
  const version = useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const file = getSessionFile(unit.documentId)
  const [crops, setCrops] = useState<{ key: string; images: { page: number; bitmap: ImageBitmap }[] | 'error' } | null>(null)
  const key = `${unit.id}:${version}`

  useEffect(() => {
    if (!file) return
    let cancelled = false
    const keep = [...new Set(unit.regions.map((r) => r.page))].slice(0, MAX_CROP_PAGES)
    renderRegions(
      file,
      unit.regions.filter((r) => keep.includes(r.page)),
    )
      .then((images) => {
        if (cancelled) images.forEach((i) => i.bitmap.close())
        else setCrops({ key: `${unit.id}:${version}`, images })
      })
      .catch(() => !cancelled && setCrops({ key: `${unit.id}:${version}`, images: 'error' }))
    return () => {
      cancelled = true
    }
  }, [file, unit, version])

  // Release the crops when they're replaced or the card goes away.
  useEffect(() => () => (crops && crops.images !== 'error' ? crops.images.forEach((i) => i.bitmap.close()) : undefined), [crops])

  const shown = crops?.key === key ? crops.images : null
  return (
    <article
      className="rounded border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"
      data-unit={unit.id}
      data-unit-kind={unit.kind}
      data-unit-pages={`${unit.startPage}-${unit.endPage}`}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {role} · {KIND_LABEL[unit.kind]}
      </p>
      <h3 className="mt-0.5 break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{unit.title}</h3>
      <p className="text-xs text-slate-600 dark:text-slate-400">
        {fileName} · {unitPages(unit)}
      </p>
      {!file ? (
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
          The page images need this file, which isn&apos;t open in this tab or kept on this device.{' '}
          <ChooseFileAgain documentId={unit.documentId} fileName={fileName} note={note} />
        </p>
      ) : shown === null ? (
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400" role="status">
          Drawing it from your file…
        </p>
      ) : shown === 'error' ? (
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">Couldn&apos;t draw this from your file.</p>
      ) : (
        <div className="mt-2 space-y-2">
          {shown.map(({ page, bitmap }, i) => (
            <button
              key={i}
              type="button"
              aria-haspopup="dialog"
              className="block w-full cursor-zoom-in rounded border border-slate-200 bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700"
              onClick={() => onOpenPage(unit.documentId, page)}
              aria-label={`${unitPageName(unit, page)} of ${fileName}: open the whole page`}
            >
              <BitmapCanvas bitmap={bitmap} label={`${unit.title}, ${unitPageName(unit, page)}, as it appears in your file`} className="w-full" />
            </button>
          ))}
          {unit.regions.some((r) => r.page > (shown.at(-1)?.page ?? 0)) && (
            <p className="text-xs text-slate-600 dark:text-slate-400">It continues after {unitPageName(unit, shown.at(-1)?.page ?? unit.startPage)}.</p>
          )}
          <p className="text-xs text-slate-600 dark:text-slate-400">Cut from your own file in this browser; nothing was sent.</p>
        </div>
      )}
      <UnitText unit={unit} />
    </article>
  )
}

/**
 * v1.7: the matched unit as crops of the user's own pages (click one for the whole page),
 * with its linked solution (or, for a solution, its problem) under it. Text view collapsed.
 */
export function MatchedUnit({
  ctx,
  titleFor,
  isNote,
  onOpenPage,
}: {
  ctx: UnitContext
  titleFor: (id: string) => string
  isNote: (id: string) => boolean
  onOpenPage: (documentId: string, page: number) => void
}) {
  const top = ctx.hits[0]?.unit
  if (!top || top.kind === 'toc') return null
  const partner = partnerOf(ctx)
  const linked = partner && top.linkedUnitId === partner.id
  return (
    <section aria-label="The matching part of your document" className="mt-4 space-y-3" data-matched-unit>
      <UnitCard unit={top} role="Best match" fileName={titleFor(top.documentId)} note={isNote(top.documentId)} onOpenPage={onOpenPage} />
      {partner && (
        <UnitCard
          unit={partner}
          role={top.kind === 'solution' ? 'Its problem' : linked ? 'Its solution in the book' : 'Possible solution (same number, not linked)'}
          fileName={titleFor(partner.documentId)}
          note={isNote(partner.documentId)}
          onOpenPage={onOpenPage}
        />
      )}
    </section>
  )
}
