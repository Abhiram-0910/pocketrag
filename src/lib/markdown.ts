// v1.8 in-house Markdown subset for model answers, parsed to plain data and rendered as React
// elements (components/Markdown.tsx) — never as HTML. Supported: ATX headings, paragraphs,
// one level of bullet/numbered lists, fenced code, simple pipe tables, display maths ($$…$$,
// \[…\]); inline **bold**, *italic*, `code`, [text](http(s) URL), $maths$, \(maths\), bare
// LaTeX commands (\frac{1}{x}) and the provenance AI markers. Not supported, by design: raw
// HTML (shown as text), images (shown as text), autolinks (a bare URL stays text), nested
// lists, reference links. ponytail: one list level and no table alignment; add when answers
// need them.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'math'; tex: string; display: boolean }
  | { t: 'ai'; c: Inline[] }

export type Block =
  | { t: 'heading'; level: number; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { t: 'code'; v: string }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'math'; tex: string }

// Provenance markers (provenance.ts runs → text): AI_START … AI_END wrap an <ai> run.
export const AI_START = '\u0001'
export const AI_END = '\u0002'

/** Only absolute http(s) URLs become links; anything else (javascript:, data:, relative) is text. */
export function safeLinkHref(href: string): string | null {
  const h = href.trim()
  if (!/^https?:\/\//i.test(h)) return null
  try {
    const url = new URL(h)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------
// Inline

const BARE_TEX = /^\\[a-zA-Z]+(?:\s*\{(?:[^{}]|\{[^{}]*\})*\})*/

function findClosing(s: string, from: number, close: string): number {
  for (let i = from; i <= s.length - close.length; i++) {
    if (s[i] === '\\' && close !== '`') {
      i++
      continue
    }
    if (s.startsWith(close, i)) return i
  }
  return -1
}

export function parseInline(src: string): Inline[] {
  const out: Inline[] = []
  let text = ''
  const flush = () => {
    if (text) out.push({ t: 'text', v: text })
    text = ''
  }
  let i = 0
  while (i < src.length) {
    const ch = src[i]!
    const rest = src.slice(i)
    // AI marker: everything up to the matching end (or the end of the text) is one AI span.
    if (ch === AI_START) {
      const end = src.indexOf(AI_END, i + 1)
      flush()
      out.push({ t: 'ai', c: parseInline(src.slice(i + 1, end === -1 ? undefined : end)) })
      i = end === -1 ? src.length : end + 1
      continue
    }
    if (ch === AI_END) {
      i++
      continue
    }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ t: 'code', v: src.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (rest.startsWith('$$')) {
      const end = findClosing(src, i + 2, '$$')
      if (end > i + 2) {
        flush()
        out.push({ t: 'math', tex: src.slice(i + 2, end).trim(), display: true })
        i = end + 2
        continue
      }
    }
    // $…$ as Pandoc reads it: no space just inside either $, and no digit right after the
    // closing one — so "$5 and $10" stays text.
    if (ch === '$' && src[i + 1] && !/\s/.test(src[i + 1]!)) {
      const end = findClosing(src, i + 1, '$')
      if (end > i + 1 && !/\s/.test(src[end - 1]!) && !/\d/.test(src[end + 1] ?? '')) {
        flush()
        out.push({ t: 'math', tex: src.slice(i + 1, end), display: false })
        i = end + 1
        continue
      }
    }
    if (rest.startsWith('\\(') || rest.startsWith('\\[')) {
      const close = rest[1] === '(' ? '\\)' : '\\]'
      const end = src.indexOf(close, i + 2)
      if (end > i + 2) {
        flush()
        out.push({ t: 'math', tex: src.slice(i + 2, end).trim(), display: rest[1] === '[' })
        i = end + 2
        continue
      }
    }
    if (ch === '\\') {
      const m = BARE_TEX.exec(rest)
      // A bare command with braces or a known symbol is maths; "\n" in prose isn't.
      if (m && (m[0].includes('{') || /^\\(?:prime|cdot|times|pi|infty|le|ge|neq|pm|sqrt|alpha|beta|theta|lambda|sum|int|lim|to)\b/.test(m[0]))) {
        flush()
        out.push({ t: 'math', tex: m[0], display: false })
        i += m[0].length
        continue
      }
      // An escaped Markdown character is literal.
      if (/^\\[*_`$[\]()\\#]/.test(rest)) {
        text += rest[1]
        i += 2
        continue
      }
    }
    if (rest.startsWith('**') || rest.startsWith('__')) {
      const mark = rest.slice(0, 2)
      const end = src.indexOf(mark, i + 2)
      if (end > i + 2) {
        flush()
        out.push({ t: 'strong', c: parseInline(src.slice(i + 2, end)) })
        i = end + 2
        continue
      }
    }
    if ((ch === '*' || ch === '_') && src[i + 1] && !/\s/.test(src[i + 1]!) && !(ch === '_' && /\w/.test(src[i - 1] ?? ''))) {
      const end = src.indexOf(ch, i + 1)
      if (end > i + 1 && !/\s/.test(src[end - 1]!) && !(ch === '_' && /\w/.test(src[end + 1] ?? ''))) {
        flush()
        out.push({ t: 'em', c: parseInline(src.slice(i + 1, end)) })
        i = end + 1
        continue
      }
    }
    // Images are never loaded: "![alt](url)" stays as its own text.
    if (rest.startsWith('![')) {
      text += '!['
      i += 2
      continue
    }
    if (ch === '[') {
      const m = /^\[([^\]\n]+)\]\(([^()\s]+)\)/.exec(rest)
      if (m) {
        const href = safeLinkHref(m[2]!)
        if (href) {
          flush()
          out.push({ t: 'link', href, c: parseInline(m[1]!) })
        } else text += m[0] // javascript:, data:, relative… → the source, as text
        i += m[0].length
        continue
      }
    }
    text += ch
    i++
  }
  flush()
  return out
}

// ---------------------------------------------------------------------------------------
// Blocks

const BULLET = /^\s*[-*+]\s+(.*)$/
const ORDERED = /^\s*(\d{1,3})[.)]\s+(.*)$/
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => parseInline(c.trim()))

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let para: string[] = []
  const flushPara = () => {
    if (para.length) out.push({ t: 'p', c: parseInline(para.join('\n')) })
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim()) {
      flushPara()
      continue
    }
    if (/^\s*```/.test(line)) {
      flushPara()
      const body: string[] = []
      i++
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) body.push(lines[i++]!)
      out.push({ t: 'code', v: body.join('\n') })
      continue
    }
    const fence = /^\s*(\$\$|\\\[)\s*(.*)$/.exec(line)
    if (fence) {
      const close = fence[1] === '$$' ? '$$' : '\\]'
      // A one-line "$$x$$" or a block over several lines.
      const first = fence[2]!
      const endHere = first.lastIndexOf(close)
      if (endHere !== -1 && first.slice(endHere + close.length).trim() === '') {
        flushPara()
        out.push({ t: 'math', tex: first.slice(0, endHere).trim() })
        continue
      }
      let j = i + 1
      const body = [first]
      while (j < lines.length && !lines[j]!.includes(close)) body.push(lines[j++]!)
      if (j < lines.length) {
        flushPara()
        body.push(lines[j]!.slice(0, lines[j]!.indexOf(close)))
        out.push({ t: 'math', tex: body.join('\n').trim() })
        i = j
        continue
      }
    }
    const heading = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      flushPara()
      out.push({ t: 'heading', level: heading[1]!.length, c: parseInline(heading[2]!) })
      continue
    }
    if (line.includes('|') && lines[i + 1] !== undefined && TABLE_SEP.test(lines[i + 1]!)) {
      flushPara()
      const head = cells(line)
      const rows: Inline[][][] = []
      i += 2
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) rows.push(cells(lines[i++]!))
      i--
      out.push({ t: 'table', head, rows })
      continue
    }
    const bullet = BULLET.exec(line)
    const ordered = ORDERED.exec(line)
    if (bullet || ordered) {
      flushPara()
      const isOrdered = !bullet
      const items: string[] = [(bullet ?? ordered)![bullet ? 1 : 2]!]
      while (i + 1 < lines.length) {
        const next = lines[i + 1]!
        const m = isOrdered ? ORDERED.exec(next) : BULLET.exec(next)
        if (m) items.push(m[isOrdered ? 2 : 1]!)
        // An indented line continues the item; anything else ends the list.
        else if (/^\s{2,}\S/.test(next)) items[items.length - 1] += `\n${next.trim()}`
        else break
        i++
      }
      out.push({ t: 'list', ordered: isOrdered, start: isOrdered ? Number(ordered![1]) : 1, items: items.map(parseInline) })
      continue
    }
    para.push(line)
  }
  flushPara()
  return out
}
