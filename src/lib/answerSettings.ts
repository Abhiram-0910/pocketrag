// v1.8 answer settings (Phase 13 moves them into Settings). Stored per browser; storage that
// can't be read falls back to the default.
//  - "Let AI fill gaps" (allowGeneral): ON by default. The model may answer beyond your notes,
//    and everything it adds is labelled AI.
//  - "Check book answers" (verify): OFF by default. The v1.8 sweep over math.pdf (AGENTS.md,
//    eval/results/verify.json): one solve per problem disagreed with the book on 28% of the
//    problems it could check, mostly book values the PDF text garbles; with two solves that
//    must agree (what ships), 1 of 13 (7.7%), and that one is a misread book value. Opt-in
//    until book-value extraction is reliable.
const AI_FILL_KEY = 'pocketrag:ai-fill'
const VERIFY_KEY = 'pocketrag:verify-book'

function read(key: string, fallback: boolean): boolean {
  try {
    const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(key)
    return v === null ? fallback : v === 'true'
  } catch {
    return fallback
  }
}
function write(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, String(on))
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

export const getAiFill = () => read(AI_FILL_KEY, true)
export const setAiFill = (on: boolean) => write(AI_FILL_KEY, on)
export const getVerifyBook = () => read(VERIFY_KEY, false)
export const setVerifyBook = (on: boolean) => write(VERIFY_KEY, on)
