export interface FactoryHealthInput {
  activeOrders: number
  overdueOrders: number
  activeMaterials: number
  lowStockMaterials: number
  productionTargetQty: number
  productionActualQty: number
  dueInvoiceTotal: number
  dueInvoicePaid: number
  includeOrders: boolean
  includeProduction: boolean
  includeInventory: boolean
  includeCash: boolean
}

/** A transparent snapshot of four measured dimensions, not a prediction or a bank balance. */
export function calculateFactoryHealth(input: FactoryHealthInput) {
  const orderScore = input.includeOrders && input.activeOrders > 0
    ? Math.round(100 * (1 - Math.min(input.overdueOrders, input.activeOrders) / input.activeOrders))
    : null
  const stockScore = input.includeInventory && input.activeMaterials > 0
    ? Math.round(100 * (1 - Math.min(input.lowStockMaterials, input.activeMaterials) / input.activeMaterials))
    : null
  const productionScore = input.includeProduction && input.productionTargetQty > 0
    ? Math.round(100 * Math.max(0, Math.min(input.productionActualQty / input.productionTargetQty, 1)))
    : null
  const cashScore = input.includeCash && input.dueInvoiceTotal > 0
    ? Math.round(100 * Math.max(0, Math.min(input.dueInvoicePaid / input.dueInvoiceTotal, 1)))
    : null
  const scores = [orderScore, productionScore, stockScore, cashScore].filter((score): score is number => score !== null)
  return {
    score: scores.length > 0 ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    orderScore,
    productionScore,
    stockScore,
    cashScore,
    measuredCount: scores.length,
  }
}
