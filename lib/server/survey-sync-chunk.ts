import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'
import {
  SURVEY_DENORM_INSTALL_COLUMNS,
  SURVEY_SYNC_COLUMNS,
} from '@/lib/supabase/survey-list-columns'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { ActorLocationScope } from '@/lib/server/location-scope'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const CACHE_TTL_MS = 45_000
const chunkCache = new Map<string, { expiresAt: number; payload: unknown }>()

function scopeCacheSuffix(scope?: ActorLocationScope): string {
  if (!scope || scope.mode === 'all') return 'all'
  if (scope.mode === 'sections') return `sec:${[...scope.sectionNames].sort().join('|')}`
  if (scope.mode === 'village_supervisor') return `vs:${scope.userId}`
  return `inst:${scope.userId}`
}

function cacheKey(offset: number, limit: number, scope?: ActorLocationScope): string {
  return `${ACTIVE_PROJECT_ID}:${scopeCacheSuffix(scope)}:${offset}:${limit}`
}

export type SurveySyncChunkRow = Record<string, unknown>

export async function fetchSurveySyncChunk(options: {
  offset: number
  limit: number
  useCache?: boolean
  scope?: ActorLocationScope
}): Promise<{ items: SurveySyncChunkRow[]; total: number | null }> {
  const { offset, limit, useCache = true, scope } = options

  if (scope?.mode === 'sections' && scope.sectionNames.length === 0) {
    return { items: [], total: offset === 0 ? 0 : null }
  }

  const key = cacheKey(offset, limit, scope)
  if (useCache) {
    const hit = chunkCache.get(key)
    if (hit && hit.expiresAt > Date.now()) {
      return hit.payload as { items: SurveySyncChunkRow[]; total: number | null }
    }
  }

  const supabase = createSupabaseServerClient({ useServiceRole: true })
  const includeCount = offset === 0
  const syncColumnsWithDenorm = [SURVEY_SYNC_COLUMNS, ...SURVEY_DENORM_INSTALL_COLUMNS].join(',')

  const runChunkQuery = async (selectCols: string) => {
    let query = q(supabase)
      .from('surveys')
      .select(selectCols, includeCount ? { count: 'exact' } : undefined)
      .eq('project_id', ACTIVE_PROJECT_ID)
      .order('created_at', { ascending: false })

    if (scope?.mode === 'sections') {
      query = query.in('site_location->>section', scope.sectionNames)
    } else if (scope?.mode === 'village_supervisor') {
      query = query.eq('site_details->>villageSupervisorId', scope.userId)
    } else if (scope?.mode === 'installer') {
      query = query.eq('installer_id', scope.userId)
    }

    return query.range(offset, offset + limit - 1)
  }

  let { data, error, count } = await runChunkQuery(syncColumnsWithDenorm)
  if (
    error &&
    String((error as { message?: string })?.message ?? '').toLowerCase().includes('latest_installation')
  ) {
    ;({ data, error, count } = await runChunkQuery(SURVEY_SYNC_COLUMNS))
  }
  if (error) throw error

  const payload = {
    items: (data ?? []) as SurveySyncChunkRow[],
    total: includeCount ? (count ?? null) : null,
  }

  if (useCache) {
    chunkCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, payload })
  }

  return payload
}

export function clearSurveySyncChunkCache(): void {
  chunkCache.clear()
}
