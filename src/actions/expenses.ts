"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { logAudit } from "@/actions/audit"
import {
  expenseSchema,
  expenseCategorySchema,
  type ExpenseFormData,
  type ExpenseCategoryFormData,
} from "@/lib/validators/expenses"
import { withRequestId, type WithRequestId } from "@/lib/idempotency"

// ===== Expense Categories =====

export const getExpenseCategories = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("expense_categories")
      .select("*")
      .eq("is_active", true)
      .order("name")

    if (error) throw new Error(error.message)
    return data ?? []
  },
  ["expense-categories"],
  { tags: ["expense_categories"], revalidate: 300 }
)

export async function createExpenseCategory(formData: ExpenseCategoryFormData) {
  const validated = expenseCategorySchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data, error } = await supabase
    .from("expense_categories")
    .insert({ name: validated.name })
    .select()
    .single()

  if (error) return { error: error.message }

  revalidateTag("expenses", {})
  revalidateTag("expense_categories", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/expenses")
  await logAudit({ entityType: "expense_category", entityId: data.id, entityLabel: data.name, action: "created" })
  return { data }
}

export async function deleteExpenseCategory(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // Prevent deleting default categories
  const { data: category } = await supabase
    .from("expense_categories")
    .select("is_default")
    .eq("id", id)
    .single()

  if (category?.is_default) return { error: "Cannot delete default category" }

  const { error } = await supabase
    .from("expense_categories")
    .delete()
    .eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("expenses", {})
  revalidateTag("expense_categories", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/expenses")
  await logAudit({ entityType: "expense_category", entityId: id, action: "deleted" })
  return { success: true }
}

// ===== Expenses =====

export async function getExpenses(filters?: { category_id?: string; from?: string; to?: string }) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      let query = supabase
        .from("expenses")
        .select(`
          *,
          category:expense_categories(id, name),
          order:orders(id, order_number, product_variant)
        `)
        .order("expense_date", { ascending: false })

      if (filters?.category_id) query = query.eq("category_id", filters.category_id)
      if (filters?.from) query = query.gte("expense_date", filters.from)
      if (filters?.to) query = query.lte("expense_date", filters.to)

      const { data, error } = await query
      if (error) throw new Error(error.message)

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (data ?? []).map((e: any) => ({
        ...e,
        category: Array.isArray(e.category) ? e.category[0] ?? null : e.category,
        order: Array.isArray(e.order) ? e.order[0] ?? null : e.order,
      }))
    },
    [`expenses-${filters?.category_id ?? "all"}-${filters?.from ?? ""}-${filters?.to ?? ""}`],
    { tags: ["expenses"], revalidate: 60 }
  )()
}

export async function createExpense(formData: ExpenseFormData & WithRequestId) {
  return withRequestId("createExpense", formData, (formData) => createExpenseImpl(formData as ExpenseFormData))
}

async function createExpenseImpl(formData: ExpenseFormData) {
  const validated = expenseSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data, error } = await supabase
    .from("expenses")
    .insert({
      category_id: validated.category_id,
      order_id: validated.order_id || null,
      ...(validated.customer_id !== undefined ? { customer_id: validated.customer_id || null } : {}),
      ...(validated.supplier_id !== undefined ? { supplier_id: validated.supplier_id || null } : {}),
      amount: validated.amount,
      expense_date: validated.expense_date,
      description: validated.description || null,
      notes: validated.notes || null,
    })
    .select()
    .single()

  if (error) return { error: error.message }

  revalidateTag("expenses", {})
  revalidateTag("expense_categories", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/expenses")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  await logAudit({
    entityType: "expense",
    entityId: data.id,
    entityLabel: validated.description || validated.expense_date,
    action: "created",
    newValues: {
      category_id: validated.category_id,
      order_id: validated.order_id || null,
      amount: validated.amount,
      expense_date: validated.expense_date,
    },
  })
  return { data }
}

export async function createImportedExpense(
  formData: ExpenseFormData & {
    receipt_url?: string
  }
) {
  const validated = expenseSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data, error } = await supabase
    .from("expenses")
    .insert({
      category_id: validated.category_id,
      order_id: validated.order_id || null,
      amount: validated.amount,
      expense_date: validated.expense_date,
      description: validated.description || null,
      notes: validated.notes || null,
      receipt_url: formData.receipt_url || null,
      ...(validated.customer_id !== undefined ? { customer_id: validated.customer_id || null } : {}),
      ...(validated.supplier_id !== undefined ? { supplier_id: validated.supplier_id || null } : {}),
    })
    .select()
    .single()

  if (error) return { error: error.message }

  revalidateTag("expenses", {})
  revalidateTag("expense_categories", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/expenses")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  await logAudit({
    entityType: "expense",
    entityId: data.id,
    entityLabel: validated.description || validated.expense_date,
    action: "created",
    newValues: {
      category_id: validated.category_id,
      order_id: validated.order_id || null,
      amount: validated.amount,
      expense_date: validated.expense_date,
      imported: true,
    },
  })
  return { data }
}

export async function updateExpense(id: string, formData: ExpenseFormData) {
  const validated = expenseSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase
    .from("expenses")
    .update({
      category_id: validated.category_id,
      order_id: validated.order_id || null,
      ...(validated.customer_id !== undefined ? { customer_id: validated.customer_id || null } : {}),
      ...(validated.supplier_id !== undefined ? { supplier_id: validated.supplier_id || null } : {}),
      amount: validated.amount,
      expense_date: validated.expense_date,
      description: validated.description || null,
      notes: validated.notes || null,
    })
    .eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("expenses", {})
  revalidateTag("expense_categories", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/expenses")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  await logAudit({
    entityType: "expense",
    entityId: id,
    action: "updated",
    newValues: {
      category_id: validated.category_id,
      order_id: validated.order_id || null,
      amount: validated.amount,
      expense_date: validated.expense_date,
    },
  })
  return { success: true }
}

export async function deleteExpense(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase.from("expenses").delete().eq("id", id)
  if (error) return { error: error.message }

  revalidateTag("expenses", {})
  revalidateTag("expense_categories", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/expenses")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  await logAudit({ entityType: "expense", entityId: id, action: "deleted" })
  return { success: true }
}
