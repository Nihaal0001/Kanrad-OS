"use client"

import { useCallback, useEffect, useRef } from "react"
import { confirmFormClose, registerUnsavedGuard } from "@/lib/unsaved-changes"

/** In-memory protection only: no offline copies, drafts, or browser storage. */
export function useUnsavedChanges(dirty: boolean, busy = false) {
  const guard = useRef({ dirty, busy })
  useEffect(() => {
    guard.current.dirty = dirty
  }, [dirty])
  useEffect(() => {
    guard.current.busy = busy
  }, [busy])
  useEffect(() => {
    const unregister = registerUnsavedGuard(guard.current)
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!guard.current.dirty && !guard.current.busy) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", beforeUnload)
    return () => { unregister(); window.removeEventListener("beforeunload", beforeUnload) }
  }, [])

  const markSaved = useCallback(() => {
    guard.current.dirty = false
    guard.current.busy = false
  }, [])
  const confirmClose = useCallback(() => confirmFormClose(guard.current), [])
  return { markSaved, confirmClose }
}
