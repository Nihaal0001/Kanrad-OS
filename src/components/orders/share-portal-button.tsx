"use client"

import { useState } from "react"
import { usePortalHref } from "@/components/portal/portal-context"
import { Share2, Check } from "lucide-react"
import { Button } from "@/components/ui/button"

interface SharePortalButtonProps {
  orderId: string
  token: string
}

export function SharePortalButton({ orderId, token }: SharePortalButtonProps) {
  const [copied, setCopied] = useState(false)
  const portalHref = usePortalHref()

  function handleCopy() {
    const url = `${window.location.origin}${portalHref(`/portal/${orderId}/${token}`)}`
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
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
