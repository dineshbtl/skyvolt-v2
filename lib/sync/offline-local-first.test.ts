import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryOfflineDB, resetMemoryOfflineDB } from '@/lib/sync/test-helpers/memory-offline-db'
import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'

vi.mock('@/lib/data/offline-db', () => ({
  offlineDB: memoryOfflineDB,
}))

vi.mock('@/lib/supabase/config', () => ({
  assertSupabaseConfigured: vi.fn(),
  isSupabaseConfigured: vi.fn(() => true),
}))

const listSurveysFromSupabasePaginated = vi.fn()
vi.mock('@/lib/supabase/surveys', () => ({
  listSurveysFromSupabasePaginated: (...args: unknown[]) => listSurveysFromSupabasePaginated(...args),
}))

function setOnline(online: boolean) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: online },
  })
}

describe('offline local-first data layer', () => {
  beforeEach(() => {
    resetMemoryOfflineDB()
    setOnline(true)
    listSurveysFromSupabasePaginated.mockReset()
    vi.unstubAllGlobals()
    vi.stubGlobal('window', {
      ...globalThis,
      location: { origin: 'http://localhost:3000' },
      __skyvoltOfflineFetchInstalled: undefined,
    })
    vi.stubGlobal('navigator', { onLine: true })
    vi.resetModules()
  })

  it('listSurveysPaginated reads IndexedDB when offline without calling Supabase', async () => {
    setOnline(false)
    await memoryOfflineDB.putMany('surveys', [
      {
        id: 'SRV-001',
        projectId: ACTIVE_PROJECT_ID,
        beneficiaryName: 'Cached User',
        serviceNo: 'SN-001',
        status: 'pending',
      },
    ])

    const { listSurveysPaginated } = await import('@/lib/data/surveys')
    const result = await listSurveysPaginated({ limit: 20, offset: 0 })

    expect(listSurveysFromSupabasePaginated).not.toHaveBeenCalled()
    expect(result.items).toHaveLength(1)
    expect(result.items[0].beneficiaryName).toBe('Cached User')
  })

  it('listSurveysPaginated returns empty list when offline and cache is empty', async () => {
    setOnline(false)
    const { listSurveysPaginated } = await import('@/lib/data/surveys')
    const result = await listSurveysPaginated({ limit: 20, offset: 0 })
    expect(result).toEqual({ items: [], total: 0 })
    expect(listSurveysFromSupabasePaginated).not.toHaveBeenCalled()
  })

  it('listInstallationsPaginated reads IndexedDB when offline without fetch', async () => {
    setOnline(false)
    await memoryOfflineDB.putMany('installations', [
      {
        id: 'INST-001',
        projectId: ACTIVE_PROJECT_ID,
        customerName: 'Cached Customer',
        status: 'pending',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ])

    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { listInstallationsPaginated } = await import('@/lib/data/installations')
    const result = await listInstallationsPaginated({ limit: 10, offset: 0, includeKpi: true })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.items).toHaveLength(1)
    expect(result.items[0].customerName).toBe('Cached Customer')
    expect(result.kpi?.total).toBe(1)
  })

  it('installOfflineFetchInterceptor serves installations list from cache when offline', async () => {
    setOnline(false)
    const networkFetch = vi.fn().mockRejectedValue(new Error('network down'))
    vi.stubGlobal('fetch', networkFetch)
    Object.assign(window, { fetch: networkFetch, __skyvoltOfflineFetchInstalled: undefined })

    await memoryOfflineDB.putMany('installations', [
      {
        id: 'INST-002',
        projectId: ACTIVE_PROJECT_ID,
        customerName: 'Interceptor Customer',
        status: 'in_progress',
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ])

    const { installOfflineFetchInterceptor } = await import('@/lib/sync/offline-fetch-interceptor')
    installOfflineFetchInterceptor()

    const res = await window.fetch('/api/installations/list?limit=10&offset=0&includeKpi=1')
    expect(networkFetch).not.toHaveBeenCalled()
    expect(res.ok).toBe(true)
    const json = (await res.json()) as { items: { customerName: string }[]; total: number }
    expect(json.total).toBe(1)
    expect(json.items[0].customerName).toBe('Interceptor Customer')
  })

  it('buildOptimisticSurvey defaults projectId for offline list visibility', async () => {
    const { buildOptimisticSurvey } = await import('@/lib/sync/sync-engine')
    const survey = buildOptimisticSurvey(
      {
        input: {
          beneficiaryName: 'Offline Create',
          serviceNo: 'SN-OFF',
          aadharNo: '123456789012',
          discomName: 'DISCOM',
          plantType: 'On Grid',
          buildingHeight: 0,
          totalRoofs: '1',
          roofType: 'RCC',
          siteLocation: { section: 'A', subDivision: 'B' },
          bankDetails: { bankName: 'X', accountNo: '1', ifsc: 'IFSC0001' },
        },
        siteDetails: {},
        meta: {},
      },
      'mut_test_offline',
    )
    expect(survey.projectId).toBe(ACTIVE_PROJECT_ID)
    expect(survey.id).toBe('LOCAL-mut_test_offline')
  })
})
