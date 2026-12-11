// Single source of truth for which Supabase project this deployment talks to.
// NEXT_PUBLIC_* values are inlined at build time, so each property access must
// stay a literal `process.env.NEXT_PUBLIC_…` reference.

export function supabaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set")
  // Fail closed: when EXPECTED_SUPABASE_PROJECT_REF is set for this deployment scope
  // (Preview = staging ref, Production = production ref) any other project is refused.
  const expected = process.env.EXPECTED_SUPABASE_PROJECT_REF
  if (expected && supabaseProjectRef(url) !== expected) {
    throw new Error("Supabase project does not match EXPECTED_SUPABASE_PROJECT_REF for this deployment")
  }
  return url
}

export function supabaseAnonKey(): string {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!key) throw new Error("NEXT_PUBLIC_SUPABASE_ANON_KEY is not set")
  return key
}

/** Project ref taken from the configured URL (the first host label). */
export function supabaseProjectRef(url: string = supabaseUrl()): string {
  return new URL(url).hostname.split(".")[0]
}
