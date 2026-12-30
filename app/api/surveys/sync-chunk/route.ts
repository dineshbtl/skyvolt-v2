import { NextResponse } from 'next/server'
import { tryResolveAuthenticatedActor } from '@/lib/server/authz'
import { resolveActorScope } from '@/lib/server/location-scope'
import { fetchSurveySyncChunk } from '@/lib/server/survey-sync-chunk'
import { createSupabaseServerClient } from '@/lib/supabase/server'

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to load survey sync chunk'
}

export async function GET(request: Request) {
  try {
    const actor = await tryResolveAuthenticatedActor(request)
    let scope = undefined
    if (actor && (actor.role === 'supervisor' || actor.role === 'village_supervisor' || actor.role === 'installer')) {
      const supabase = createSupabaseServerClient({ useServiceRole: true })
      scope = await resolveActorScope(supabase, actor)
    }

    const { searchParams } = new URL(request.url)
    const limitRaw = Number(searchParams.get('limit') ?? 250)
    const offsetRaw = Number(searchParams.get('offset') ?? 0)
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 250
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0

    const { items, total } = await fetchSurveySyncChunk({ offset, limit, useCache: true, scope })

    return NextResponse.json({ items, total, offset, limit })
  } catch (error) {
    const message = getErrorMessage(error)
    const status = message.toLowerCase().includes('unauthorized') ? 401 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
