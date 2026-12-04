import * as pdfjsLib from 'pdfjs-dist'
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url'
import { operatorBoxes, type FigureOps } from './figures'
import { isLowConfidence, rebuildPageText, type LayoutItem, type PageLayout } from './mathText'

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
  /** Almost no text, or lost glyphs: the page offers per-page OCR (mathText.ts). */
  lowConfidence: boolean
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
export function layoutItems(items: readonly unknown[]): LayoutItem[] {
  return items.map((item) => {
    const it = item as Partial<LayoutItem>
    return typeof it.str === 'string'
      ? { str: it.str, transform: it.transform as number[], width: it.width ?? 0, height: it.height ?? 0 }
      : { str: '', transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0 }
  })
}

/** Rebuilds one page's text from its pdf.js text content and operator list (mathText.ts). */
export function pageLayout(content: { items: readonly unknown[] }, operatorList: { fnArray: readonly number[]; argsArray: readonly unknown[] }) {
  const items = layoutItems(content.items)
  const { paths } = operatorBoxes(operatorList, pdfjsLib.OPS as unknown as FigureOps)
  return { items, layout: rebuildPageText(items, paths) }
}

/** Extracts text from a PDF file, one entry per page, so chunks can be attributed to a page. */
export async function extractPdfText(file: File): Promise<PageText[]> {
  const buffer = await file.arrayBuffer()
  const task = pdfjsLib.getDocument({ data: buffer })
  try {
    const pdf = await task.promise
    const pages: PageText[] = []
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum)
      const [content, operatorList] = await Promise.all([page.getTextContent(), page.getOperatorList()])
      const { layout } = pageLayout(content, operatorList)
      pages.push({ page: pageNum, text: layout.text, hasImage: pageHasImage(operatorList), layout, lowConfidence: isLowConfidence(layout.text) })
      page.cleanup()
    }
    return pages
  } finally {
    void task.destroy()
  }
}
