import { createClient } from '@supabase/supabase-js'
import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/lib/supabase/database.types'
import { resolveSupabaseApiUrl } from '@/lib/supabase/resolve-api-url'

/**
 * Browser-safe Supabase client for self-hosted or cloud Supabase.
 * Uses a single canonical `NEXT_PUBLIC_SUPABASE_URL` (HTTPS domain recommended).
 *
 * Dev-only: if `NEXT_PUBLIC_SUPABASE_URL` points at localhost but the app is opened
 * via another hostname (e.g. LAN IP), rewrite the API host to match so the browser
 * can reach Kong without mixed origins.
 */
function getEnv() {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const url = resolveSupabaseApiUrl(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    typeof window !== 'undefined' ? window.location.hostname : undefined,
  )
  return { url, key }
}

const SUPABASE_REQUEST_TIMEOUT_MS = 15_000

const AUTH_LOCK_KEY = '__skyvoltSupabaseAuthLocks'
const BROWSER_CLIENT_KEY = '__skyvoltSupabaseBrowserClient'

type GlobalWithSupabase = typeof globalThis & {
  [AUTH_LOCK_KEY]?: Map<string, Promise<unknown>>
  [BROWSER_CLIENT_KEY]?: ReturnType<typeof createBrowserClient<Database>>
}

/**
 * In-process auth lock stored on globalThis (shared across Next.js Fast Refresh reloads).
 * Avoids browser Navigator LockManager deadlocks / LockAcquireTimeoutError on
 * `lock:sb-*-auth-token` during HMR or concurrent background syncs.
 */
async function inProcessAuthLock<R>(
  name: string,
  acquireTimeout: number,
  fn: () => Promise<R>,
): Promise<R> {
  const g = globalThis as GlobalWithSupabase
  const locks = (g[AUTH_LOCK_KEY] ??= new Map<string, Promise<unknown>>())
  const previous = locks.get(name) ?? Promise.resolve()

  const waitForPrevious = previous.then(
    () => undefined,
    () => undefined,
  )

  const run = (async (): Promise<R> => {
    if (acquireTimeout > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          waitForPrevious,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error(`Timed out waiting for auth lock "${name}" after ${acquireTimeout}ms`))
            }, acquireTimeout)
          }),
        ])
      } finally {
        if (timer) clearTimeout(timer)
      }
    } else {
      await waitForPrevious
    }
    return await fn()
  })()

  locks.set(
    name,
    run.then(
      () => undefined,
      () => undefined,
    ),
  )

  return await run
}

async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit) {
  const ctrl = new AbortController()
  const timeout = setTimeout(() => ctrl.abort(), SUPABASE_REQUEST_TIMEOUT_MS)
  
  // If Supabase passes its own signal, we must abort our controller if theirs aborts
  const onAbort = () => ctrl.abort()
  if (init?.signal) {
    if (init.signal.aborted) {
      ctrl.abort()
    } else {
      init.signal.addEventListener('abort', onAbort)
    }
  }

  try {
    return await fetch(input, {
      ...init,
      signal: ctrl.signal, // Use our controller, which is now linked to both the timeout and the original signal
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      // If the original signal aborted, don't throw our custom timeout error
      if (init?.signal?.aborted) {
        throw error
      }
      throw new Error('Server is taking too long to respond. Please check your network connection and try again.')
    }
    throw error
  } finally {
    clearTimeout(timeout)
    if (init?.signal && !init.signal.aborted) {
      init.signal.removeEventListener('abort', onAbort)
    }
  }
}

export function createSupabaseBrowserClient() {
  const { url, key } = getEnv()
  if (!url || !key) {
    throw new Error(
      'Missing Supabase env: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set. See .env.example and docs/SUPABASE_SELFHOSTED.md.'
    )
  }
  return createBrowserClient<Database>(url, key, {
    auth: {
      lock: inProcessAuthLock,
    },
    global: {
      fetch: fetchWithTimeout,
    },
    cookieOptions: {
      path: '/',
      sameSite: 'lax',
      secure: typeof window !== 'undefined' && window.location.protocol === 'https:',
    },
  })
}

export function getSupabaseBrowserClient() {
  if (typeof window === 'undefined') {
    throw new Error(
      'getSupabaseBrowserClient() must run in the browser only. On the server use createSupabaseServerClient().'
    )
  }
  const g = globalThis as GlobalWithSupabase
  if (!g[BROWSER_CLIENT_KEY]) {
    g[BROWSER_CLIENT_KEY] = createSupabaseBrowserClient()
  }
  return g[BROWSER_CLIENT_KEY]
}

/** Returns client only when env is set; use for optional Supabase flows (e.g. data layer, auth fallback). */
export function getSupabaseBrowserClientIfConfigured(): ReturnType<typeof createClient<Database>> | null {
  if (typeof window === 'undefined') return null
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return null
  return getSupabaseBrowserClient()
}
