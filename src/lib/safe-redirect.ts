// One validator for every "go back to where you were" destination (?next=...). Only same-site,
// in-app paths pass: exactly one leading "/", no backslashes, no control characters, no scheme/host
// tricks, in the raw form or after (repeated) percent-decoding. Anything else falls back.

const MAX_DECODE_ROUNDS = 3

function decodeRounds(value: string): string[] | null {
  const forms = [value]
  let current = value
  for (let i = 0; i < MAX_DECODE_ROUNDS; i++) {
    let next: string
    try { next = decodeURIComponent(current) } catch { return null } // malformed encoding → reject
    if (next === current) break
    forms.push(next)
    current = next
  }
  return forms
}

/** True only for a safe same-origin path such as "/orders?x=1#top". */
export function isSafeInternalPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false
  const forms = decodeRounds(value)
  if (!forms) return false
  for (const form of forms) {
    if (!form.startsWith("/")) return false
    if (form.startsWith("//")) return false // protocol-relative
    if (form.includes("\\")) return false // browsers treat "\" like "/" ("/\evil.com")
    if (/[\u0000-\u001f\u007f]/.test(form)) return false // tabs/newlines are stripped by URL parsers ("/\t/evil.com")
  }
  // Final proof: resolving against a dummy origin must stay on that origin
  try {
    const base = "http://internal.invalid"
    return new URL(value, base).origin === base
  } catch {
    return false
  }
}

/** The path if it is a safe internal path, otherwise the fallback (default "/"). */
export function safeInternalPath(value: unknown, fallback = "/"): string {
  return isSafeInternalPath(value) ? value : fallback
}
