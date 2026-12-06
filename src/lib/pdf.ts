import * as pdfjsLib from 'pdfjs-dist'
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url'
import { operatorBoxes, type Box, type FigureOps } from './figures'
import { isLowConfidence, rebuildPageText, type PageLayout } from './mathText'
import { buildLines, pageClusters, type PageGeometry, type StructItem } from './pageStructure'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker

export interface PageText {
  /** 1-indexed, matching pdf.js's own page numbering. */
  page: number
  text: string
  /** Whether this page's content stream paints any raster image (Milestone 10's
   * structural diagram-likely signal — see diagramHeuristic.ts). Doesn't catch
   * vector-drawn diagrams; that's the lexical signal's job. */
  hasImage: boolean
  /** v1.5: `text` rebuilt from item geometry (mathText.ts), with each character's source
   * item, so a chunk's character range maps to item indices (layoutRange). */
  layout: PageLayout
  /** Lost glyphs, or a scan with almost no text: the page offers per-page OCR (mathText.ts). */
  lowConfidence: boolean
  /** v1.7: what pageStructure.ts reads units from. Dropped once the document is saved. */
  geometry: PageGeometry
}

// Any operator that paints a raster image onto the page — normal XObject images,
// inline images (small images embedded directly in the content stream, common for
// scanned diagrams), and repeated-XObject images (the same image reused via a
// pattern). Deliberately excludes paintImageMaskXObject — a mask alone (no image
// data) doesn't itself indicate diagram-like raster content.
const IMAGE_PAINT_OPS: ReadonlySet<number> = new Set([
  pdfjsLib.OPS.paintImageXObject,
  pdfjsLib.OPS.paintImageXObjectRepeat,
  pdfjsLib.OPS.paintInlineImageXObject,
])

/** Pure check over a page's operator list — kept separate from the pdf.js I/O above so it's unit-testable without a real PDF. */
export function pageHasImage(operatorList: { fnArray: readonly number[] }): boolean {
  return operatorList.fnArray.some((fn) => IMAGE_PAINT_OPS.has(fn))
}

/** pdf.js text items as plain layout items (marked-content entries become empty items, so
 * indices still line up with getTextContent()'s list). */
export function layoutItems(items: readonly unknown[]): StructItem[] {
  return items.map((item) => {
    const it = item as Partial<StructItem>
    return typeof it.str === 'string'
      ? { str: it.str, transform: it.transform as number[], width: it.width ?? 0, height: it.height ?? 0, fontName: it.fontName }
      : { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0 }
  })
}

/** Rebuilds one page's text from its pdf.js text content and operator list (mathText.ts). */
export function pageLayout(content: { items: readonly unknown[] }, operatorList: { fnArray: readonly number[]; argsArray: readonly unknown[] }) {
  const items = layoutItems(content.items)
  const { images, paths } = operatorBoxes(operatorList, pdfjsLib.OPS as unknown as FigureOps)
  return { items, images, paths, layout: rebuildPageText(items, paths) }
}

const boxArea = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])

/** Extracts text from a PDF file, one entry per page, so chunks can be attributed to a page;
 * `labels` is pdf.js getPageLabels() (the PDF's own printed page labels, or null). */
export async function extractPdfText(file: File): Promise<{ pages: PageText[]; labels: string[] | null }> {
  const buffer = await file.arrayBuffer()
  const task = pdfjsLib.getDocument({ data: buffer })
  try {
    const pdf = await task.promise
    const pages: PageText[] = []
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum)
      const [content, operatorList] = await Promise.all([page.getTextContent(), page.getOperatorList()])
      const { items, images, paths, layout } = pageLayout(content, operatorList)
      const view = page.view as Box
      const scanned = images.some((b) => boxArea(b) >= 0.8 * boxArea(view))
      pages.push({
        page: pageNum,
        text: layout.text,
        hasImage: pageHasImage(operatorList),
        layout,
        lowConfidence: isLowConfidence(layout.text, scanned),
        geometry: { page: pageNum, view, items, paths, images, layout, lines: buildLines(items, view), clusters: pageClusters({ view, images, paths }) },
      })
      page.cleanup()
    }
    return { pages, labels: await pdf.getPageLabels().catch(() => null) }
  } finally {
    void task.destroy()
  }
}
