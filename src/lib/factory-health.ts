export interface FactoryHealthInput {
  activeOrders: number
  overdueOrders: number
  activeMaterials: number
  lowStockMaterials: number
  includeOrders: boolean
  includeInventory: boolean
}

/** A transparent snapshot, not a prediction: on-time active orders and materials above minimum stock. */
export function calculateFactoryHealth(input: FactoryHealthInput) {
  const orderScore = input.includeOrders && input.activeOrders > 0
    ? Math.round(100 * (1 - Math.min(input.overdueOrders, input.activeOrders) / input.activeOrders))
    : null
  const stockScore = input.includeInventory && input.activeMaterials > 0
    ? Math.round(100 * (1 - Math.min(input.lowStockMaterials, input.activeMaterials) / input.activeMaterials))
    : null
  const scores = [orderScore, stockScore].filter((score): score is number => score !== null)
  return {
    score: scores.length > 0 ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    orderScore,
    stockScore,
  }
}
