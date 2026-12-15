import { getCategories } from "@/actions/inventory"
import { PageHeader } from "@/components/shared/page-header"
import { MaterialForm } from "@/components/inventory/material-form"
import { getCurrentProfile } from "@/lib/auth-context"
import { notFound } from "next/navigation"
import { canCreateMaterial } from "@/lib/material-access"

export default async function NewMaterialPage() {
  const { user, profile } = await getCurrentProfile()
  if (!canCreateMaterial(user?.id, profile)) notFound()
  const categories = await getCategories()

  return (
    <>
      <PageHeader
        title="Add Material"
        description="Add a new material to your inventory"
        breadcrumbs={[
          { label: "Inventory", href: "/inventory" },
          { label: "Add Material" },
        ]}
      />
      <MaterialForm categories={categories} />
    </>
  )
}
