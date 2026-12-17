// Edge-safe signed "this login may use this portal" token, so the middleware does not query the
// database on every request. Signed with the service key (never sent to the browser); it expires
// quickly, so removing someone's access takes effect within a few minutes at most.

const enc = new TextEncoder()
export const ACCESS_TTL_SECONDS = 60
const ACCESS_TOKEN_VERSION = "2"

async function sign(message: string): Promise<string> {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message))
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("")
}

export const accessCookieName = (portal: string) => `kp_access_${portal}`

export async function makeAccessToken(userId: string, portal: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ACCESS_TTL_SECONDS
  return `${exp}.${await sign(`${ACCESS_TOKEN_VERSION}|${userId}|${portal}|${exp}`)}`
}

export async function hasValidAccessToken(token: string | undefined, userId: string, portal: string): Promise<boolean> {
  if (!token || !process.env.SUPABASE_SERVICE_ROLE_KEY) return false
  const [exp, mac] = token.split(".")
  if (!exp || !mac || Number(exp) < Math.floor(Date.now() / 1000)) return false
  return (await sign(`${ACCESS_TOKEN_VERSION}|${userId}|${portal}|${exp}`)) === mac
}

// ---- Factory-location token ------------------------------------------------------------------
// Verify the factory location once per login, not every ten minutes. The proof is
// bound to Supabase's stable session_id (unchanged by access-token refresh).
// Auth and portal membership are still checked independently on every request.
// This is cookie retention, NOT an authorization lifetime: a new login cannot reuse it.
export const GEO_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60
export const geoCookieName = (portal: string) => `kp_geo_${portal}`

/** Only use AFTER auth.getUser() verifies the current user; this does not verify a JWT. */
export function loginSessionId(accessToken: string | undefined, userId: string): string | null {
  try {
    const payload = accessToken?.split(".")[1]
    if (!payload) return null
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")))
    return claims.sub === userId && typeof claims.session_id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claims.session_id)
      ? claims.session_id : null
  } catch {
    return null
  }
}

export async function makeGeoToken(userId: string, portal: string, sessionId: string): Promise<string> {
  if (!sessionId || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Cannot issue location proof without a login session and signing key")
  return `3.${await sign(`geo3|${userId}|${portal}|${sessionId}`)}`
}

export async function hasValidGeoToken(token: string | undefined, userId: string, portal: string, sessionId: string | null): Promise<boolean> {
  if (!token || !sessionId || !process.env.SUPABASE_SERVICE_ROLE_KEY) return false
  return token === await makeGeoToken(userId, portal, sessionId)
}
