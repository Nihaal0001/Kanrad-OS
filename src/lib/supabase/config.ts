// Single source of truth for which Supabase project this deployment talks to.
// NEXT_PUBLIC_* values are inlined at build time, so each property access must
// stay a literal `process.env.NEXT_PUBLIC_…` reference.

export function supabaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set")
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
