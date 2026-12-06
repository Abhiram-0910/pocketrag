import { safeExternalUrl } from '../lib/sanitizeHtml'

// Gemini grounding's source list: titles are text, links only when the uri is absolute https
// (safeExternalUrl) — anything else (javascript:, data:, relative) renders as plain text.
export function WebSources({ sources }: { sources: readonly { uri: string; title: string }[] }) {
  return (
    <div className="text-xs text-slate-500 dark:text-slate-400">
      <p>🌐 Includes results from a live web search:</p>
      <ul className="ml-4 list-disc">
        {sources.map((source, i) => {
          const href = safeExternalUrl(source.uri)
          return (
            <li key={i}>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline dark:text-blue-400">
                  {source.title}
                </a>
              ) : (
                source.title
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
