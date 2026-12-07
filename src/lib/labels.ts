// v1.9: small display strings shared by more than one component.

export const BACKEND_LABEL: Record<string, string> = {
  webgpu: 'WebGPU',
  'wasm-unavailable': 'WASM (WebGPU unavailable)',
  'wasm-failed': 'WASM (WebGPU failed at runtime)',
}

/** "p. 20 · PDF page 26" (printed label and PDF index), or "PDF page 26" without a label. */
export function sourcePageLabel(page: number, labels: readonly (string | null)[] | undefined): string {
  const label = labels?.[page - 1]
  return label && label !== String(page) ? `p. ${label} · PDF page ${page}` : `PDF page ${page}`
}
