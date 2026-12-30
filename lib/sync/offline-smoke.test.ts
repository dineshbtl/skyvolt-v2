/**
 * Offline smoke tests — installations (primary), users, inspections, bootstrap gate.
 */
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

const listUsersFromSupabase = vi.fn()
vi.mock('@/lib/supabase/users', () => ({
  listUsersFromSupabase: (...args: unknown[]) => listUsersFromSupabase(...args),
}))

const listInspectionsFromSupabasePaginated = vi.fn()
vi.mock('@/lib/supabase/inspections', () => ({
  listInspectionsFromSupabasePaginated: (...args: unknown[]) =>
    listInspectionsFromSupabasePaginated(...args),
}))

vi.mock('@/lib/sync/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/sync/types')>()
  return { ...actual, dispatchSyncChange: vi.fn() }
})

function setOnline(online: boolean) {
  vi.stubGlobal('navigator', { onLine: online })
}

function stubLocalStorage() {
  const store: Record<string, string> = {}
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
  vi.stubGlobal('window', {
    ...globalThis,
    localStorage: mockStorage,
    location: { origin: 'http://localhost:3000' },
    dispatchEvent: vi.fn(),
    __skyvoltOfflineFetchInstalled: undefined,
  })
}

const sampleInstallation = {
  id: 'INST-SMOKE-001',
  projectId: ACTIVE_PROJECT_ID,
  customerName: 'Smoke Test Customer',
  address: '123 Offline St',
  status: 'pending' as const,
  materials: [],
  photos: [],
  createdAt: '2026-05-25T00:00:00.000Z',
}

const sampleUser = {
  id: 'USR-SMOKE-001',
  name: 'Offline User',
  email: 'offline@example.com',
  role: 'installer' as const,
  status: 'active' as const,
  createdAt: '2026-05-25T00:00:00.000Z',
}

const sampleInspection = {
  id: 'INSP-SMOKE-001',
  installationId: 'INST-SMOKE-001',
  projectId: ACTIVE_PROJECT_ID,
  customerName: 'Smoke Inspection',
  address: '123 Offline St',
  status: 'pending' as const,
  managerApproval: { approved: false, remarks: '' },
  createdAt: '2026-05-25T00:00:00.000Z',
}

describe('offline smoke', () => {
  beforeEach(() => {
    resetMemoryOfflineDB()
    setOnline(true)
    listUsersFromSupabase.mockReset()
    listInspectionsFromSupabasePaginated.mockReset()
    vi.unstubAllGlobals()
    stubLocalStorage()
    vi.stubGlobal('navigator', { onLine: true })
    vi.resetModules()
  })

  describe('installations', () => {
    it('list: reads IndexedDB when offline (no network)', async () => {
      setOnline(false)
      await memoryOfflineDB.putMany('installations', [sampleInstallation])
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)

      const { listInstallationsPaginated } = await import('@/lib/data/installations')
      const result = await listInstallationsPaginated({ limit: 10, offset: 0 })

      expect(fetchMock).not.toHaveBeenCalled()
      expect(result.items).toHaveLength(1)
      expect(result.items[0].customerName).toBe('Smoke Test Customer')
    })

    it('detail: getInstallationById returns cached row when offline', async () => {
      setOnline(false)
      await memoryOfflineDB.putOne('installations', sampleInstallation)

      const { getInstallationById } = await import('@/lib/data/installations')
      const one = await getInstallationById('INST-SMOKE-001')

      expect(one?.customerName).toBe('Smoke Test Customer')
    })

    it('list API interceptor: serves /api/installations/list from cache when offline', async () => {
      setOnline(false)
      const networkFetch = vi.fn().mockRejectedValue(new Error('network down'))
      vi.stubGlobal('fetch', networkFetch)
      Object.assign(window, {
        fetch: networkFetch,
        __skyvoltOfflineFetchInstalled: undefined,
        dispatchEvent: vi.fn(),
      })

      await memoryOfflineDB.putMany('installations', [sampleInstallation])

      const { installOfflineFetchInterceptor } = await import('@/lib/sync/offline-fetch-interceptor')
      installOfflineFetchInterceptor()

      const res = await window.fetch('/api/installations/list?limit=10&offset=0')
      expect(networkFetch).not.toHaveBeenCalled()
      expect(res.ok).toBe(true)
      const json = (await res.json()) as { items: { id: string }[]; total: number }
      expect(json.total).toBe(1)
      expect(json.items[0].id).toBe('INST-SMOKE-001')
    })

    it('create: queues optimistic LOCAL- installation when offline', async () => {
      setOnline(false)
      const { createInstallation } = await import('@/lib/data/installations')

      const created = await createInstallation(
        {
          projectId: ACTIVE_PROJECT_ID,
          customerName: 'New Offline',
          address: '456 Offline Lane St',
          engineerName: 'Eng',
        },
        { materials: [], photos: [] },
      )

      expect(created.id).toMatch(/^LOCAL-/)
      expect(created.customerName).toBe('New Offline')

      const pending = await memoryOfflineDB.getAll('pendingMutations')
      expect(pending.length).toBeGreaterThanOrEqual(1)

      const all = await memoryOfflineDB.getAll('installations')
      expect(all.some((i) => (i as { id: string }).id === created.id)).toBe(true)
    })

    it('bootstrap: isBootstrapComplete when local installations meet target', async () => {
      const { persistOfflineBootstrap, isBootstrapComplete } = await import('@/lib/sync/cache-gate')
      await memoryOfflineDB.putMany('installations', [sampleInstallation])
      await memoryOfflineDB.putMany('surveys', [
        {
          id: 'SRV-1',
          projectId: ACTIVE_PROJECT_ID,
          beneficiaryName: 'A',
          serviceNo: '1',
          status: 'pending',
        },
      ])
      persistOfflineBootstrap({ surveyCount: 1, installationCount: 1 })
      expect(await isBootstrapComplete()).toBe(true)
    })
  })

  describe('users', () => {
    it('list: reads IndexedDB when offline (no Supabase)', async () => {
      setOnline(false)
      await memoryOfflineDB.putMany('users', [sampleUser])

      const { listUsers } = await import('@/lib/data/users')
      const list = await listUsers()

      expect(listUsersFromSupabase).not.toHaveBeenCalled()
      expect(list).toHaveLength(1)
      expect(list[0].email).toBe('offline@example.com')
    })

    it('listUsersLocally returns null when cache empty', async () => {
      setOnline(false)
      const { listUsersLocally } = await import('@/lib/data/users')
      expect(await listUsersLocally()).toBeNull()
    })
  })

  describe('inspections', () => {
    it('list: reads IndexedDB when offline (no Supabase)', async () => {
      setOnline(false)
      await memoryOfflineDB.putMany('inspections', [sampleInspection])

      const { listInspectionsPaginated } = await import('@/lib/data/inspections')
      const result = await listInspectionsPaginated({ limit: 10, offset: 0 })

      expect(listInspectionsFromSupabasePaginated).not.toHaveBeenCalled()
      expect(result.items).toHaveLength(1)
      expect(result.items[0].id).toBe('INSP-SMOKE-001')
    })

    it('peekInspectionById returns cached inspection when offline', async () => {
      setOnline(false)
      await memoryOfflineDB.putOne('inspections', {
        ...sampleInspection,
        activity: [],
      })

      const { peekInspectionById } = await import('@/lib/data/inspections')
      const one = await peekInspectionById('INSP-SMOKE-001')
      expect(one?.customerName).toBe('Smoke Inspection')
    })
  })
})
