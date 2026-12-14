// v2.0 "nothing skipped": if a unit is shown, every figure and table of it is shown. The owner of
// each image / drawn cluster of at least 40 × 30 pt is worked out here from the page alone (not
// from the figure detector): the units of the text lines inside it, else the unit of the last
// line above it in its column, carried over from the page before. It must then lie inside the
// crops the app draws for that unit (unit.regions, padded as pageView.ts pads them).
// Writes eval/results/nothing-skipped.json; fails on any figure left out. The two books are
// local and gitignored: a missing one is skipped, and said so.
import { expect, it } from 'vitest'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mergeBoxes, padBox, type Box } from '../src/lib/figures'
import { analyzeDocument, buildLines } from '../src/lib/pageStructure'
import { loadGeometry } from './structureLoad'

const ROOT = new URL('..', import.meta.url).pathname
const MIN_W = 40
const MIN_H = 30
const SLACK = 1
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
const inside = (a: Box, b: Box) => a[0] >= b[0] - SLACK && a[1] >= b[1] - SLACK && a[2] <= b[2] + SLACK && a[3] <= b[3] + SLACK
const round = (b: Box) => b.map((n) => Math.round(n))

async function check(file: string) {
  const { pages, labels } = await loadGeometry(file)
  const { units, charUnit, tocPages } = analyzeDocument(pages, labels)
  const out = { pages: pages.length, units: units.length, unitsWithFigures: 0, checked: 0, inside: 0, onContentsPages: 0, pageSize: 0, unowned: [] as unknown[], failures: [] as unknown[] }
  const withFigures = new Set<number>()
  let carried = -1
  for (const geo of pages) {
    // The unit of each text line: that of its first character in the rebuilt text (margins: none).
    const unitOfItem = new Map<number, number>()
    geo.layout.item.forEach((it: number, k: number) => {
      if (it >= 0 && !unitOfItem.has(it) && charUnit[geo.page - 1][k] >= 0) unitOfItem.set(it, charUnit[geo.page - 1][k])
    })
    const lines = buildLines(geo.items, geo.view).flatMap((l) => {
      const u = l.items.map((i) => unitOfItem.get(i)).find((x) => x !== undefined)
      return u === undefined ? [] : [{ ...l, unit: u }]
    })
    const pageArea = area(geo.view)
    const big = [...geo.images, ...mergeBoxes(geo.paths.filter((b) => area(b) < 0.8 * pageArea), 10)].filter((b) => b[2] - b[0] >= MIN_W && b[3] - b[1] >= MIN_H)
    for (const raw of big) {
      const b: Box = [Math.max(raw[0], geo.view[0]), Math.max(raw[1], geo.view[1]), Math.min(raw[2], geo.view[2]), Math.min(raw[3], geo.view[3])]
      if (b[2] - b[0] < MIN_W || b[3] - b[1] < MIN_H) continue
      if (area(b) >= 0.8 * pageArea) {
        out.pageSize++
        continue
      }
      if (tocPages.includes(geo.page)) {
        out.onContentsPages++
        continue
      }
      const cx = (b[0] + b[2]) / 2
      const within = lines.filter((l) => {
        const x = (l.box[0] + l.box[2]) / 2
        const y = (l.box[1] + l.box[3]) / 2
        return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]
      })
      const above = lines
        .filter((l) => l.box[1] >= b[3] - 2 && (l.col === 0 || (l.box[0] <= cx && cx <= l.box[2]) || (l.box[2] >= b[0] && l.box[0] <= b[2])))
        .sort((p, q) => p.box[1] - q.box[1])
      const owners = within.length > 0 ? [...new Set(within.map((l) => l.unit))] : [above[0]?.unit ?? carried]
      if (owners[0] < 0) {
        out.unowned.push({ page: geo.page, box: round(b) })
        continue
      }
      out.checked++
      for (const o of owners) withFigures.add(o)
      // A frame around several units is shown when each shows its own part of it: their crops
      // together must cover its height.
      const crops = owners.flatMap((o) => units[o].regions.filter((r) => r.page === geo.page).map((r) => padBox(r.box, geo.view)))
      const spans = owners.length > 1 && covers(b, crops)
      if (crops.some((r) => inside(b, r)) || spans) out.inside++
      else out.failures.push({ page: geo.page, box: round(b), image: geo.images.includes(raw), owners: owners.map((o) => `${units[o].kind}: ${units[o].title.slice(0, 60)}`), crops: crops.map(round) })
    }
    const last = lines.at(-1)
    if (last) carried = last.unit
  }
  out.unitsWithFigures = withFigures.size
  return out
}

// Several crops, each as wide as the frame, stacked with no gap inside it.
function covers(b: Box, crops: Box[]): boolean {
  const parts = crops.filter((c) => c[0] <= b[0] + SLACK && c[2] >= b[2] - SLACK).sort((p, q) => q[3] - p[3])
  let y = b[3]
  for (const c of parts) if (c[3] >= y - SLACK) y = Math.min(y, c[1])
  return y <= b[1] + SLACK
}

it('every figure and table of a unit lies inside the crops shown for it', async () => {
  const report: Record<string, unknown> = {}
  let failures = 0
  for (const name of ['ids', 'math', 'figures-notes']) {
    const file = join(ROOT, 'eval/fixtures', `${name}.pdf`)
    if (!existsSync(file)) {
      report[name] = 'skipped: the file is not on this machine'
      continue
    }
    const r = await check(file)
    failures += r.failures.length
    report[name] = r
    console.log(name, JSON.stringify({ ...r, failures: r.failures.length, unowned: r.unowned.length }))
    for (const f of r.failures) console.log('  FAIL', JSON.stringify(f))
    for (const f of r.unowned) console.log('  unowned', JSON.stringify(f))
  }
  writeFileSync(join(ROOT, 'eval/results/nothing-skipped.json'), `${JSON.stringify(report, null, 2)}\n`)
  expect(failures).toBe(0)
})
