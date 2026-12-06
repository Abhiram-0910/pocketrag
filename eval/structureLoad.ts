// Loads a PDF's page geometry in Node (legacy pdf.js build) the way src/lib/pdf.ts does in the
// browser, for the v1.7 structure evals.
import { readFileSync } from 'node:fs'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { operatorBoxes, type Box, type FigureOps } from '../src/lib/figures'
import { rebuildPageText } from '../src/lib/mathText'
import type { PageGeometry, StructItem } from '../src/lib/pageStructure'

export async function loadGeometry(path: string): Promise<{ pages: PageGeometry[]; labels: string[] | null }> {
  const pdf = await getDocument({ data: new Uint8Array(readFileSync(path)), verbosity: 0 }).promise
  const pages: PageGeometry[] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    const [content, opList] = await Promise.all([page.getTextContent(), page.getOperatorList()])
    const items = content.items.map((i): StructItem =>
      'str' in i
        ? { str: i.str, transform: i.transform as number[], width: i.width, height: i.height, fontName: i.fontName }
        : { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0 },
    )
    const { images, paths } = operatorBoxes(opList, OPS as unknown as FigureOps)
    pages.push({ page: n, view: page.view as Box, items, paths, images, layout: rebuildPageText(items, paths) })
    page.cleanup()
  }
  const labels = await pdf.getPageLabels()
  await pdf.cleanup()
  return { pages, labels }
}
