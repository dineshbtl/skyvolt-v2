/**
 * Resolve the Supabase API URL for the current browser or incoming request host.
 *
 * The browser client rewrites `http://localhost:8000` to `http://<page-host>:8000` when
 * the app is opened via LAN or a production hostname. Auth cookies are named from the
 * API hostname (`sb-<host>-auth-token`). Middleware must use the same resolved URL or
 * sessions appear "not stored" after login redirect.
 */
export function resolveSupabaseApiUrl(
  configuredUrl: string | undefined,
  pageHostname?: string,
): string | undefined {
  if (!configuredUrl) return configuredUrl

  const host =
    pageHostname ??
    (typeof window !== 'undefined' ? window.location.hostname : undefined)

  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '::'
  ) {
    return configuredUrl
  }

  try {
    const parsed = new URL(configuredUrl)
    if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return configuredUrl
    }
    const port =
      parsed.port ||
      (typeof process !== 'undefined' &&
        process.env.NEXT_PUBLIC_SUPABASE_LOCAL_API_PORT &&
        /^\d+$/.test(process.env.NEXT_PUBLIC_SUPABASE_LOCAL_API_PORT)
        ? process.env.NEXT_PUBLIC_SUPABASE_LOCAL_API_PORT
        : '8000')
    return `http://${host}:${port}`
  } catch {
    return configuredUrl
  }
}
