// v1.5 "This device only": retrieval, the verbatim block and the top passages, and no model
// call. egress.ts refuses every Worker request (answer, OCR, BYOK model list) while it's on,
// so the mode is enforced where requests are made, not only in the UI. Off by default; any
// value but 'true' reads as off. Model downloads from Hugging Face still happen (they carry
// nothing from you, and search needs them).
const STORAGE_KEY = 'pocketrag:device-only'

export function getDeviceOnly(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function setDeviceOnly(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(on))
  } catch {
    // Storage blocked: the mode can't be turned on durably, and egress.ts reads it from here.
  }
}

/** What egressFetch/egressStream throw in this mode, before any network call. */
export class DeviceOnlyError extends Error {
  constructor() {
    super('This device only is on: nothing is sent.')
    this.name = 'DeviceOnlyError'
  }
}
