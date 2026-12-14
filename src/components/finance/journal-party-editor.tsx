"use client"

import { useState } from "react"
import { toast } from "sonner"
import { setStandaloneJournalParty } from "@/actions/finance-parties"
import { PartyPicker } from "./party-picker"
import { Button } from "@/components/ui/button"

export function JournalPartyEditor({ id, initialKey }: { id: string; initialKey: string | null }) {
  const [key, setKey] = useState(initialKey)
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    try {
      const result = await setStandaloneJournalParty(id, key)
      if ("error" in result) toast.error(result.error)
      else toast.success("Journal party saved")
    } catch { toast.error("Could not save journal party") }
    finally { setSaving(false) }
  }
  return <div className="mt-4 max-w-md space-y-2">
    <PartyPicker value={key} onChange={party => setKey(party?.key ?? null)} />
    <Button type="button" variant="outline" size="sm" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save party"}</Button>
  </div>
}
