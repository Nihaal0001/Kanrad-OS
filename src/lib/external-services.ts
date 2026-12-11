// Third-party services that receive business data or send messages to real people
// (Resend email, Gemini AI / bill scan, Sarvam voice+AI, metals prices).
//
// Preview deployments and local runs against the staging database must never use
// the production credentials of those services. Production behaviour is unchanged:
// services are blocked ONLY when the deployment is a Vercel Preview or when
// EXTERNAL_SERVICES=off is set explicitly. To deliberately test an integration in
// Preview, set EXTERNAL_SERVICES=on for that scope (ideally with separate test keys).

export function externalServicesBlockedReason(): string | null {
  const flag = process.env.EXTERNAL_SERVICES
  if (flag === "off") return "EXTERNAL_SERVICES=off"
  if (flag === "on") return null
  if (process.env.VERCEL_ENV === "preview") return "Preview deployment"
  return null
}

export function externalServicesEnabled(): boolean {
  return externalServicesBlockedReason() === null
}

/** Returns the key only when external services are allowed in this environment. */
export function externalKey(name: "RESEND_API_KEY" | "SARVAM_API_KEY" | "GEMINI_API_KEY" | "METALS_API_KEY"): string | undefined {
  if (!externalServicesEnabled()) return undefined
  return process.env[name] || undefined
}
