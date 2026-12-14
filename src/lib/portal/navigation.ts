"use client"

import { useRouter as useNextRouter, usePathname as useNextPathname } from "next/navigation"
import { useMemo } from "react"

import { portalHref, stripPortalPrefix } from "@/lib/portal/shared"
import { usePortal } from "@/components/portal/portal-context"
import { confirmNavigation } from "@/lib/unsaved-changes"

/** next/navigation's useRouter, but push/replace/prefetch stay inside the current portal. */
export function useRouter() {
  const router = useNextRouter()
  const portal = usePortal()
  return useMemo(
    () => ({
      ...router,
      push: (href: string, options?: Parameters<typeof router.push>[1]) => { if (confirmNavigation()) router.push(portalHref(portal, href), options) },
      replace: (href: string, options?: Parameters<typeof router.replace>[1]) => { if (confirmNavigation()) router.replace(portalHref(portal, href), options) },
      back: () => { if (confirmNavigation()) router.back() },
      forward: () => { if (confirmNavigation()) router.forward() },
      prefetch: (href: string, options?: Parameters<typeof router.prefetch>[1]) => router.prefetch(portalHref(portal, href), options),
    }),
    [router, portal]
  )
}

/** The page path without the /cookers prefix, so nav highlighting works the same in both portals. */
export function usePathname() {
  return stripPortalPrefix(useNextPathname())
}
