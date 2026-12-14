"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import Link from "@/components/portal/link"

import { usePortalHref } from "@/components/portal/portal-context"

// Check reachability while visible; never queue writes or reset forms on reconnect.
export function KeepAlive() {
  const href = usePortalHref()
  const [status, setStatus] = useState<"online" | "offline" | "unavailable" | "access">("online")
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let disposed = false
    let checking = false
    let controller: AbortController | null = null
    const ping = async () => {
      if (checking) return
      if (!navigator.onLine) { if (!disposed) setStatus("offline"); return }
      checking = true
      controller = new AbortController()
      const timeout = setTimeout(() => controller?.abort(), 8000)
      try {
        const response = await fetch(href("/api/ping"), { cache: "no-store", signal: controller.signal })
        const json = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null
        if (!disposed) setStatus(response.redirected || response.status === 401 || response.status === 403 ? "access" : response.ok && json?.ok === true ? "online" : "unavailable")
      } catch { if (!disposed) setStatus(navigator.onLine ? "unavailable" : "offline") }
      finally { clearTimeout(timeout); checking = false }
    }
    const offline = () => setStatus("offline")
    void ping()
    const id = setInterval(() => { if (document.visibilityState === "visible") void ping() }, 60_000)
    window.addEventListener("offline", offline)
    window.addEventListener("online", ping)
    return () => {
      disposed = true; controller?.abort(); clearInterval(id)
      window.removeEventListener("offline", offline); window.removeEventListener("online", ping)
    }
  }, [href, retry])

  if (status === "online") return null
  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-4 py-2 text-sm">
      <p>{status === "offline" ? "No internet connection. Keep unsaved forms open; entries cannot be saved offline."
        : status === "access" ? "Your session or factory access needs verification. Keep unsaved forms open before re-verifying."
        : "The server is not responding. Keep unsaved forms open and check any recent save before submitting again."}</p>
      <div className="flex flex-wrap gap-2">
        {status === "access" && <Button asChild type="button" size="sm" variant="outline">
          <Link href="/auth/login" target="_blank" rel="noopener noreferrer">Verify access in new tab</Link>
        </Button>}
        <Button type="button" size="sm" variant="outline" onClick={() => setRetry(value => value + 1)}>Check connection</Button>
      </div>
    </div>
  )
}
