"use client"

import { createContext, useContext, useState, type ReactNode } from "react"

interface CircleCostingState {
  draft: string
  setDraft: (draft: string) => void
  rate: number | null
  applyRate: (rate: number) => void
  clearRate: () => void
  platePrices: Record<string, number | null>
  setPlatePrice: (id: string, price: number | null) => void
}

const CircleCostingContext = createContext<CircleCostingState | null>(null)

/** Calculation inputs only. No material prices, stock costs or bills are updated. */
export function CircleCostingProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState("")
  const [rate, setRate] = useState<number | null>(null)
  const [platePrices, setPlatePrices] = useState<Record<string, number | null>>({})
  return <CircleCostingContext.Provider value={{ draft, setDraft, rate,
    applyRate: setRate, clearRate: () => { setRate(null); setDraft("") }, platePrices,
    setPlatePrice: (id, price) => setPlatePrices(prices => ({ ...prices, [id]: price })),
  }}>{children}</CircleCostingContext.Provider>
}

export function useCircleCosting() {
  const context = useContext(CircleCostingContext)
  if (!context) throw new Error("Circle costing requires a CircleCostingProvider")
  return context
}
