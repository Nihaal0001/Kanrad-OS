"use client"

import NextLink from "next/link"
import { forwardRef, type ComponentProps } from "react"

import { portalHref } from "@/lib/portal/shared"
import { usePortal } from "@/components/portal/portal-context"

/** next/link that keeps navigation inside the current portal (/cookers/… for Cookers). */
const Link = forwardRef<HTMLAnchorElement, ComponentProps<typeof NextLink>>(function PortalLink({ href, ...props }, ref) {
  const portal = usePortal()
  const resolved =
    typeof href === "string"
      ? portalHref(portal, href)
      : href.pathname
        ? { ...href, pathname: portalHref(portal, href.pathname) }
        : href
  return <NextLink ref={ref} href={resolved} {...props} />
})

export default Link
