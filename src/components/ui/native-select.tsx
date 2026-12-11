import * as React from "react"

import { cn } from "@/lib/utils"

/** Native <select> styled exactly like the app's dropdown (SelectTrigger): same height, radius, border and focus ring.
 *  Use for short option lists where the phone's own picker is better than a custom popover. */
export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        "h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
)
NativeSelect.displayName = "NativeSelect"
