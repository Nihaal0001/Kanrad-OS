// Keep this allowlist aligned with migration 00111. A portal's active admin
// membership is still required; being allowlisted alone grants no access.
const MATERIAL_CREATORS = new Set([
  "495f2f28-9a16-43bf-bc46-15cac6dcdb22", // Karthik
  "f8372446-aeb6-4f03-bc52-46c871bced5f", // Nihaal
])

export function canCreateMaterial(
  authId: string | undefined,
  profile: { role?: string | null; is_active?: boolean | null } | null | undefined,
): boolean {
  return !!authId && MATERIAL_CREATORS.has(authId)
    && profile?.role === "admin" && profile.is_active === true
}
