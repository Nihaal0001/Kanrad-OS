"use client"

import { useCallback, useEffect, useState } from "react"

import { usePortalHref } from "@/components/portal/portal-context"

type State = "checking" | "denied" | "weak" | "outside" | "error"

export function LocationCheck() {
  const href = usePortalHref()
  const [state, setState] = useState<State>("checking")
  const [distance, setDistance] = useState<number | null>(null)

  const goNext = useCallback(() => {
    const next = new URLSearchParams(window.location.search).get("next") || "/"
    // Only same-site paths — never bounce to an outside address
    window.location.replace(next.startsWith("/") && !next.startsWith("//") ? next : href("/"))
  }, [href])

  const run = useCallback(async () => {
    setState("checking")
    // Admins (and an unset factory location) pass without ever asking for GPS
    try {
      const probe = await fetch(href("/api/geo/verify"), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ probe: true }),
      })
      const pj = await probe.json().catch(() => ({}))
      if (probe.ok && pj.ok) return goNext()
    } catch { /* fall through to the GPS check */ }
    if (!navigator.geolocation) return setState("denied")
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(href("/api/geo/verify"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lat: pos.coords.latitude, long: pos.coords.longitude, accuracy: pos.coords.accuracy }),
          })
          const json = await res.json().catch(() => ({}))
          if (res.ok && json.ok) {
            goNext()
            return
          }
          if (json.reason === "outside") { setDistance(json.distance ?? null); setState("outside") }
          else if (json.reason === "weak_signal") setState("weak")
          else setState("error")
        } catch {
          setState("error")
        }
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? "denied" : "weak"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    )
  }, [href, goNext])

  useEffect(() => { run() }, [run])

  const message: Record<State, { title: string; body: string }> = {
    checking: { title: "Checking your location…", body: "Please allow location access if your browser asks." },
    denied: { title: "Location is turned off", body: "Allow location for this site in your browser settings, then try again. The ERP only works from inside the factory." },
    weak: { title: "Cannot get a clear location", body: "Move near a window or open area and try again." },
    outside: { title: "You are outside the factory", body: `The ERP can only be used inside the factory.${distance ? ` You appear to be about ${distance} m away.` : ""}` },
    error: { title: "Something went wrong", body: "Please try again." },
  }
  const m = message[state]

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center space-y-3 p-8 max-w-sm">
        <h1 className="text-2xl font-bold">{m.title}</h1>
        <p className="text-muted-foreground">{m.body}</p>
        {state !== "checking" && (
          <button onClick={run} className="mt-4 rounded-md border px-4 py-2 text-sm">Try again</button>
        )}
      </div>
    </div>
  )
}
