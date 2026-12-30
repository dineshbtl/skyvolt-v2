import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockFetchChunk = vi.fn()
const mockTryResolveAuthenticatedActor = vi.fn()

vi.mock('@/lib/server/installation-sync-chunk', () => ({
  fetchInstallationSyncChunk: (...args: unknown[]) => mockFetchChunk(...args),
}))

vi.mock('@/lib/server/authz', () => ({
  tryResolveAuthenticatedActor: (...args: unknown[]) => mockTryResolveAuthenticatedActor(...args),
}))

describe('GET /api/installations/sync-chunk', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mockTryResolveAuthenticatedActor.mockResolvedValue({ userId: 'USR-001', role: 'installer' })
    mockFetchChunk.mockResolvedValue({
      items: [{ id: 'INST-001', customer_name: 'Test' }],
      total: 413,
    })
  })

  it('returns full installation page with count on first chunk', async () => {
    const { GET } = await import('./route')
    const res = await GET(new Request('http://localhost/api/installations/sync-chunk?offset=0&limit=250'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.items).toHaveLength(1)
    expect(json.total).toBe(413)
    expect(mockFetchChunk).toHaveBeenCalledWith({ offset: 0, limit: 250, useCache: true })
  })

  it('returns 401 when unauthenticated', async () => {
    mockTryResolveAuthenticatedActor.mockRejectedValue(new Error('Unauthorized'))
    const { GET } = await import('./route')
    const res = await GET(new Request('http://localhost/api/installations/sync-chunk?offset=0&limit=250'))
    expect(res.status).toBe(401)
  })
})
