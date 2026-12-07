// v1.9 (Phase 13a): controls taken out of the main UI. Their code stays; with the flag off
// the feature never runs (the gate is in useAskFlow, not just the hidden control). See TODO.md.

/** Milestone 12: "Allow Gemini to search the web" (BYOK Gemini only). Never verified live. */
export const WEB_SEARCH_UI = false
/** Milestone 10: send one page image when a matched passage looks like a diagram (shared tier). */
export const PAGE_IMAGE_UI = false
/** v1.8: "Check book answers" (two extra solves; 7.7% false disagreements in the sweep). */
export const VERIFY_UI = false

/** Shown in Settings › About. */
export const APP_VERSION = '1.9.0'
