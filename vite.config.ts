/// <reference types="vitest/config" />
import { defaultClientConditions, defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// v1.7: pdf.js ships its worker with a trailing `//# sourceMappingURL=pdf.worker.mjs.map`, but
// the map isn't deployed, so DevTools' fetch of it is refused by the CSP and logged as an
// error on every page. Strip the comment from the emitted worker; no CSP change.
const stripPdfWorkerSourceMap = (): Plugin => ({
  name: 'strip-pdf-worker-sourcemap',
  apply: 'build',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type === 'asset' && /pdf\.worker[^/]*\.mjs$/.test(file.fileName)) {
        file.source = String(file.source).replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n')
      }
    }
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), stripPdfWorkerSourceMap()],
  // onnxruntime-web's default ("bundle") entry carries a new URL() fallback that makes
  // Vite emit its ~22.5 MiB asyncify wasm into dist/, though transformers.js always loads
  // ORT from jsDelivr instead (src/workers/ortPin.ts). This export condition picks ORT's
  // entry without that fallback, so the unused copy isn't deployed. It changes nothing
  // about where ORT loads from or how it's checked: the jsDelivr files are not
  // integrity-checked either way.
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
