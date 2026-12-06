import DOMPurify from 'dompurify'

// QueryPanel calls this during render, for the current answer and every stored turn, so
// without a cache every re-render re-parses each widget. Keyed by the input string;
// oldest entry evicted past MAX_CACHED (QueryPanel keeps at most 10 turns + the current one).
const MAX_CACHED = 16
const cache = new Map<string, string>()

// v1.6 (Phase 10): links in untrusted HTML and web-source lists must be absolute https.
// Everything else (javascript:, data:, blob:, vbscript:, mailto:, relative paths that would
// resolve against this origin) is dropped.
const HTTPS_URL = /^https:\/\//i

/** An untrusted link target (a web source's uri) if it is an absolute https URL, else undefined. */
export function safeExternalUrl(uri: unknown): string | undefined {
  if (typeof uri !== 'string' || !HTTPS_URL.test(uri.trim())) return undefined
  try {
    const url = new URL(uri.trim())
    return url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

// Every surviving link opens in a new tab with no opener and no referrer (the app's state
// is unreachable from it); a link whose target isn't https loses its href.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName !== 'A') return
  const href = safeExternalUrl(node.getAttribute('href'))
  if (href === undefined) node.removeAttribute('href')
  node.setAttribute('target', '_blank')
  node.setAttribute('rel', 'noopener noreferrer')
})

// Not needed by a search-suggestion chip, and each is a way to dress up a fake prompt for a
// key or to reach out: forms and their controls, frames, embeds, meta/link/base.
const CONFIG = {
  ALLOWED_URI_REGEXP: HTTPS_URL,
  FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'option', 'iframe', 'frame', 'object', 'embed', 'meta', 'link', 'base', 'svg', 'math'],
  FORBID_ATTR: ['srcset', 'action', 'formaction', 'ping'],
}

/**
 * Sanitizes Gemini grounding's searchEntryPoint.renderedContent before it hits
 * dangerouslySetInnerHTML. Google's own docs never state this widget HTML is safe to
 * render unsanitized (checked directly, not assumed — see SECURITY_REVIEW.md) — this is
 * the only line standing between a malformed/compromised grounding response and script
 * execution in the same origin as the app's IndexedDB document store. DOMPurify's default
 * config allows `style` tags/attributes, which the widget's light/dark CSS uses; in
 * production the CSP (`style-src 'self'`) blocks inline styles anyway, so injected CSS can't
 * read the key input (e2e/step-k-key-canary.cjs checks it in a real browser). On top of the
 * defaults (CONFIG): https-only links, no forms/frames/embeds/svg, links forced to
 * noopener noreferrer.
 */
export function sanitizeGroundingHtml(html: string): string {
  let clean = cache.get(html)
  if (clean === undefined) {
    clean = DOMPurify.sanitize(html, CONFIG)
    cache.set(html, clean)
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string)
  }
  return clean
}
