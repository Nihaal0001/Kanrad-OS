import { Package } from "lucide-react"

import { getMaterials, getCategories, getInactiveMaterials } from "@/actions/inventory"
import { PageHeader } from "@/components/shared/page-header"
import { EmptyState } from "@/components/shared/empty-state"
import { ItemMasterTable } from "@/components/inventory/item-master-table"
import { InactiveMaterialsPanel } from "@/components/inventory/inactive-materials-panel"
import { AddMaterialSheet } from "@/components/inventory/add-material-sheet"
import { getCurrentProfile } from "@/lib/auth-context"
import { canCreateMaterial } from "@/lib/material-access"

export default async function ItemMasterPage() {
  const [materials, categories, inactive, { user, profile }] = await Promise.all([
    getMaterials(),
    getCategories(),
    getInactiveMaterials(),
    getCurrentProfile(),
  ])
  const isAdmin = profile?.role === "admin"
  const canAdd = canCreateMaterial(user?.id, profile)

  return (
    <>
      <PageHeader
        title="Item Master"
        description="Material catalog — SKU, specs, and supplier info"
      >
        {canAdd && <AddMaterialSheet categories={categories} />}
      </PageHeader>

      {materials.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No materials added"
          description="Add your first material to start tracking your catalog."
        />
      ) : (
        <ItemMasterTable materials={materials} categories={categories} isAdmin={isAdmin} />
      )}

      <InactiveMaterialsPanel rows={inactive} />
    </>
  )
}
