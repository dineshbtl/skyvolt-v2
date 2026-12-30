import { NextResponse } from 'next/server'
import { tryResolveAuthenticatedActor } from '@/lib/server/authz'
import { fetchInstallationSyncChunk } from '@/lib/server/installation-sync-chunk'

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to load installation sync chunk'
}

export async function GET(request: Request) {
  try {
    await tryResolveAuthenticatedActor(request)

    const { searchParams } = new URL(request.url)
    const limitRaw = Number(searchParams.get('limit') ?? 250)
    const offsetRaw = Number(searchParams.get('offset') ?? 0)
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 250
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0

    const { items, total } = await fetchInstallationSyncChunk({ offset, limit, useCache: true })

    return NextResponse.json({ items, total, offset, limit })
  } catch (error) {
    const message = getErrorMessage(error)
    const status = message.toLowerCase().includes('unauthorized') ? 401 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
