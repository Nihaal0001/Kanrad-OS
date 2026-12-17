import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"

import { COOKER_PREFIX, PORTAL_HEADER, isCookerPath, stripPortalPrefix } from "@/lib/portal/shared"
import {
  accessCookieName, hasValidAccessToken, makeAccessToken, ACCESS_TTL_SECONDS,
  geoCookieName, hasValidGeoToken, makeGeoToken, loginSessionId, GEO_COOKIE_MAX_AGE_SECONDS,
} from "@/lib/portal/access-cookie"
import { supabaseUrl, supabaseAnonKey } from "@/lib/supabase/config"

export async function proxy(request: NextRequest) {
  // The portal comes ONLY from the URL. Anything a client sends in x-portal is discarded.
  const cooker = isCookerPath(request.nextUrl.pathname)
  const pathname = stripPortalPrefix(request.nextUrl.pathname)
  const base = cooker ? COOKER_PREFIX : ""

  // Cooker URLs are served by the same pages, rewritten to their root path with the portal header set
  const respond = () => {
    const headers = new Headers(request.headers) // read late so refreshed auth cookies are included
    headers.delete(PORTAL_HEADER)
    if (!cooker) return NextResponse.next({ request: { headers } })
    headers.set(PORTAL_HEADER, "cooker")
    const url = request.nextUrl.clone()
    url.pathname = pathname
    return NextResponse.rewrite(url, { request: { headers } })
  }

  let supabaseResponse = respond()

  const supabase = createServerClient(
    supabaseUrl(),
    supabaseAnonKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = respond()
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Refresh the session — IMPORTANT: do not remove this call
  const { data: { user } } = await supabase.auth.getUser()

  // Public API routes that don't require authentication (add new ones here explicitly)
  const PUBLIC_API_ROUTES: string[] = ["/api/kiosk", "/api/cron", "/api/admin/revalidate", "/api/auth/login", "/api/auth/logout", "/api/health"]
  const isPublicApi = PUBLIC_API_ROUTES.some((r) => pathname.startsWith(r))

  // All sections share one login URL; access is routed by active memberships after sign-in.
  if (!user && !pathname.startsWith("/auth") && !pathname.startsWith("/kiosk") && !pathname.startsWith("/portal") && !pathname.startsWith("/scan") && !pathname.startsWith("/print") && !pathname.startsWith("/not-authorized") && !isPublicApi) {
    return NextResponse.redirect(new URL("/auth/login", request.url))
  }

  const hasCookerAccess = async () => {
    if (!user) return false
    const { data, error } = await supabase.schema("cooker").from("profiles")
      .select("id").eq("auth_id", user.id).eq("is_active", true).maybeSingle()
    return !error && !!data
  }

  // Each portal admits only logins that have a profile in THAT portal, checked before any page or API
  // runs (a layout check alone is too late — pages fetch their data in parallel with it).
  // Both portals require an active profile. A lookup error must fail closed.
  const isOpenPath =
    pathname.startsWith("/auth") || pathname.startsWith("/not-authorized") || pathname.startsWith("/api/auth") ||
    pathname.startsWith("/kiosk") || pathname.startsWith("/portal") || pathname.startsWith("/scan") ||
    pathname.startsWith("/print") || isPublicApi
  if (user && !isOpenPath) {
    const portalName = cooker ? "cooker" : "houseware"
    const { data: { session } } = await supabase.auth.getSession()
    const sessionId = loginSessionId(session?.access_token, user.id)
    const cookieName = accessCookieName(portalName)
    if (!(await hasValidAccessToken(request.cookies.get(cookieName)?.value, user.id, portalName))) {
      let allowed: boolean
      let isAdmin = false
      try {
        const { data, error } = await supabase
          .schema(cooker ? "cooker" : "public")
          .from("profiles")
          .select("is_active, role")
          .eq("auth_id", user.id)
          .maybeSingle()
        if (error) allowed = false
        else allowed = !!data && data.is_active !== false
        isAdmin = !!data && data.is_active !== false && data.role === "admin"
      } catch {
        allowed = false
      }
      if (!allowed) {
        if (!cooker && pathname === "/" && await hasCookerAccess()) {
          return NextResponse.redirect(new URL(COOKER_PREFIX, request.url))
        }
        return NextResponse.redirect(new URL(`${base}/not-authorized`, request.url))
      }
      supabaseResponse.cookies.set(cookieName, await makeAccessToken(user.id, portalName), {
        httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: ACCESS_TTL_SECONDS,
      })
      // Admins are exempt from the factory-location rule, so they get the location token with access
      if (isAdmin && sessionId) {
        const proof = await makeGeoToken(user.id, portalName, sessionId)
        supabaseResponse.cookies.set(geoCookieName(portalName), proof, {
          httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: GEO_COOKIE_MAX_AGE_SECONDS,
        })
        request.cookies.set(geoCookieName(portalName), proof)
      }
    }

    // Staff verify once for this authenticated login; token refresh does not prompt again.
    // Admins get the token above; if they somehow lack it, the check page issues it instantly.
    const geoExempt = pathname.startsWith("/location-check") || pathname.startsWith("/api/geo")
    if (!geoExempt && !(await hasValidGeoToken(request.cookies.get(geoCookieName(portalName))?.value, user.id, portalName, sessionId))) {
      if (request.method !== "GET" || pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Location check required — you must be inside the factory." }, { status: 403 })
      }
      const dest = new URL(`${base}/location-check`, request.url)
      dest.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search)
      return NextResponse.redirect(dest)
    }
  }

  // An existing Cooker-only session entered through the common login goes to Cookers.
  if (user && pathname.startsWith("/auth") && pathname !== "/auth/set-password") {
    if (!cooker && pathname === "/auth/login") {
      const { data: houseware, error } = await supabase.schema("public").from("profiles")
        .select("id").eq("auth_id", user.id).eq("is_active", true).maybeSingle()
      if (!error && !houseware && await hasCookerAccess()) {
        return NextResponse.redirect(new URL(COOKER_PREFIX, request.url))
      }
    }
    return NextResponse.redirect(new URL(base || "/", request.url))
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    // Skip Next.js internals, static files, and images
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
}
