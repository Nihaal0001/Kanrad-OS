"use client"

import { createContext, useCallback, useContext } from "react"

import { portalHref, type Portal } from "@/lib/portal/shared"

const PortalContext = createContext<Portal>("houseware")

export function PortalProvider({ portal, children }: { portal: Portal; children: React.ReactNode }) {
  return <PortalContext.Provider value={portal}>{children}</PortalContext.Provider>
}

export const usePortal = () => useContext(PortalContext)

/** Turns an in-app path into one inside the current portal — use for fetch(), <a>, window.location. */
export function usePortalHref() {
  const portal = usePortal()
  return useCallback((href: string) => portalHref(portal, href), [portal])
}
