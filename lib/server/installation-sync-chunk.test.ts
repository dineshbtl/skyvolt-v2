import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchInstallationSyncChunk } from '@/lib/server/installation-sync-chunk'

const from = vi.fn()
const range = vi.fn()
const eq = vi.fn()
const order = vi.fn()
const select = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => ({
    from,
  }),
}))

describe('fetchInstallationSyncChunk', () => {
  beforeEach(() => {
    from.mockReset()
    select.mockReset()
    eq.mockReset()
    order.mockReset()
    range.mockReset()

    from.mockReturnValue({ select })
    select.mockReturnValue({ eq })
    eq.mockReturnValue({ order })
    order.mockReturnValue({ range })
  })

  it('requests exact count only on first chunk', async () => {
    range.mockResolvedValue({ data: [{ id: 'INST-1' }], error: null, count: 5 })

    const first = await fetchInstallationSyncChunk({ offset: 0, limit: 250, useCache: false })
    expect(select).toHaveBeenCalledWith('*', { count: 'exact' })
    expect(first.total).toBe(5)

    range.mockResolvedValue({ data: [{ id: 'INST-2' }], error: null, count: null })
    const second = await fetchInstallationSyncChunk({ offset: 250, limit: 250, useCache: false })
    expect(select).toHaveBeenLastCalledWith('*', undefined)
    expect(second.total).toBeNull()
  })
})
