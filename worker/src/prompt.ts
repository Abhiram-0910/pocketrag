import type { HistoryTurn, InputChunk, PromptFlags } from './validate'

// Joins rule fragments into a natural-language list: "A", "A and B", "A, B, and C".
function joinWithAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? 'the passages'
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

/**
 * Grounded-QA prompt: answer only from the passages (and the attached image, and/or a
 * live web search, if enabled), cite the document + page, admit gaps instead of
 * guessing. Each passage is labelled "[Doc N, Page M]" so the model can disambiguate
 * pages across multiple documents; `labelOf` maps a chunk's documentId to its "Doc N"
 * number (see labels.ts). `history` (Milestone 11 Phase C2) is a capped list of recent
 * {question, answer} pairs from this conversation, shown for context only — the model
 * is told explicitly not to cite from it, since a prior answer's citations aren't
 * guaranteed to hold for this turn's actual passages (see grounding.ts's doc comment
 * for what happens if the model does anyway).
 *
 * `hasImage` (Milestone 10 Phase B) — the image itself is never in this string, it's
 * a separate inlineData part the caller (providers/gemini.ts) appends alongside this
 * text. Without this flag, the base prompt's "ONLY the passages" / "no outside
 * knowledge" instructions read as telling the model to ignore an attached image
 * entirely — confirmed as a real failure mode by live-verification against real
 * Gemini before this flag existed (the model explicitly said it was reasoning from
 * text only, despite the image being correctly attached), not a hypothetical concern.
 *
 * `enableWebSearch` (Milestone 12, Gemini-native grounding) — same reasoning as
 * hasImage: `tools: [{"google_search": {}}]` is passed to Gemini alongside this exact
 * prompt text (see providers/gemini.ts's callGemini), and without acknowledging it
 * here, "answer using ONLY the passages... do not use outside knowledge" directly
 * contradicts granting the model a live search tool — the model would either ignore
 * the tool or ignore the instruction, inconsistently. Unlike hasImage/the old
 * (reverted) Brave-search-era Web N design, there is no separate content section or
 * citation-format instruction to add here: Gemini fetches and reasons over live search
 * results entirely inside its own infrastructure, never as raw text this file
 * assembles, and the structured citation data (real URLs, not a fabricated label) comes
 * back out-of-band via groundingMetadata — see providers/gemini.ts's
 * GeminiGroundingResult. This flag only ever widens sourceRule's source list; nothing
 * else about the prompt changes when it's set.
 */
export function buildPrompt(
  question: string,
  chunks: InputChunk[],
  labelOf: Map<string, number>,
  history: HistoryTurn[] = [],
  hasImage: boolean = false,
  enableWebSearch: boolean = false,
  followMethod: boolean = false,
  flags: Partial<PromptFlags> = {},
): string {
  if (flags.verify) return buildVerifyPrompt(question, chunks, labelOf)
  const passages = chunks
    .map((chunk) => `[Doc ${labelOf.get(chunk.documentId)}, Page ${chunk.page}]\n${chunk.text}`)
    .join('\n\n')

  const historySection =
    history.length > 0
      ? `Conversation so far (for context only — do not cite from this, only from Passages below):
${history.map((turn) => `Q: ${turn.question}\nA: ${turn.answer}`).join('\n\n')}

`
      : ''

  const imageNote = hasImage
    ? ' An image of the most relevant page has also been attached — use it together with the passages to answer, especially for anything visual (colors, shapes, chart values, diagram layout) that plain text can\'t capture.'
    : ''

  const sources: string[] = ['the passages']
  if (hasImage) sources.push('the attached image')
  if (enableWebSearch) sources.push('the results of a live web search')
  const sourceRule = joinWithAnd(sources)

  const imageCitationRule = hasImage
    ? ' If a claim comes from the attached image, cite the page it was rendered from the same way.'
    : ''

  // v1.1: the client matched the question to a worked example (sent as the first passage)
  // that it follows with different values. Method and notation come from the passage; only
  // the values change. The refusal and citation rules above still apply.
  const methodRules = followMethod
    ? `- The question asks for the same calculation as the worked example in the passages (the problem and its book answer, or the first passage), with different values. Solve it with the SAME method, steps and notation as that worked example: substitute the question's values, show every step, and name the steps of the example you followed (for example "following Step 2 of the worked example (Doc 1, page 2)"). Put that citation in every paragraph that follows the example, including each sentence that introduces an equation. These steps follow the passages: never put them inside <ai>…</ai>. Never switch to a different method.
${flags.allowGeneral ? "- If the passages show only the problem and its final answer, use the approach the problem names (for example the definition of the derivative), and still cite the problem's page on each step that follows it." : '- If the passages contain no worked example of this method, say so instead of solving it another way.'}
`
    : ''

  // v1.8 allowGeneral: passages first and cited; general knowledge only inside <ai>…</ai>,
  // which the client labels "AI — not from your notes" (src/lib/provenance.ts). The client
  // never trusts the tags alone: an untagged, uncited paragraph is shown as "No source cited".
  const intro = flags.allowGeneral
    ? `You are answering a question about the passages below, extracted from one or more PDF documents of the user's notes.${imageNote}`
    : `You are answering a question using ONLY the passages below, extracted from one or more PDF documents.${imageNote}`
  const sourceRules = flags.allowGeneral
    ? `- Use ${sourceRule} first. Each passage is labelled with its document ("Doc N") and page. Cite every claim taken from them inline, in the form "(Doc N, page M)", using only those labels, and give every paragraph that uses a passage its own citation (a citation in an earlier paragraph does not carry over).${imageCitationRule} Never cite a passage for something it does not say.
- If ${sourceRule} do not contain what the question needs, answer from general knowledge and wrap every such sentence, step or list in <ai>…</ai>. Never put a citation inside <ai>…</ai>.
- If every value the question needs is given in the question itself, solve it; never refuse it for not being in the passages. Steps that do not come from a passage go inside <ai>…</ai>.
- Applying a method, formula or steps shown in a passage to the question's own values counts as using the passages: cite that passage on those steps and do not wrap them in <ai>…</ai>.`
    : `- Answer using only information found in ${sourceRule}. Do not use outside knowledge, even if you know the answer.
- Each passage is labelled with its document ("Doc N") and page. Cite both inline for every claim, in the form "(Doc N, page M)".${imageCitationRule}
- If ${sourceRule} do not contain enough information to answer, say so explicitly instead of guessing.`
  // v1.8 wholeUnit: the client sent one whole unit of the notes first (a section, question or
  // problem with its solution) and the question asks about it.
  const unitRule = flags.wholeUnit
    ? `- The first passages are one complete section of the notes. Cover EVERY part of it (definitions, lists, steps, operations, advantages, disadvantages, examples) in the notes' own order. Use every heading that appears in it, word for word and in the same order, as a Markdown heading — including an opening heading such as "Introduction". Do not condense, merge or skip any part.
`
    : ''

  return `${intro}

Rules:
${sourceRules}
- Write the answer in the language of the question. When you quote a passage, quote it word for word in its original language.
- Write Markdown (headings, lists, bold, simple tables). Write mathematics as LaTeX between $…$ (inline) or $$…$$ (display).
${unitRule}${methodRules}
${historySection}Passages:
${passages}

Question: ${question}

Answer:`
}

/**
 * v1.8 verify: a second, independent solve of a problem whose book answer the client already
 * shows. The client sends only the problem statement (never the book's solution) and compares
 * the FINAL line with the book's value itself; a disagreement becomes a hedged "Check this"
 * line labelled AI. No history, no citations: this is a recomputation, not an answer.
 */
export function buildVerifyPrompt(question: string, chunks: InputChunk[], labelOf: Map<string, number>): string {
  const passages = chunks
    .map((chunk) => `[Doc ${labelOf.get(chunk.documentId)}, Page ${chunk.page}]\n${chunk.text}`)
    .join('\n\n')
  return `You are checking the answer to a textbook problem. Solve the problem in the passage below yourself, from its statement alone, using standard mathematics. Show brief working. End with exactly one line of the form:
FINAL: <the final value only>

Passage:
${passages}

Task: ${question}

Solution:`
}
