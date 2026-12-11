export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

export interface OrgSettingsInput {
  org_name: string; org_type: string; gstin: string; address: string; city: string
  state: string; pincode: string; phone: string; email: string
}

/** Normalises the organisation settings form and returns a plain-language error for the first bad field. */
export function validateOrgSettings(raw: Record<string, unknown>): { error: string } | { value: OrgSettingsInput } {
  const get = (k: string) => String(raw[k] ?? "").trim()
  const value: OrgSettingsInput = {
    org_name: get("org_name") || "KANRAD ERP", org_type: get("org_type"),
    gstin: get("gstin").toUpperCase().replace(/\s+/g, ""), address: get("address"), city: get("city"),
    state: get("state"), pincode: get("pincode"), phone: get("phone"), email: get("email"),
  }
  if (value.gstin && !GSTIN_PATTERN.test(value.gstin)) return { error: "GSTIN must be 15 characters, like 29ABCDE1234F1Z5" }
  if (value.pincode && !/^\d{6}$/.test(value.pincode)) return { error: "PIN code must be 6 digits" }
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) return { error: "Enter a valid email address, like name@company.com" }
  if (value.phone && value.phone.replace(/\D/g, "").length < 10) return { error: "Phone number must have at least 10 digits" }
  return { value }
}
