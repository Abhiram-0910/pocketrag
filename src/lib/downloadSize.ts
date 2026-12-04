// v1.5: what the first question or upload downloads, in bytes, measured from the pinned files
// (searchModels.ts revisions, ortPin.ts's ONNX Runtime build). downloadSize.test.ts fails if
// a pin moves without these being re-measured. Shown before the first model fetch.

// multilingual-e5-small @761b726d: onnx/model_quantized.onnx 118,308,185 + tokenizer.json
// 17,082,730 + config.json 658 + tokenizer_config.json 443; ONNX Runtime asyncify pair
// (Chromium/Firefox): .wasm 23,567,050 + .mjs 47,389.
export const SEARCH_DOWNLOAD_BYTES = 118_308_185 + 17_082_730 + 658 + 443 + 23_567_050 + 47_389
// ms-marco-MiniLM-L-2-v2 @b84c4fa7, on the first English question: model 15,772,586 +
// tokenizer.json 711,396 + config.json 824 + tokenizer_config.json 1,242.
export const RERANK_DOWNLOAD_BYTES = 15_772_586 + 711_396 + 824 + 1_242

/** Whether the search model is already in transformers.js's Cache Storage (no download). */
export async function isSearchModelCached(modelId: string, revision: string): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false
    const cache = await caches.open('transformers-cache')
    const keys = await cache.keys()
    return keys.some((r) => r.url.includes(`${modelId}/resolve/${revision}/onnx/model_quantized.onnx`))
  } catch {
    return false
  }
}
