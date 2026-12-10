import { useSyncExternalStore } from 'react'
import { BookOpenText } from '@phosphor-icons/react'
import type { UnitRecord } from '../lib/db'
import { unitPageName, unitPages } from '../lib/pageStructure'
import { renderRegions } from '../lib/pageView'
import { getSessionFile, sessionFilesVersion, subscribeSessionFiles } from '../lib/sessionFiles'
import { partnerOf, type UnitContext } from '../lib/units'
import { BitmapCanvas, ChooseFileAgain } from './PageImages'
import { useCached } from './useCached'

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
export function UnitText({ unit, open = false }: { unit: UnitRecord; open?: boolean }) {
  return (
    <details className="mt-2 text-sm" data-unit-text open={open}>
      <summary className="cursor-pointer py-1 text-xs font-medium text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-accent">
        Text view
      </summary>
      <div className="mt-1 space-y-2">
        {unit.parts.map((p) => (
          <div key={p.page}>
            <p className="text-xs text-muted">{unitPageName(unit, p.page)}</p>
            <p className="break-words whitespace-pre-wrap text-fg">{p.text}</p>
          </div>
        ))}
      </div>
    </details>
  )
}

type Crop = { page: number; bitmap: ImageBitmap }

function UnitCard({
  unit,
  role,
  fileName,
  note,
  active,
  onOpenPage,
}: {
  unit: UnitRecord
  role: string
  fileName: string
  note: boolean
  active: boolean
  onOpenPage: (documentId: string, page: number) => void
}) {
  const version = useSyncExternalStore(subscribeSessionFiles, sessionFilesVersion)
  const file = getSessionFile(unit.documentId)
  const keep = [...new Set(unit.regions.map((r) => r.page))].slice(0, MAX_CROP_PAGES)
  const { value: shown, error, released } = useCached<Crop[]>(
    file && active ? `crops:${unit.id}:${version}` : null,
    () => renderRegions(file as File, unit.regions.filter((r) => keep.includes(r.page))),
    (crops) => crops.map((c) => c.bitmap),
  )
  return (
    <article
      className="overflow-hidden rounded-md border border-line bg-surface"
      data-unit={unit.id}
      data-unit-kind={unit.kind}
      data-unit-pages={`${unit.startPage}-${unit.endPage}`}
    >
      <header className="flex items-start gap-2 border-b border-line px-3 py-2">
        <BookOpenText className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-xs text-muted">
            {role} · {KIND_LABEL[unit.kind]}
          </p>
          <h2 className="text-sm font-medium break-words text-fg">{unit.title}</h2>
          <p className="text-xs text-muted">
            {fileName} · {unitPages(unit)}
          </p>
        </div>
      </header>
      <div className="px-3 py-2">
        {!file ? (
          <p className="text-xs text-muted">
            Page images need this PDF, which isn&apos;t open in this tab or kept on this device.{' '}
            <ChooseFileAgain documentId={unit.documentId} fileName={fileName} note={note} />
          </p>
        ) : error ? (
          <p className="text-xs text-muted">Couldn&apos;t draw this from your file.</p>
        ) : shown === null ? (
          <p className="text-xs text-muted" role="status">
            Drawing it from your file…
          </p>
        ) : (
          <div className="space-y-2">
            {shown.map(({ page, bitmap }, i) => (
              <button
                key={i}
                type="button"
                className="block w-full cursor-zoom-in rounded-sm border border-line bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={() => onOpenPage(unit.documentId, page)}
                aria-label={`${unitPageName(unit, page)} of ${fileName}: open the whole page`}
              >
                <BitmapCanvas bitmap={bitmap} released={released} label={`${unit.title}, ${unitPageName(unit, page)}, as it appears in your file`} className="w-full" />
              </button>
            ))}
            {unit.regions.some((r) => r.page > (shown.at(-1)?.page ?? 0)) && (
              <p className="text-xs text-muted">It continues after {unitPageName(unit, shown.at(-1)?.page ?? unit.startPage)}.</p>
            )}
          </div>
        )}
        <UnitText unit={unit} />
      </div>
    </article>
  )
}

/**
 * v1.7: the matched unit as crops of the user's own pages (click one for the whole page),
 * with its linked solution (or, for a solution, its problem) under it. Text view collapsed.
 * v1.9: `active` false (the turn is off-screen) releases the crops' pixels.
 */
export function MatchedUnit({
  ctx,
  titleFor,
  isNote,
  onOpenPage,
  active = true,
}: {
  ctx: UnitContext
  titleFor: (id: string) => string
  isNote: (id: string) => boolean
  onOpenPage: (documentId: string, page: number) => void
  active?: boolean
}) {
  const top = ctx.hits[0]?.unit
  if (!top || top.kind === 'toc') return null
  const partner = partnerOf(ctx)
  const linked = partner && top.linkedUnitId === partner.id
  return (
    <div role="group" aria-label="From your notes" className="space-y-2" data-matched-unit>
      <p className="text-xs font-medium text-muted">From your notes</p>
      <UnitCard unit={top} role="Best match" fileName={titleFor(top.documentId)} note={isNote(top.documentId)} active={active} onOpenPage={onOpenPage} />
      {partner && (
        <UnitCard
          unit={partner}
          role={top.kind === 'solution' ? 'Its problem' : linked ? 'Its solution in the book' : 'Possible solution (same number, not linked)'}
          fileName={titleFor(partner.documentId)}
          note={isNote(partner.documentId)}
          active={active}
          onOpenPage={onOpenPage}
        />
      )}
    </div>
  )
}
