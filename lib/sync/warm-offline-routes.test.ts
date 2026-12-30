import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryOfflineDB, resetMemoryOfflineDB } from '@/lib/sync/test-helpers/memory-offline-db'

vi.mock('@/lib/data/offline-db', () => ({
  offlineDB: memoryOfflineDB,
}))

function setOnline(online: boolean) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: online },
  })
}

describe('warm-offline-routes', () => {
  const fetchMock = vi.fn()
  const cachePutMock = vi.fn()
  const cacheMatchMock = vi.fn().mockResolvedValue(undefined)
  const cacheOpenMock = vi.fn().mockResolvedValue({ put: cachePutMock, match: cacheMatchMock })

  beforeEach(() => {
    resetMemoryOfflineDB()
    fetchMock.mockReset()
    cachePutMock.mockReset()
    cacheMatchMock.mockReset()
    cacheMatchMock.mockResolvedValue(undefined)
    cacheOpenMock.mockClear()
    fetchMock.mockResolvedValue({ ok: true, clone: () => ({ ok: true }) })
    setOnline(true)
    const cachesApi = { open: cacheOpenMock }
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('caches', cachesApi)
    Object.defineProperty(globalThis, 'caches', {
      configurable: true,
      value: cachesApi,
    })
    vi.stubGlobal('window', {
      ...globalThis,
      location: { origin: 'http://localhost:3000' },
    })
    const storage: Record<string, string> = {}
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) => storage[key] ?? null),
      setItem: vi.fn((key: string, value: string) => {
        storage[key] = value
      }),
      removeItem: vi.fn((key: string) => {
        delete storage[key]
      }),
    })
    vi.resetModules()
  })

  it('buildPriorityOfflineRoutePaths includes base and installation edit/detail URLs', async () => {
    await memoryOfflineDB.putMany('installations', [{ id: 'INST-1' }, { id: 'INST-2' }])

    const { buildPriorityOfflineRoutePaths } = await import('@/lib/sync/warm-offline-routes')
    const paths = await buildPriorityOfflineRoutePaths()

    expect(paths).toContain('/installations')
    expect(paths).toContain('/installations/new')
    expect(paths).toContain('/surveys')
    expect(paths).toContain('/surveys/new')
    expect(paths).toContain('/installations/INST-1/edit')
    expect(paths).toContain('/installations/INST-2/edit')
    expect(paths).toContain('/installations/INST-1')
  })

  it('sorts installations by most recent activity for edit priority', async () => {
    await memoryOfflineDB.putMany('installations', [
      { id: 'OLD', createdAt: '2020-01-01T00:00:00.000Z' },
      { id: 'NEW', createdAt: '2025-06-01T00:00:00.000Z' },
    ])

    const { buildPriorityOfflineRoutePaths } = await import('@/lib/sync/warm-offline-routes')
    const paths = await buildPriorityOfflineRoutePaths()
    const editIndexNew = paths.indexOf('/installations/NEW/edit')
    const editIndexOld = paths.indexOf('/installations/OLD/edit')
    expect(editIndexNew).toBeGreaterThan(-1)
    expect(editIndexOld).toBeGreaterThan(-1)
    expect(editIndexNew).toBeLessThan(editIndexOld)
  })

  it('warmOfflineRoutes skips when offline', async () => {
    setOnline(false)
    await memoryOfflineDB.putMany('installations', [{ id: 'INST-1' }])

    const { warmOfflineRoutes } = await import('@/lib/sync/warm-offline-routes')
    const result = await warmOfflineRoutes()

    expect(result).toEqual({ warmed: 0, total: 0, failed: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('warmOfflineRoutes fetches paths in parallel and stores in Workbox caches', async () => {
    await memoryOfflineDB.putMany('installations', [{ id: 'INST-1', createdAt: '2025-01-01T00:00:00.000Z' }])

    const { warmOfflineRoutes, OFFLINE_WARM_HEADER } = await import('@/lib/sync/warm-offline-routes')
    const progress: Array<{ done: number; total: number }> = []
    const result = await warmOfflineRoutes((p) => progress.push({ done: p.done, total: p.total }), {
      concurrency: 3,
    })

    expect(result.total).toBe(6)
    expect(result.warmed).toBe(6)
    expect(result.failed).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(6)
    const firstCall = fetchMock.mock.calls[0][0] as Request
    expect(firstCall.url).toBe('http://localhost:3000/installations')
    expect(firstCall.headers.get(OFFLINE_WARM_HEADER)).toBe('1')
    expect(cacheOpenMock).toHaveBeenCalled()
    expect(cachePutMock).toHaveBeenCalledTimes(12)
    expect(progress.at(-1)).toEqual({ done: 6, total: 6 })
  })

  it('incremental warm skips paths already recorded', async () => {
    await memoryOfflineDB.putMany('installations', [{ id: 'INST-1', createdAt: '2025-01-01T00:00:00.000Z' }])

    const mod = await import('@/lib/sync/warm-offline-routes')
    await mod.warmOfflineRoutes()

    fetchMock.mockClear()
    cachePutMock.mockClear()

    const result = await mod.warmOfflineRoutes(undefined, { incremental: true })
    expect(result.total).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('warmSingleOfflinePath warms one edit URL', async () => {
    const { warmSingleOfflinePath } = await import('@/lib/sync/warm-offline-routes')
    const ok = await warmSingleOfflinePath('/installations/INST-99/edit')
    expect(ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(cachePutMock).toHaveBeenCalledTimes(2)
  })

  it('isOfflinePathCached returns true when cache matches', async () => {
    cacheMatchMock.mockResolvedValue({ ok: true })
    const { isOfflinePathCached } = await import('@/lib/sync/warm-offline-routes')
    const cached = await isOfflinePathCached('/installations/INST-1/edit')
    expect(cached).toBe(true)
    expect(cacheOpenMock).toHaveBeenCalledWith('installations-pages')
  })
})
