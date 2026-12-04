import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RERANK_DOWNLOAD_BYTES, SEARCH_DOWNLOAD_BYTES } from './downloadSize'
import { EMBEDDING_MODEL, RERANK_MODEL } from './searchModels'

const root = join(__dirname, '../..')
const size = (p: string) => statSync(join(root, p)).size
const cache = (id: string, rev: string, f: string) => `eval/.cache/${id}/${rev}/${f}`
const MODEL_FILES = ['onnx/model_quantized.onnx', 'tokenizer.json', 'config.json', 'tokenizer_config.json']

describe('first-run download size', () => {
  // The model files are in eval/.cache once `npm run eval` has run (git-ignored).
  it.skipIf(!existsSync(join(root, 'eval/.cache')))('matches the pinned files byte for byte', () => {
    const ort = ['ort-wasm-simd-threaded.asyncify.wasm', 'ort-wasm-simd-threaded.asyncify.mjs'].map((f) => size(`node_modules/onnxruntime-web/dist/${f}`))
    const e5 = MODEL_FILES.map((f) => size(cache(EMBEDDING_MODEL.id, EMBEDDING_MODEL.revision, f)))
    const rerank = MODEL_FILES.map((f) => size(cache(RERANK_MODEL.id, RERANK_MODEL.revision, f)))
    expect([...e5, ...ort].reduce((a, b) => a + b)).toBe(SEARCH_DOWNLOAD_BYTES)
    expect(rerank.reduce((a, b) => a + b)).toBe(RERANK_DOWNLOAD_BYTES)
  })
})
