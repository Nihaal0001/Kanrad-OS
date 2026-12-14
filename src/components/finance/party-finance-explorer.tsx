"use client"

import { useEffect, useState } from "react"
import Link from "@/components/portal/link"
import { getPartyFinanceEntries } from "@/actions/finance-parties"
import { summarizePartyEntries, type FinanceParty, type PartyFinanceEntry } from "@/lib/finance-party"
import { formatCurrency, formatDate } from "@/lib/utils"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { PartyPicker } from "./party-picker"
import { CalendarView } from "./upcoming-payments"

export function PartyFinanceExplorer({ today }: { today: string }) {
  const [party, setParty] = useState<FinanceParty | null>(null)
  const [entries, setEntries] = useState<PartyFinanceEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!party) return
    let cancelled = false
    getPartyFinanceEntries(party.key).then(rows => {
      if (!cancelled) setEntries(rows)
    }).catch(() => { if (!cancelled) setError("Could not load party entries. Please retry.") })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [party, retry])
  const summary = summarizePartyEntries(entries)
  return (
    <Card className="mt-6">
      <CardHeader><CardTitle className="text-base">Party search</CardTitle></CardHeader>
      <CardContent className="space-y-6">
        <PartyPicker value={party?.key ?? null} masterOnly={false} label="Search customer or supplier"
          onChange={selected => { setParty(selected); setEntries([]); setError(""); setLoading(!!selected) }} />
        {loading && <p role="status" className="text-sm text-muted-foreground">Loading party entries…</p>}
        {error && <div role="alert" className="space-y-2 text-sm text-destructive">{error}
          <Button variant="outline" onClick={() => { setError(""); setLoading(true); setRetry(n => n + 1) }}>Retry</Button></div>}
        {party && !loading && !error && <>
          <div className="space-y-1">
            <h3 className="font-medium">{party.name}</h3>
            <p className="text-sm">{summary.count} entries · Total amounts listed: {formatCurrency(summary.total)}</p>
            <p className="text-xs text-muted-foreground">Sum of the listed amounts, including invoices, payments, credits, costings and journals. This is not an outstanding balance. Calendar dates use due dates where available, otherwise entry dates.</p>
          </div>
          {entries.length === 0 ? <p className="text-sm text-muted-foreground">No finance entries for this party.</p> : <>
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead>Reference</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>{entries.map(entry => <TableRow key={entry.id}>
                <TableCell>{formatDate(entry.date)}</TableCell><TableCell>{entry.type}</TableCell>
                <TableCell><Link className="hover:underline" href={entry.href}>{entry.reference || entry.type}</Link></TableCell>
                <TableCell>{entry.status.replaceAll("_", " ")}</TableCell><TableCell className="text-right">{formatCurrency(entry.amount)}</TableCell>
              </TableRow>)}</TableBody>
            </Table>
            <CalendarView key={party.key} today={today} historical items={entries.map(entry => ({
              id: entry.id, direction: entry.direction, party: entry.party, reference: `${entry.type} · ${entry.reference}`,
              due_date: entry.calendarDate, amount: entry.amount, status: entry.status, href: entry.href,
            }))} />
          </>}
        </>}
      </CardContent>
    </Card>
  )
}
