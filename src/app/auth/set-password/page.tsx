"use client"

import { useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { usePortalHref } from "@/components/portal/portal-context"

export default function SetPasswordPage() {
  const href = usePortalHref()
  const [password, setPassword] = useState("")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage("")
    const supabase = createClient()
    const { data: { user }, error: sessionError } = await supabase.auth.getUser()
    if (sessionError || !user) {
      setMessage("Your invitation has expired. Ask an admin for a new link.")
      setBusy(false)
      return
    }
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      setMessage(error.message)
      setBusy(false)
      return
    }
    window.location.href = href("/")
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <form onSubmit={save} className="w-full max-w-sm space-y-5 rounded-xl border bg-card p-6">
        <h1 className="text-xl font-semibold">Set your password</h1>
        <p className="text-sm text-muted-foreground">Choose a password for your Kanrad login.</p>
        <label className="block space-y-2 text-sm">
          <span>New password</span>
          <input type="password" autoComplete="new-password" minLength={8} required
            value={password} onChange={(event) => setPassword(event.target.value)}
            className="h-10 w-full rounded-md border bg-background px-3" />
        </label>
        {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">
          {busy ? "Saving…" : "Save password"}
        </button>
      </form>
    </main>
  )
}
