import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'
import { createSupabaseServerClient } from '@/lib/supabase/server'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const CACHE_TTL_MS = 45_000
const chunkCache = new Map<string, { expiresAt: number; payload: unknown }>()

function cacheKey(offset: number, limit: number): string {
  return `${ACTIVE_PROJECT_ID}:${offset}:${limit}`
}

export type InstallationSyncChunkRow = Record<string, unknown>

export async function fetchInstallationSyncChunk(options: {
  offset: number
  limit: number
  useCache?: boolean
}): Promise<{ items: InstallationSyncChunkRow[]; total: number | null }> {
  const { offset, limit, useCache = true } = options
  const key = cacheKey(offset, limit)
  if (useCache) {
    const hit = chunkCache.get(key)
    if (hit && hit.expiresAt > Date.now()) {
      return hit.payload as { items: InstallationSyncChunkRow[]; total: number | null }
    }
  }

  const supabase = createSupabaseServerClient({ useServiceRole: true })
  const includeCount = offset === 0
  const query = q(supabase)
    .from('installations')
    .select('*', includeCount ? { count: 'exact' } : undefined)
    .eq('project_id', ACTIVE_PROJECT_ID)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  const { data, error, count } = await query
  if (error) throw error

  const payload = {
    items: (data ?? []) as InstallationSyncChunkRow[],
    total: includeCount ? (count ?? null) : null,
  }

  if (useCache) {
    chunkCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload })
  }

  return payload
}

export function clearInstallationSyncChunkCache(): void {
  chunkCache.clear()
}
