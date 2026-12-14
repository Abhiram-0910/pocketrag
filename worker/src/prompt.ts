import type { HistoryTurn, InputChunk, PromptFlags } from './validate'

/**
 * Grounded-QA prompt: answer only from the passages (and the attached image), cite the document + page, admit gaps instead of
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
 */
export function buildPrompt(
  question: string,
  chunks: InputChunk[],
  labelOf: Map<string, number>,
  history: HistoryTurn[] = [],
  hasImage: boolean = false,
  followMethod: boolean = false,
  flags: Partial<PromptFlags> = {},
): string {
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

  const sourceRule = hasImage ? 'the passages and the attached image' : 'the passages'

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
