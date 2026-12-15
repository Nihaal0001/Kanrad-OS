import { getCustomers } from "@/actions/customers"
import { PageHeader } from "@/components/shared/page-header"
import { ScanBillWorkspace } from "@/components/scan-bill/scan-bill-workspace"
import { getCurrentProfile } from "@/lib/auth-context"
import { canCreateMaterial } from "@/lib/material-access"

export default async function ScanBillPage() {
  const [customers, { user, profile }] = await Promise.all([getCustomers(), getCurrentProfile()])

  return (
    <>
      <PageHeader
        title="Scan Bill"
        description="Photograph a bill, check what was read, then add it to Inventory and Finance"
        breadcrumbs={[{ label: "Scan Bill" }]}
      />
      <ScanBillWorkspace canCreateMaterial={canCreateMaterial(user?.id, profile)} customers={customers.map((c) => ({ id: c.id, name: c.name, company: c.company }))} />
    </>
  )
}
