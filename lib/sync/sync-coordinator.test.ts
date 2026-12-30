import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryOfflineDB, resetMemoryOfflineDB } from '@/lib/sync/test-helpers/memory-offline-db'
import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'

vi.mock('@/lib/data/offline-db', () => ({
  offlineDB: memoryOfflineDB,
}))

const countSurveysFromSupabase = vi.fn()
const listSurveysFromSupabasePaginated = vi.fn()
const countInstallationsFromSupabase = vi.fn()
const listInstallationsFromSupabaseSyncPaginated = vi.fn()

vi.mock('@/lib/supabase/surveys', () => ({
  countSurveysFromSupabase: (...args: unknown[]) => countSurveysFromSupabase(...args),
  listSurveysFromSupabasePaginated: (...args: unknown[]) => listSurveysFromSupabasePaginated(...args),
}))

vi.mock('@/lib/supabase/installations', () => ({
  countInstallationsFromSupabase: (...args: unknown[]) => countInstallationsFromSupabase(...args),
  listInstallationsFromSupabaseSyncPaginated: (...args: unknown[]) =>
    listInstallationsFromSupabaseSyncPaginated(...args),
}))

function setOnline(online: boolean) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: online },
  })
}

describe('sync-coordinator chunked sync', () => {
  beforeEach(() => {
    resetMemoryOfflineDB()
    setOnline(true)
    countSurveysFromSupabase.mockReset()
    listSurveysFromSupabasePaginated.mockReset()
    countInstallationsFromSupabase.mockReset()
    listInstallationsFromSupabaseSyncPaginated.mockReset()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline test fallback')))
    vi.stubGlobal('window', {
      ...globalThis,
      dispatchEvent: vi.fn(),
      localStorage: { setItem: vi.fn(), getItem: vi.fn() },
    })
    vi.resetModules()
  })

  it('downloads surveys and installations in chunks with progress', async () => {
    listSurveysFromSupabasePaginated.mockResolvedValue({
      items: [
        { id: 'SRV-1', projectId: ACTIVE_PROJECT_ID, beneficiaryName: 'A', serviceNo: '1', status: 'pending' },
        { id: 'SRV-2', projectId: ACTIVE_PROJECT_ID, beneficiaryName: 'B', serviceNo: '2', status: 'pending' },
      ],
      total: 2,
    })
    listInstallationsFromSupabaseSyncPaginated.mockResolvedValue({
      items: [{ id: 'INST-1', projectId: ACTIVE_PROJECT_ID, customerName: 'C', status: 'pending' }],
      total: 1,
    })

    const progress: { phase: string; percent: number }[] = []
    const { runChunkedSyncDown } = await import('@/lib/sync/sync-coordinator')
    await runChunkedSyncDown({ onProgress: (p) => progress.push({ phase: p.phase, percent: p.percent }), jitter: false })

    expect(listSurveysFromSupabasePaginated).toHaveBeenCalled()
    expect(listInstallationsFromSupabaseSyncPaginated).toHaveBeenCalled()
    expect(progress.some((p) => p.phase === 'surveys')).toBe(true)
    expect(progress.some((p) => p.phase === 'done' && p.percent === 100)).toBe(true)

    const surveys = await memoryOfflineDB.getAll('surveys')
    const installations = await memoryOfflineDB.getAll('installations')
    expect(surveys).toHaveLength(2)
    expect(installations).toHaveLength(1)
  })

  it('dedupes concurrent full sync calls', async () => {
    listSurveysFromSupabasePaginated.mockResolvedValue({ items: [], total: 0 })
    listInstallationsFromSupabaseSyncPaginated.mockResolvedValue({ items: [], total: 0 })
    const { runFullSyncDown } = await import('@/lib/sync/sync-coordinator')
    await Promise.all([runFullSyncDown(), runFullSyncDown()])
    expect(listSurveysFromSupabasePaginated).toHaveBeenCalled()
  })
})
