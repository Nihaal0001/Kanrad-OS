"use client"

import NextLink from "next/link"
import { forwardRef, useState, type ComponentProps } from "react"

import { portalHref } from "@/lib/portal/shared"
import { usePortal } from "@/components/portal/portal-context"
import { confirmNavigation } from "@/lib/unsaved-changes"

/** next/link that keeps navigation inside the current portal (/cookers/… for Cookers). */
const Link = forwardRef<HTMLAnchorElement, ComponentProps<typeof NextLink>>(function PortalLink({ href, onNavigate, prefetch, onPointerEnter, onFocus, onTouchStart, ...props }, ref) {
  const portal = usePortal()
  // Don't compete with the current page by fetching every visible table/sidebar link.
  // Intent enables Next's normal shell prefetch, not a forced full data render.
  const [intent, setIntent] = useState(false)
  const resolved =
    typeof href === "string"
      ? portalHref(portal, href)
      : href.pathname
        ? { ...href, pathname: portalHref(portal, href.pathname) }
        : href
  return <NextLink ref={ref} href={resolved} {...props}
    prefetch={prefetch === undefined ? (intent ? null : false) : prefetch}
    onPointerEnter={event => { onPointerEnter?.(event); if (event.pointerType === "mouse") setIntent(true) }}
    onFocus={event => { onFocus?.(event); setIntent(true) }}
    onTouchStart={event => { onTouchStart?.(event); setIntent(true) }}
    onNavigate={event => {
      onNavigate?.(event)
      if (!confirmNavigation()) event.preventDefault()
    }} />
})

export default Link
