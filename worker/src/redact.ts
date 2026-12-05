// The one redaction step for every string that can reach a log line, a Discord alert or a
// client-visible error (v1.6, Phase 10). Two layers:
//  1. exact secrets — the request's own BYOK key, GEMINI_API_KEY, DISCORD_WEBHOOK_URL —
//     replaced wherever they appear, whatever their shape;
//  2. secret-shaped strings as a backstop for keys we were never told about (OpenAI's masked
//     "sk-abcd***wxyz" echo, another provider's key quoted in an error).
// Exact secrets run first so a pattern can't cut a key in half and leave its tail behind.

export const REDACTED = '[redacted]'

// sk- also covers sk-ant- (Anthropic), sk-or- (OpenRouter), sk-proj- (OpenAI); xai- is
// Grok; AIza is Google; gsk_ is Groq; a Bearer token in any quoted header; a Discord
// webhook URL (its path carries the webhook's id and token). Token characters only (no
// quotes or spaces), so redacting a JSON string leaves it valid JSON.
const SECRET_PATTERN =
  /\b(?:sk|xai)-[\w*.-]{6,}|\bAIza[\w-]{10,}|\bgsk_\w{10,}|\b[Bb]earer\s+[\w.~+/=-]+|https?:\/\/(?:[\w-]+\.)*discord(?:app)?\.com\/api\/webhooks\/[\w/-]*/g

// Shorter than the Worker's smallest accepted key (validate.ts MIN_API_KEY_LENGTH): never
// treated as a secret, so an empty or unset value can't blank out ordinary text.
const MIN_SECRET_LENGTH = 8

export function redact(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text
  for (const secret of secrets) {
    if (secret && secret.length >= MIN_SECRET_LENGTH) out = out.replaceAll(secret, REDACTED)
  }
  return out.replace(SECRET_PATTERN, REDACTED)
}
