/**
 * Server-only Supabase admin client (service role).
 * Keep out of browser bundles — do not import from Client Components.
 */
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/database.types'

let adminClient: ReturnType<typeof createClient<Database>> | null = null

/** Admin client for server-side operations (requires SUPABASE_SERVICE_ROLE_KEY). */
export function getSupabaseAdminClient() {
  if (typeof window !== 'undefined') {
    throw new Error('getSupabaseAdminClient() must run on the server only.')
  }

  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY

  if (!url) {
    throw new Error(
      'Admin client requires NEXT_PUBLIC_SUPABASE_URL or SUPABASE_URL in .env.local (required for server-side Supabase)'
    )
  }
  if (!serviceKey) {
    throw new Error(
      'Admin client requires SUPABASE_SERVICE_ROLE_KEY in .env.local. ' +
        'Get it from Supabase: Project Settings → API → service_role key. Restart the server after adding it.'
    )
  }
  if (!adminClient) {
    adminClient = createClient<Database>(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })
  }
  return adminClient
}
