export const revalidate = 60

import Link from "@/components/portal/link"
import { Camera, ShoppingBag } from "lucide-react"

import { getOrders } from "@/actions/orders"
import { getCustomers } from "@/actions/customers"
import { getProducts } from "@/actions/bom"
import { PageHeader } from "@/components/shared/page-header"
import { EmptyState } from "@/components/shared/empty-state"
import { Button } from "@/components/ui/button"
import { OrdersTable } from "@/components/orders/orders-table"
import { CreateOrderSheet } from "@/components/orders/create-order-sheet"

interface Props {
  searchParams: Promise<{ status?: string }>
}

export default async function OrdersPage({ searchParams }: Props) {
  const { status } = await searchParams
  const [orders, customers, products] = await Promise.all([
    getOrders(),
    getCustomers(),
    getProducts(),
  ])

  return (
    <>
      <PageHeader
        title="Orders"
        description="Manage customer orders and track their progress"
      >
        <Button variant="outline" asChild>
          <Link href="/customers">Manage Customers</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/orders/from-photo">
            <Camera className="h-4 w-4" />
            Order from Photo
          </Link>
        </Button>
        <CreateOrderSheet
          customers={customers.map((c) => ({ id: c.id, name: c.name, company: c.company, payment_terms: c.payment_terms }))}
          products={products.map((p) => ({ id: p.id, name: p.product_name, sku: p.product_sku, materialCost: p.materialCost }))}
        />
      </PageHeader>

      {orders.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="No orders yet"
          description="Create your first order to get started tracking production."
        />
      ) : (
        <OrdersTable orders={orders} initialStatusFilter={status} />
      )}
    </>
  )
}
