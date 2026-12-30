import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryOfflineDB, resetMemoryOfflineDB } from '@/lib/sync/test-helpers/memory-offline-db'

vi.mock('@/lib/data/offline-db', () => ({
  offlineDB: memoryOfflineDB,
}))

describe('cache-gate bootstrap', () => {
  const store: Record<string, string> = {}

  beforeEach(() => {
    resetMemoryOfflineDB()
    for (const key of Object.keys(store)) delete store[key]
    const mockStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value
      },
      removeItem: (key: string) => {
        delete store[key]
      },
    }
    vi.stubGlobal('localStorage', mockStorage)
    vi.stubGlobal('window', { localStorage: mockStorage })
    vi.resetModules()
  })

  it('isBootstrapComplete is false when only partial paginated cache exists', async () => {
    await memoryOfflineDB.putMany('surveys', [{ id: 'SRV-1' }, { id: 'SRV-2' }])
    await memoryOfflineDB.putMany('installations', [{ id: 'INST-1' }])

    const { isBootstrapComplete } = await import('@/lib/sync/cache-gate')
    expect(await isBootstrapComplete()).toBe(false)
  })

  it('isBootstrapComplete is true when bootstrap flag matches local counts', async () => {
    await memoryOfflineDB.putMany('surveys', [{ id: 'SRV-1' }, { id: 'SRV-2' }])
    await memoryOfflineDB.putMany('installations', [{ id: 'INST-1' }])

    const { persistOfflineBootstrap, isBootstrapComplete } = await import('@/lib/sync/cache-gate')
    persistOfflineBootstrap({ surveyCount: 2, installationCount: 1 })

    expect(await isBootstrapComplete()).toBe(true)
  })

  it('isRouteWarmComplete uses persisted warm status', async () => {
    const { persistOfflineRouteWarm, isRouteWarmComplete } = await import('@/lib/sync/cache-gate')
    expect(isRouteWarmComplete()).toBe(false)
    persistOfflineRouteWarm({ warmed: 3, total: 5 })
    expect(isRouteWarmComplete()).toBe(false)
    persistOfflineRouteWarm({ warmed: 5, total: 5 })
    expect(isRouteWarmComplete()).toBe(true)
    expect(isRouteWarmComplete({ warmed: 2, total: 5, warming: false })).toBe(false)
    expect(isRouteWarmComplete({ warmed: 5, total: 5, warming: true })).toBe(false)
    expect(isRouteWarmComplete({ warmed: 5, total: 5, warming: false })).toBe(true)
  })

  it('isBootstrapComplete is false when local count dropped below bootstrap', async () => {
    await memoryOfflineDB.putMany('surveys', [{ id: 'SRV-1' }])
    await memoryOfflineDB.putMany('installations', [{ id: 'INST-1' }])

    const { persistOfflineBootstrap, isBootstrapComplete } = await import('@/lib/sync/cache-gate')
    persistOfflineBootstrap({ surveyCount: 100, installationCount: 1 })

    expect(await isBootstrapComplete()).toBe(false)
  })
})
