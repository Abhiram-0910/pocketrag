// Copy shared by the answer card (TurnAnswer) and the PDF export. v1.8: the answer's status
// ("Answered from your notes", …) is computed per answer (provenance.ts STATUS_TEXT); the
// v1.0-v1.7 constant grounded/ungrounded lines are gone.
// A grounded answer is never stored (Gemini terms — SECURITY_REVIEW.md §1.1); after a
// reload only this placeholder is left.
export const NOT_RETAINED_TEXT = 'Web-grounded answer, not retained (Google terms)'
