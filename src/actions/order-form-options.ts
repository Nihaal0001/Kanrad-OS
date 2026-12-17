"use server"

import { getCurrentProfile } from "@/lib/auth-context"
import { getCustomers } from "@/actions/customers"
import { getProducts } from "@/actions/bom"

/** Load form-only data on demand, not on every visit to the Orders list. */
export async function getOrderFormOptions() {
  const { user, profile } = await getCurrentProfile()
  if (!user || !profile || profile.is_active === false) throw new Error("Not authenticated or no access to this section")

  const [customers, products] = await Promise.all([getCustomers(), getProducts()])
  return {
    customers: customers.map(c => ({ id: c.id, name: c.name, company: c.company, payment_terms: c.payment_terms })),
    products: products.map(p => ({ id: p.id, name: p.product_name, sku: p.product_sku, materialCost: p.materialCost })),
  }
}
