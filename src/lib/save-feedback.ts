export const SAVE_UNCONFIRMED = "Save not confirmed. Your changes are still in this form. Check the relevant list before trying again to avoid a duplicate."

export function isUncertainSaveError(message: string): boolean {
  return /network|fetch failed|failed to fetch|timeout|timed out|connection|gateway|service unavailable|ECONN|\b50[234]\b/i.test(message)
}

/** Unexpected failures can happen after a server commit; never claim a save failed or succeeded. */
export function saveFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : ""
  if (/not authenticated|not signed in|session.*expired/i.test(message)) {
    return "Your session has expired. Keep this form open and sign in again before checking whether it was saved."
  }
  return SAVE_UNCONFIRMED
}

/** No automatic write retry, no form reset, and busy state always clears. */
export async function runSave<T>(
  save: () => Promise<T>,
  setBusy: (busy: boolean) => void,
  reportError: (message: string) => void
): Promise<T | undefined> {
  setBusy(true)
  try {
    return await save()
  } catch (error) {
    reportError(saveFailureMessage(error))
    return undefined
  } finally {
    setBusy(false)
  }
}
