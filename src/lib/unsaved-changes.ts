export type UnsavedGuard = { dirty: boolean; busy: boolean }
const guards = new Set<UnsavedGuard>()
export const DISCARD_MESSAGE = "You have unsaved changes. Leave this form and discard them?"

export function registerUnsavedGuard(guard: UnsavedGuard): () => void {
  guards.add(guard)
  return () => { guards.delete(guard) }
}

export function hasUnsavedChanges(): boolean {
  return [...guards].some(guard => guard.dirty || guard.busy)
}

export function confirmNavigation(confirm: (message: string) => boolean = message => window.confirm(message)): boolean {
  // Leaving during a save makes its outcome ambiguous. Let it finish first.
  if ([...guards].some(guard => guard.busy)) return false
  return !hasUnsavedChanges() || confirm(DISCARD_MESSAGE)
}

export function confirmFormClose(guard: UnsavedGuard, confirm: (message: string) => boolean = message => window.confirm(message)): boolean {
  return !guard.busy && (!guard.dirty || confirm(DISCARD_MESSAGE))
}

/** Confirm before signing out, not after auth has already been cleared. */
export function confirmSignOut(confirm: (message: string) => boolean = message => window.confirm(message)): boolean {
  if (!confirmNavigation(confirm)) return false
  for (const guard of guards) guard.dirty = false
  return true
}
