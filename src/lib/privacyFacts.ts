// Lists the privacy page states as facts. privacyFacts.test.ts fails if any drifts from
// the code it describes (localStorage keys in src/, the Worker's region set).

// Every localStorage key this app writes, and what it holds.
export const LOCAL_STORAGE_KEYS: readonly { key: string; holds: string }[] = [
  { key: 'pocketrag:has-visited-app', holds: "that you've opened the app before, so the intro page is skipped" },
  { key: 'pocketrag:diagram-images-enabled', holds: 'whether the diagram images switch is on' },
  { key: 'pocketrag:web-search-enabled', holds: 'whether the web search switch is on' },
  { key: 'pocketrag:keep-pdf', holds: 'whether new PDFs are kept on this device (on unless you switch it off)' },
  { key: 'pocketrag:device-only', holds: 'whether This device only is on' },
  { key: 'pocketrag:ai-fill', holds: 'whether Let AI fill gaps is on (on unless you switch it off)' },
  { key: 'pocketrag:verify-book', holds: 'whether Check book answers is on' },
]

// What one answer request can carry from your documents (v1.7+ units; the Worker enforces the
// same caps: worker/src/validate.ts MAX_CHUNKS × MAX_CHUNK_TEXT_LENGTH).
export const ANSWER_PASSAGES = 5
export const ANSWER_PASSAGE_CHARS = 2000
export const ANSWER_DOCUMENT_CHARS = ANSWER_PASSAGES * ANSWER_PASSAGE_CHARS

// Countries where the free shared tier is refused (a copy of worker/src/region.ts's
// RESTRICTED_COUNTRIES; the frontend never imports Worker code).
export const REGION_RESTRICTED_COUNTRIES: readonly string[] = [
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO',
  'CH',
  'GB',
]

// The shared tier's pinned model (a copy of worker/src/providers/gemini.ts DEFAULT_SHARED_MODEL).
export const SHARED_MODEL = 'gemini-3.5-flash-lite'

export const REPO_URL = 'https://github.com/Abhiram-0910/pocketrag'
export const ISSUES_URL = `${REPO_URL}/issues`
