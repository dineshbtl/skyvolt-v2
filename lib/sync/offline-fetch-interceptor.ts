'use client'

import * as installationsData from '@/lib/data/installations'

declare global {
  interface Window {
    __skyvoltOfflineFetchInstalled?: boolean
  }
}

function parseInstallationsListUrl(url: string): URLSearchParams | null {
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
    if (!parsed.pathname.endsWith('/api/installations/list')) return null
    return parsed.searchParams
  } catch {
    return null
  }
}

async function installationsListFromCache(searchParams: URLSearchParams): Promise<Response> {
  const limit = Number(searchParams.get('limit') ?? '10')
  const offset = Number(searchParams.get('offset') ?? '0')
  const search = searchParams.get('search') ?? undefined
  const status = searchParams.get('status') ?? undefined
  const includeKpi = searchParams.get('includeKpi') === '1'

  const cached = await installationsData.peekInstallationsPaginated({
    limit: Number.isFinite(limit) ? limit : 10,
    offset: Number.isFinite(offset) ? offset : 0,
    search: search || undefined,
    status: status || undefined,
    includeKpi,
  })

  const body = {
    items: cached?.items ?? [],
    total: cached?.total ?? 0,
    totalIsEstimate: false,
    kpi: cached?.kpi,
  }

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Serve installations list from IndexedDB when offline or when the network request fails. */
export function installOfflineFetchInterceptor(): void {
  if (typeof window === 'undefined' || window.__skyvoltOfflineFetchInstalled) return
  window.__skyvoltOfflineFetchInstalled = true

  const originalFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const params = parseInstallationsListUrl(url)

    if (params && !navigator.onLine) {
      return installationsListFromCache(params)
    }

    try {
      const response = await originalFetch(input, init)
      if (params && !response.ok && !navigator.onLine) {
        return installationsListFromCache(params)
      }
      if (params && !response.ok) {
        const cached = await installationsData.peekInstallationsPaginated({
          limit: Number(params.get('limit') ?? '10'),
          offset: Number(params.get('offset') ?? '0'),
          search: params.get('search') || undefined,
          status: params.get('status') || undefined,
          includeKpi: params.get('includeKpi') === '1',
        })
        if (cached && cached.items.length > 0) {
          return new Response(
            JSON.stringify({
              items: cached.items,
              total: cached.total,
              totalIsEstimate: false,
              kpi: cached.kpi,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
      }
      return response
    } catch (err) {
      if (params) {
        const cached = await installationsData.peekInstallationsPaginated({
          limit: Number(params.get('limit') ?? '10'),
          offset: Number(params.get('offset') ?? '0'),
          search: params.get('search') || undefined,
          status: params.get('status') || undefined,
          includeKpi: params.get('includeKpi') === '1',
        })
        if (cached) {
          return new Response(
            JSON.stringify({
              items: cached.items,
              total: cached.total,
              totalIsEstimate: false,
              kpi: cached.kpi,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
      }
      throw err
    }
  }
}
