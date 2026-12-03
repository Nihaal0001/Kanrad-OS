import { redirectTo } from "@/lib/portal/redirect"

export default async function CustomersRedirectPage() {
  return redirectTo("/customers")
}
