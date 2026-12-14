import { CircleCostingProvider } from "@/components/finance/circle-costing-context"

export default function ProductCostingLayout({ children }: { children: React.ReactNode }) {
  return <CircleCostingProvider>{children}</CircleCostingProvider>
}
