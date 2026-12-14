"use client"

import { useEffect } from "react"
import { AlertTriangle, RotateCcw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { usePortalHref } from "@/components/portal/portal-context"

export default function ErrorBoundary({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  const href = usePortalHref()
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="rounded-full bg-destructive/10 p-3">
        <AlertTriangle className="h-6 w-6 text-destructive" />
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Something went wrong</h2>
        <p className="max-w-md text-sm text-muted-foreground">
          We couldn’t load this page. Try again or return to the dashboard.
          If you were saving, check the relevant list before resubmitting—we cannot confirm the save here.
        </p>
        {error.digest && (
          <p className="text-xs text-muted-foreground/70">Error code: {error.digest}</p>
        )}
      </div>
      <div className="flex gap-2">
        <Button onClick={retry}>
          <RotateCcw className="h-4 w-4" />
          Try again
        </Button>
        <Button variant="outline" onClick={() => (window.location.href = href("/"))}>
          Go to Dashboard
        </Button>
      </div>
    </div>
  )
}
