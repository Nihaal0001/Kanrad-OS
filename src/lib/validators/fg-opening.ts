import { z } from "zod"

export const fgOpeningRowSchema = z.object({
  sku: z.string().trim().min(1).max(50).regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/, "Use a valid FG SKU"),
  item_name: z.string().trim().min(1).max(200),
  brand: z.string().trim().min(1).max(100),
  quantity: z.number().finite().min(0).max(999999999).refine(n => Math.abs(n * 1000 - Math.round(n * 1000)) < 0.0001, "Use at most 3 decimal places"),
})

export const fgOpeningSchema = z.object({
  request_id: z.string().uuid(),
  entry_date: z.iso.date(),
  source: z.string().trim().min(1).max(500),
  rows: z.array(fgOpeningRowSchema).min(1).max(200),
}).superRefine((value, ctx) => {
  const seen = new Set<string>()
  value.rows.forEach((row, i) => {
    const key = row.sku.toUpperCase()
    if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["rows", i, "sku"], message: `Duplicate SKU: ${row.sku}` })
    seen.add(key)
  })
})

export type FgOpeningInput = z.infer<typeof fgOpeningSchema>

/** Tab-separated clipboard input, not CSV: punctuation in names is preserved. */
export function parseFgOpeningRows(text: string): FgOpeningInput["rows"] {
  return text.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
    const cells = line.split("\t")
    if (cells.length !== 4 || !/^\d+(\.\d{1,3})?$/.test(cells[3].trim())) {
      throw new Error(`Row ${index + 1}: enter SKU, product name, brand and numeric quantity, separated by tabs. Use 0 for zero stock.`)
    }
    const result = fgOpeningRowSchema.safeParse({ sku: cells[0], item_name: cells[1], brand: cells[2], quantity: Number(cells[3]) })
    if (!result.success) throw new Error(`Row ${index + 1}: ${result.error.issues[0].message}`)
    return result.data
  })
}
