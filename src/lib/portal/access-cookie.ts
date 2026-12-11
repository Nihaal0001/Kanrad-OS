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
// Staff who are not admins may only use the ERP from inside the factory. A short-lived signed token
// says "this login was verified inside the factory (or is an admin) recently". The proxy refuses
// every request without a valid one, so the check is enforced on the server, not in the page.
export const GEO_TTL_SECONDS = 600
export const geoCookieName = (portal: string) => `kp_geo_${portal}`

export async function makeGeoToken(userId: string, portal: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + GEO_TTL_SECONDS
  return `${exp}.${await sign(`geo|${userId}|${portal}|${exp}`)}`
}

export async function hasValidGeoToken(token: string | undefined, userId: string, portal: string): Promise<boolean> {
  if (!token || !process.env.SUPABASE_SERVICE_ROLE_KEY) return false
  const [exp, mac] = token.split(".")
  if (!exp || !mac || Number(exp) < Math.floor(Date.now() / 1000)) return false
  return (await sign(`geo|${userId}|${portal}|${exp}`)) === mac
}
