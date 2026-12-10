"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "@/lib/portal/navigation"
import { todayIST } from "@/lib/utils"

export function DayChangeRefresh() {
  const router = useRouter()
  const mountedDate = useRef(todayIST())

  useEffect(() => {
    function checkDate() {
      const today = todayIST()
      if (today !== mountedDate.current) {
        mountedDate.current = today
        router.refresh()
      }
    }

    const interval = setInterval(checkDate, 60_000)

    function handleVisibility() {
      if (document.visibilityState === "visible") checkDate()
    }

    document.addEventListener("visibilitychange", handleVisibility)

    return () => {
      clearInterval(interval)
      document.removeEventListener("visibilitychange", handleVisibility)
    }
  }, [router])

  return null
}
