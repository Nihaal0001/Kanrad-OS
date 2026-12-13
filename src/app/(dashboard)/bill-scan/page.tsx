import { getCustomers } from "@/actions/customers"
import { PageHeader } from "@/components/shared/page-header"
import { ScanBillWorkspace } from "@/components/scan-bill/scan-bill-workspace"
import { getCurrentProfile } from "@/lib/auth-context"

export default async function ScanBillPage() {
  const [customers, { user, profile }] = await Promise.all([getCustomers(), getCurrentProfile()])

  return (
    <>
      <PageHeader
        title="Scan Bill"
        description="Photograph a bill, check what was read, then add it to Inventory and Finance"
        breadcrumbs={[{ label: "Scan Bill" }]}
      />
      <ScanBillWorkspace canCreateMaterial={user?.id === "495f2f28-9a16-43bf-bc46-15cac6dcdb22" && profile?.role === "admin"} customers={customers.map((c) => ({ id: c.id, name: c.name, company: c.company }))} />
    </>
  )
}
