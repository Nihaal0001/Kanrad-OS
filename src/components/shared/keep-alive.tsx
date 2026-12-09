"use client"

import { useEffect } from "react"

import { usePortalHref } from "@/components/portal/portal-context"

// Pings the server every 4 minutes while the user is active to prevent cold starts
export function KeepAlive() {
  const href = usePortalHref()
  useEffect(() => {
    const ping = () => fetch(href("/api/ping")).catch(() => null)
    ping() // immediate ping on mount
    const id = setInterval(ping, 4 * 60 * 1000) // every 4 minutes
    return () => clearInterval(id)
  }, [href])

  return null
}
