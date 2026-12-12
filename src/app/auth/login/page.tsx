"use client"

import { useState } from "react"
import { Eye, EyeOff, Loader2 } from "lucide-react"
import { usePortal, usePortalHref } from "@/components/portal/portal-context"
import { portalHome } from "@/lib/login-routing"
import type { Portal } from "@/lib/portal/shared"

export default function LoginPage() {
  const portal = usePortal()
  const href = usePortalHref()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const [availablePortals, setAvailablePortals] = useState<Portal[] | null>(null)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setError("")
    setLoading(true)
    try {
      const response = await fetch(href("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        setError(data.error ?? "Sign-in failed. Check your email and password.")
        return
      }
      setPassword("")
      if (data.portals?.length === 2) {
        setAvailablePortals(data.portals)
        return
      }
      window.location.assign(data.destination ?? href("/"))
    } catch {
      setError("Could not connect. Check your internet connection and try again.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="grid min-h-screen bg-[#fffaf7] text-stone-950 dark:bg-background dark:text-foreground lg:grid-cols-[minmax(340px,42%)_1fr]">
      <section className="relative flex min-h-64 flex-col justify-between overflow-hidden bg-brand-orange p-8 text-stone-950 dark:bg-orange-700 dark:text-white sm:p-10 lg:min-h-screen lg:p-14">
        <div className="pointer-events-none absolute -right-20 -top-20 hidden h-80 w-80 rounded-full border-[42px] border-white/25 lg:block" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-28 -left-24 hidden h-80 w-80 rounded-full border-[42px] border-white/20 lg:block" aria-hidden="true" />
        <div className="relative flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white font-serif text-xl font-bold text-stone-950">K</span>
          <span className="font-serif text-xl font-bold tracking-widest">KANRAD</span>
          {portal === "cooker" && <span className="rounded-full bg-stone-950 px-2.5 py-1 text-[10px] font-bold tracking-wider text-white">COOKERS</span>}
        </div>
        <div className="relative mt-14 max-w-md lg:mt-0">
          <p className="mb-3 text-xs font-bold uppercase tracking-[0.24em]">Factory workspace</p>
          <h1 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl lg:text-5xl">Your work, clearly in view.</h1>
          <p className="mt-5 max-w-sm text-sm leading-6 text-stone-800 dark:text-orange-50 sm:text-base">Orders, production, inventory and finance in one place.</p>
        </div>
        <p className="relative hidden text-xs font-medium text-stone-800 dark:text-orange-50 lg:block">Kanrad ERP</p>
      </section>

      <section className="flex items-center justify-center px-6 py-12 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-orange-800 dark:text-orange-300">Kanrad ERP</p>
            <h2 className="text-3xl font-bold tracking-tight">{availablePortals ? "Choose your section" : "Sign in"}</h2>
            <p className="mt-2 text-sm text-stone-600 dark:text-muted-foreground">{availablePortals ? "You have access to both sections." : "Use the same Kanrad login for Houseware and Cookers."}</p>
          </div>

          {error && <div role="alert" className="mb-5 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}

          {availablePortals ? (
            <div className="space-y-3">
              {availablePortals.map((section) => (
                <button key={section} type="button" onClick={() => window.location.assign(portalHome(section))}
                  className="flex h-12 w-full items-center justify-between rounded-lg border border-orange-300 bg-orange-50 px-4 text-sm font-semibold text-stone-950 transition-colors hover:bg-orange-100 dark:border-orange-700 dark:bg-card dark:text-foreground dark:hover:bg-accent">
                  {section === "cooker" ? "Cookers" : "Houseware"}
                  <span aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          ) : <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <label htmlFor="login-email" className="block text-sm font-semibold">Email address</label>
              <input id="login-email" type="email" autoComplete="email" required placeholder="you@kanrad.in"
                value={email} onChange={(event) => setEmail(event.target.value)}
                className="h-12 w-full rounded-lg border border-stone-300 bg-white px-4 text-sm text-stone-950 placeholder:text-stone-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 dark:border-input dark:bg-card dark:text-foreground dark:placeholder:text-muted-foreground dark:focus-visible:ring-orange-400" />
            </div>
            <div className="space-y-2">
              <label htmlFor="login-password" className="block text-sm font-semibold">Password</label>
              <div className="relative">
                <input id="login-password" type={showPassword ? "text" : "password"} autoComplete="current-password" required
                  value={password} onChange={(event) => setPassword(event.target.value)}
                  className="h-12 w-full rounded-lg border border-stone-300 bg-white px-4 pr-12 text-sm text-stone-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 dark:border-input dark:bg-card dark:text-foreground dark:focus-visible:ring-orange-400" />
                <button type="button" onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-stone-600 hover:text-stone-950 dark:text-muted-foreground dark:hover:text-foreground"
                  aria-label={showPassword ? "Hide password" : "Show password"}>
                  {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
            </div>
            <button type="submit" disabled={loading}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand-orange px-4 text-sm font-bold text-stone-950 shadow-sm transition-colors hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-60">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>}
          <p className="mt-7 text-center text-xs text-stone-600 dark:text-muted-foreground">Need access? Contact your administrator.</p>
        </div>
      </section>
    </main>
  )
}
