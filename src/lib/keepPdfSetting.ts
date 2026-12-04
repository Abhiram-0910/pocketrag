// v1.5: whether new PDFs are kept on this device (fileStore.ts). On by default: anything
// but an explicit 'false' reads as on. Turning it off also removes the copies already kept.
const STORAGE_KEY = 'pocketrag:keep-pdf'

export function getKeepPdf(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setKeepPdf(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(on))
  } catch {
    // Storage blocked: the switch still applies for this tab via the caller's state.
  }
}
