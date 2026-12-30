/**
 * AbortController-backed fetch wrapper for client-side /api/* save calls.
 */
const DEFAULT_TIMEOUT_MS = 30_000

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  if (init.signal) {
    return fetch(input, init)
  }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(input, { ...init, signal: ctrl.signal })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      const seconds = Math.round(timeoutMs / 1000)
      throw new Error(
        `Server did not respond within ${seconds}s. Your form draft is still saved — if you tapped Submit, check Pending sync in the header.`,
      )
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}
