"use client"

import { useState } from "react"
import { usePortalHref } from "@/components/portal/portal-context"
import { Share2, Check } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"

interface SharePortalButtonProps {
  orderId: string
  token: string
}

export function SharePortalButton({ orderId, token }: SharePortalButtonProps) {
  const [copied, setCopied] = useState(false)
  const portalHref = usePortalHref()

  async function handleCopy() {
    const url = `${window.location.origin}${portalHref(`/portal/${orderId}/${token}`)}`
    try {
      // Phones: open the native share sheet (WhatsApp etc.) when the browser offers it
      if (typeof navigator.share === "function" && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) {
        await navigator.share({ title: "Order tracking", url })
        toast.success("Portal link shared")
        return
      }
      await navigator.clipboard.writeText(url)
      setCopied(true)
      toast.success("Portal link copied")
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return // user closed the share sheet
      // Clipboard blocked (insecure page, permissions): show the link so it can be copied by hand
      window.prompt("Copy this portal link:", url)
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={handleCopy}>
      {copied ? (
        <>
          <Check className="mr-2 h-4 w-4 text-emerald-600" />
          Copied!
        </>
      ) : (
        <>
          <Share2 className="mr-2 h-4 w-4" />
          Share Portal
        </>
      )}
    </Button>
  )
}
