import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockFetchChunk = vi.fn()
const mockTryResolveAuthenticatedActor = vi.fn()

vi.mock('@/lib/server/survey-sync-chunk', () => ({
  fetchSurveySyncChunk: (...args: unknown[]) => mockFetchChunk(...args),
}))

vi.mock('@/lib/server/authz', () => ({
  tryResolveAuthenticatedActor: (...args: unknown[]) => mockTryResolveAuthenticatedActor(...args),
}))

describe('GET /api/surveys/sync-chunk', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mockTryResolveAuthenticatedActor.mockResolvedValue({ userId: 'USR-001', role: 'surveyor' })
    mockFetchChunk.mockResolvedValue({
      items: [{ id: 'SUR-001', beneficiary_name: 'Test', service_no: 'S-1' }],
      total: 8968,
    })
  })

  it('returns slim survey page with count on first chunk', async () => {
    const { GET } = await import('./route')
    const res = await GET(new Request('http://localhost/api/surveys/sync-chunk?offset=0&limit=250'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.items).toHaveLength(1)
    expect(json.total).toBe(8968)
    expect(mockFetchChunk).toHaveBeenCalledWith({ offset: 0, limit: 250, useCache: true })
  })

  it('returns 401 when unauthenticated', async () => {
    mockTryResolveAuthenticatedActor.mockRejectedValue(new Error('Unauthorized'))
    const { GET } = await import('./route')
    const res = await GET(new Request('http://localhost/api/surveys/sync-chunk?offset=0&limit=250'))
    expect(res.status).toBe(401)
  })
})
