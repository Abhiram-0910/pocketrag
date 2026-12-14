// v1.8 answer setting, in Settings. Stored per browser; storage that can't be read falls back
// to the default.
//  - "Let AI fill gaps" (allowGeneral): ON by default. The model may answer beyond your notes,
//    and everything it adds is labelled AI.
const AI_FILL_KEY = 'pocketrag:ai-fill'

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
