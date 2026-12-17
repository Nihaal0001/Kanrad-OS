export const revalidate = 60

import Link from "@/components/portal/link"
import { Camera, ShoppingBag } from "lucide-react"

import { getOrders } from "@/actions/orders"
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
  const orders = await getOrders()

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
        <CreateOrderSheet />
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
