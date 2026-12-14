import { getChunksByIds, type UnitRecord } from './db'
import { citedPages } from './figures'
import { loadStoredFile } from './fileStore'
import type { TurnRecord } from './historyDb'
import { unitPageName } from './pageStructure'
import { renderRegions, type FigureImage } from './pageView'
import { splitAnswer } from './provenance'
import { contentsLabels, forwardedHost, statusLabel } from './receipts'
import { getSessionFile } from './sessionFiles'
import { AI_LABEL, aiBlocks, notesBackedText, shownUnits, statusLine, turnStatus, UNCHECKED_TEXT } from './turnStatus'
import { partnerOf, resolveUnits, type UnitContext } from './units'

// v2.0: one conversation, gathered for export before anything is printed: the questions, the
// status lines, each turn's own crops, its sources and what was sent. PrintView.tsx lays it out
// for the browser's print dialog; exportMarkdown writes the text-only file. No passage text and
// no scores leave through either.

export interface ExportDocument {
  id: string
  fileName: string
  pageLabels?: (string | null)[]
}

export interface ExportFigure {
  /** "Problem 3 · Derivatives · math.pdf · p. 20 (PDF 26)" */
  caption: string
  /** "ids.pdf, p. 20", for the Markdown placeholder. */
  place: string
  /** null: it couldn't be drawn; `why` says so in its place. */
  bitmap: ImageBitmap | null
  why?: string
}

export interface ExportTurn {
  turn: TurnRecord
  status: string
  answer: string | null
  figures: ExportFigure[]
  sources: string[]
  sent: string[]
}

export interface ExportData {
  title: string
  date: Date
  documents: string[]
  turns: ExportTurn[]
}

/** "p. 20 (PDF 26)" when the printed number differs from the PDF's, else "p. 26". */
export function exportPage(page: number, labels: readonly (string | null)[] | undefined): string {
  const label = labels?.[page - 1]
  return label && label !== String(page) ? `p. ${label} (PDF ${page})` : `p. ${page}`
}

/** A unit's heading as printed: "Problem 3 · Derivatives" for a numbered one, whose own title is
 * its statement as plain text (maths rebuilt with ^ and /, hard to read); else its title. */
export function unitHeading(u: Pick<UnitRecord, 'kind' | 'number' | 'section' | 'title'>): string {
  if ((u.kind !== 'problem' && u.kind !== 'solution') || !u.number) return u.title
  const section = u.section ? ` · ${u.section[0].toUpperCase()}${u.section.slice(1)}` : ''
  return `${u.kind === 'problem' ? 'Problem' : 'Solution'} ${u.number}${section}`
}

function exportStatus(turn: TurnRecord): string {
  switch (turn.status) {
    case 'answered':
      return turn.answer === null ? 'This answer was not kept' : ((s) => (s ? statusLine(s, turn.provenance) : UNCHECKED_TEXT))(turnStatus(turn, turn.answer))
    case 'local':
      return statusLine(turn.instantUnitId ? 'notes' : 'device', undefined)
    case 'interrupted':
      return turn.answer ? 'Stopped before it finished: this answer is incomplete' : 'No answer: it was interrupted'
    case 'timed-out':
      return 'No answer: it timed out'
    default:
      return 'No answer was received'
  }
}

/** The pages behind a turn, with the heading each sits under: those the answer cites where the
 * notes back it, the unit shown for an instant answer, or the passages found (This device only). */
function exportSources(turn: TurnRecord, ctx: UnitContext | null, shown: readonly UnitRecord[], docs: ReadonlyMap<string, ExportDocument>): string[] {
  const units = ctx ? [...shown, ...ctx.hits.flatMap((h) => (h.unit ? [h.unit] : [])), ...ctx.linked.values(), ...(ctx.hop ? [ctx.hop] : [])] : []
  const pages =
    turn.status === 'answered'
      ? citedPages(notesBackedText(turn), turn.docLabels)
      : turn.instantUnitId
        ? shown.flatMap((u) => Array.from({ length: u.endPage - u.startPage + 1 }, (_, i) => ({ documentId: u.documentId, page: u.startPage + i })))
        : turn.status === 'local'
          ? turn.citations.map(({ documentId, page }) => ({ documentId, page }))
          : []
  const line = ({ documentId, page }: { documentId: string; page: number }) => {
    const doc = docs.get(documentId)
    const unit = units.find((u) => u.documentId === documentId && u.startPage <= page && page <= u.endPage)
    return [doc?.fileName ?? 'A document deleted since', exportPage(page, doc?.pageLabels), ...(unit ? [unitHeading(unit)] : [])].join(' · ')
  }
  return [...new Set(pages.map(line))]
}

/** What each request of a turn carried, retries included, from its Receipt. */
export function exportSent(turn: Pick<TurnRecord, 'egress'>): string[] {
  return turn.egress.map((r) => `${contentsLabels(r).join(', ')}, to ${forwardedHost(r) ?? r.host} (${statusLabel(r)})`)
}

/**
 * Gathers the conversation. Crops are drawn one unit at a time from the user's own PDFs; the
 * caller closes them (closeExport) when the printing is done. `drawCited` gives the figures of
 * a turn whose documents have no units (notes, documents read before v1.7).
 * ponytail: every crop is held until then, about 6 MB each; render them in batches if a
 * conversation with a hundred crops ever needs printing.
 */
export async function collectExport(
  path: readonly TurnRecord[],
  title: string,
  documents: readonly ExportDocument[],
  opts: { draw: boolean; drawCited: (turn: TurnRecord, chunks: Awaited<ReturnType<typeof getChunksByIds>>) => Promise<{ figures: FigureImage[]; missing: string[] }> },
): Promise<ExportData> {
  const docs = new Map(documents.map((d) => [d.id, d]))
  const crops = new Map<string, Promise<{ page: number; bitmap: ImageBitmap }[]>>()
  const nameOf = (id: string) => docs.get(id)?.fileName ?? 'A document deleted since'
  const used = new Set<string>()
  const turns: ExportTurn[] = []
  for (const turn of path) {
    const byId = new Map((await getChunksByIds(turn.citations.map((c) => c.chunkId)).catch(() => [])).map((c) => [c.id, c]))
    const ranked = [...turn.citations]
      .sort((a, b) => a.rank - b.rank)
      .flatMap((c) => (byId.has(c.chunkId) ? [{ chunk: { ...byId.get(c.chunkId)!, ...(c.unitId ? { unitId: c.unitId } : {}) }, score: c.score }] : []))
    const ctx = ranked.length > 0 ? await resolveUnits(ranked).catch(() => null) : null
    const settled = turn.status === 'answered' || turn.status === 'local'
    const shownCtx = settled ? shownUnits(ctx, turn) : null
    const top = shownCtx?.hits[0]?.unit
    const partner = shownCtx && top ? partnerOf(shownCtx) : null
    const shown = top && top.kind !== 'toc' ? [top, ...(partner ? [partner] : [])] : []
    const figures: ExportFigure[] = []
    for (const unit of shown) {
      const labels = docs.get(unit.documentId)?.pageLabels
      const of = (page: number, bitmap: ImageBitmap | null, why?: string): ExportFigure => ({
        caption: `${unitHeading(unit)} · ${nameOf(unit.documentId)} · ${exportPage(page, labels)}`,
        place: `${nameOf(unit.documentId)}, ${unitPageName(unit, page)}`,
        bitmap,
        ...(why ? { why } : {}),
      })
      const missing = (why: string) => [...new Set(unit.regions.map((r) => r.page))].forEach((page) => figures.push(of(page, null, why)))
      if (!opts.draw) {
        for (const r of unit.regions) figures.push(of(r.page, null))
        continue
      }
      const file = getSessionFile(unit.documentId) ?? (await loadStoredFile(unit.documentId).catch(() => null))
      if (!file) {
        missing("its PDF isn't kept on this device")
        continue
      }
      // The same unit under two questions is drawn once.
      if (!crops.has(unit.id)) crops.set(unit.id, renderRegions(file, unit.regions))
      const drawn = await crops.get(unit.id)!.catch(() => null)
      if (drawn) for (const c of drawn) figures.push(of(c.page, c.bitmap))
      else missing("the page couldn't be drawn from its PDF")
    }
    if (shown.length === 0 && settled) {
      const cited = await opts.drawCited(turn, ranked.map((r) => r.chunk))
      for (const f of cited.figures) {
        const page = exportPage(f.page, docs.get(f.documentId)?.pageLabels)
        figures.push({ caption: [f.caption, nameOf(f.documentId), page].filter(Boolean).join(' · '), place: `${nameOf(f.documentId)}, ${page}`, bitmap: f.bitmap })
      }
      for (const id of cited.missing) figures.push({ caption: nameOf(id), place: nameOf(id), bitmap: null, why: "its PDF isn't kept on this device" })
    }
    for (const d of [...turn.docLabels.map((l) => l.documentId), ...shown.map((u) => u.documentId)]) used.add(d)
    turns.push({ turn, status: exportStatus(turn), answer: turn.answer, figures, sources: exportSources(turn, ctx, shown, docs), sent: exportSent(turn) })
  }
  // "Doc 1 = ids.pdf", as the answers cite them.
  const labels = new Map(path.flatMap((t) => t.docLabels.map((l) => [l.documentId, l.label] as const)))
  const named = [...used].sort((a, b) => (labels.get(a) ?? 99) - (labels.get(b) ?? 99)).map((id) => (labels.has(id) ? `Doc ${labels.get(id)} = ${nameOf(id)}` : nameOf(id)))
  return { title, date: new Date(), documents: named, turns }
}

export function closeExport(data: ExportData): void {
  for (const t of data.turns) for (const f of t.figures) f.bitmap?.close()
}

// The text of one answer, AI blocks as quotes headed "Written by AI", inline AI words bracketed.
function markdownAnswer(turn: TurnRecord, answer: string): string {
  const paragraphs = splitAnswer(answer, true)
  const ai = aiBlocks(paragraphs.map((_, i) => turn.provenance?.[i] ?? null))
  return paragraphs
    .map((p, i) => {
      const text = p.runs.map((r) => (r.ai && !ai[i] && r.text.trim() ? `[${AI_LABEL}: ${r.text.trim()}]` : r.text)).join('').trim()
      if (!ai[i]) return text
      const quoted = text.replace(/^/gm, '> ')
      return ai[i - 1] ? `>\n${quoted}` : `> **${AI_LABEL}**\n>\n${quoted}`
    })
    // Consecutive AI paragraphs stay one quote.
    .reduce((out, part, i) => out + (i === 0 ? '' : ai[i] && ai[i - 1] ? '\n' : '\n\n') + part, '')
}

/** The conversation as a text-only Markdown file: maths as its LaTeX source, figures as
 * "[Figure: Doc, p. N]". */
export function exportMarkdown(data: ExportData): string {
  const out = [`# ${data.title}`, `Exported ${data.date.toLocaleString()} from PocketRAG`]
  if (data.documents.length > 0) out.push(`Documents: ${data.documents.join(', ')}`)
  data.turns.forEach((t, i) => {
    out.push(`## Question ${i + 1}`, t.turn.question, `*${t.status}*`)
    const places = [...new Set(t.figures.map((f) => `[Figure: ${f.place}]`))]
    if (places.length > 0) out.push(places.join('\n'))
    if (t.answer) out.push(markdownAnswer(t.turn, t.answer))
    if (t.sources.length > 0) out.push(`**Sources**\n\n${t.sources.map((s) => `- ${s}`).join('\n')}`)
  })
  out.push('## What was sent to the AI', data.turns.map((t, i) => `- Question ${i + 1}: ${t.sent.length > 0 ? t.sent.join('; then ') : 'nothing'}`).join('\n'))
  return `${out.join('\n\n')}\n`
}

/** A file name from the conversation's title: letters and digits of any script, or a default. */
export function exportFileName(title: string): string {
  return title.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pocketrag-conversation'
}
