/**
 * Build Authorization header from the live Supabase session.
 *
 * Critical: if the cached access token is within REFRESH_SKEW_SECONDS of expiry,
 * call refreshSession() before stamping the header. Otherwise mobile clients
 * that have been idle on a form for hours will POST with a stale JWT, get a
 * 401 from the API, and see the "session expired" toast even though the
 * refresh token is still valid.
 */
const REFRESH_SKEW_SECONDS = 120
// Slightly above supabase client fetchWithTimeout (15s) so we don't abandon an
// in-flight auth lock call and immediately pile another refreshSession() onto it.
const REFRESH_TIMEOUT_MS = 16_000
const SESSION_WAIT_MS = 16_000

async function readAccessToken(): Promise<string | undefined> {
  const { getSupabaseBrowserClient } = await import("@/lib/supabase/client")
  const supabaseClient = getSupabaseBrowserClient()
  const sessionResult = await Promise.race([
    supabaseClient.auth.getSession(),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), SESSION_WAIT_MS)),
  ])
  let session = sessionResult?.data?.session ?? null

  if (session?.expires_at) {
    const nowSeconds = Math.floor(Date.now() / 1000)
    const secondsToExpiry = session.expires_at - nowSeconds
    if (secondsToExpiry <= REFRESH_SKEW_SECONDS) {
      try {
        const refreshResult = await Promise.race([
          supabaseClient.auth.refreshSession(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), REFRESH_TIMEOUT_MS)),
        ])
        if (refreshResult?.data?.session) session = refreshResult.data.session
      } catch {
        // Fall through; caller can retry on 401.
      }
    }
  }

  return session?.access_token
}

async function tryRestoreSessionBeforeThrow(): Promise<string | undefined> {
  try {
    const { getSupabaseBrowserClient } = await import("@/lib/supabase/client")
    const supabaseClient = getSupabaseBrowserClient()
    const refreshResult = await Promise.race([
      supabaseClient.auth.refreshSession(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), REFRESH_TIMEOUT_MS)),
    ])
    const refreshedToken = refreshResult?.data?.session?.access_token
    if (refreshedToken) return refreshedToken
  } catch {
    // ignore
  }

  const { waitForSessionReady } = await import("@/lib/supabase/auth")
  const ready = await waitForSessionReady(SESSION_WAIT_MS)
  return ready?.access_token
}

export async function buildAuthHeaders(required = false): Promise<Record<string, string>> {
  try {
    let token = await readAccessToken()

    if (!token && required) {
      token = await tryRestoreSessionBeforeThrow()
    }

    if (!token) {
      if (required) throw new Error("Please sign in again to continue.")
      return {}
    }
    return { Authorization: `Bearer ${token}` }
  } catch (error) {
    if (required) {
      throw error instanceof Error ? error : new Error("Unable to validate user session.")
    }
    return {}
  }
}

/**
 * Force a session refresh. Use when the server returned 401 to give the
 * upload one more chance with a fresh JWT before showing "session expired".
 */
export async function refreshSupabaseSession(): Promise<boolean> {
  try {
    const { getSupabaseBrowserClient } = await import("@/lib/supabase/client")
    const supabaseClient = getSupabaseBrowserClient()
    const refreshResult = await Promise.race([
      supabaseClient.auth.refreshSession(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), REFRESH_TIMEOUT_MS)),
    ])
    if (!refreshResult || refreshResult.error) return false
    return !!refreshResult.data?.session?.access_token
  } catch {
    return false
  }
}
