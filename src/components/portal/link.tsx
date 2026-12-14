"use client"

import NextLink from "next/link"
import { forwardRef, type ComponentProps } from "react"

import { portalHref } from "@/lib/portal/shared"
import { usePortal } from "@/components/portal/portal-context"
import { confirmNavigation } from "@/lib/unsaved-changes"

/** next/link that keeps navigation inside the current portal (/cookers/… for Cookers). */
const Link = forwardRef<HTMLAnchorElement, ComponentProps<typeof NextLink>>(function PortalLink({ href, onNavigate, ...props }, ref) {
  const portal = usePortal()
  const resolved =
    typeof href === "string"
      ? portalHref(portal, href)
      : href.pathname
        ? { ...href, pathname: portalHref(portal, href.pathname) }
        : href
  return <NextLink ref={ref} href={resolved} {...props} onNavigate={event => {
    onNavigate?.(event)
    if (!confirmNavigation()) event.preventDefault()
  }} />
})

export default Link
