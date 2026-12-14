"use client"

import { useEffect, useId, useState } from "react"
import { getFinanceParty, searchFinanceParties } from "@/actions/finance-parties"
import type { FinanceParty, PartyKind } from "@/lib/finance-party"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"

export function PartyPicker({ value, onChange, kind, masterOnly = true, label = "Party (optional)" }: {
  value: string | null
  onChange: (party: FinanceParty | null) => void
  kind?: PartyKind
  masterOnly?: boolean
  label?: string
}) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [options, setOptions] = useState<FinanceParty[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    if (value?.startsWith("customer:") || value?.startsWith("supplier:")) {
      getFinanceParty(value).then(party => { if (!cancelled && party) setQuery(party.name) }).catch(() => {})
    }
    return () => { cancelled = true }
  }, [value])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = setTimeout(() => {
      setLoading(true)
      searchFinanceParties(query, kind, masterOnly).then(parties => {
        if (!cancelled) { setOptions(parties); setActive(-1); setError("") }
      }).catch(() => {
        if (!cancelled) { setOptions([]); setError("Could not load parties. Try typing again.") }
      }).finally(() => { if (!cancelled) setLoading(false) })
    }, 200)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [query, open, kind, masterOnly])

  function select(party: FinanceParty) {
    setQuery(party.name)
    setOpen(false)
    onChange(party)
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative flex gap-2" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}>
        <Input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open}
          aria-controls={`${id}-options`} aria-activedescendant={active >= 0 ? `${id}-option-${active}` : undefined}
          autoComplete="off" placeholder="Search party name or code" value={query}
          onFocus={() => setOpen(true)}
          onChange={event => {
            setQuery(event.target.value); setOptions([]); setActive(-1); setLoading(true); setOpen(true)
            if (value) onChange(null)
          }}
          onKeyDown={event => {
            if (event.key === "Escape") setOpen(false)
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault(); setOpen(true)
              setActive(index => options.length ? (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length : -1)
            }
            if (event.key === "Enter" && open) {
              event.preventDefault()
              if (active >= 0 && options[active]) select(options[active])
            }
          }} />
        {(value || query) && <Button type="button" variant="outline" onClick={() => {
          setQuery(""); setOpen(false); onChange(null)
        }}>Clear</Button>}
        {open && (
          <div id={`${id}-options`} role="listbox" aria-label="Matching parties"
            className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
            {loading ? <p className="p-2 text-sm text-muted-foreground" role="status">Searching…</p>
              : error ? <p className="p-2 text-sm text-destructive" role="alert">{error}</p>
              : options.length === 0 ? <p className="p-2 text-sm text-muted-foreground">No matching parties.</p>
              : options.map((party, index) => (
                <button key={party.key} id={`${id}-option-${index}`} type="button" role="option"
                  aria-selected={value === party.key} onMouseDown={event => event.preventDefault()}
                  onClick={() => select(party)}
                  className={`block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-accent ${active === index ? "bg-accent" : ""}`}>
                  {party.name}{party.code ? ` · ${party.code}` : ""}
                  <span className="ml-2 text-xs text-muted-foreground">{party.kind === "customer" ? "Customer" : "Supplier"}{!party.id ? " · saved name" : ""}</span>
                </button>
              ))}
          </div>
        )}
      </div>
    </div>
  )
}
