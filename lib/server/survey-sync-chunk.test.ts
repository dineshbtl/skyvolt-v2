import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchSurveySyncChunk } from '@/lib/server/survey-sync-chunk'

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

describe('fetchSurveySyncChunk', () => {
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
    range.mockResolvedValue({ data: [{ id: 'SUR-1' }], error: null, count: 1 })

    const first = await fetchSurveySyncChunk({ offset: 0, limit: 250, useCache: false })
    expect(select).toHaveBeenCalledWith(expect.any(String), { count: 'exact' })
    expect(first.total).toBe(1)

    range.mockResolvedValue({ data: [{ id: 'SUR-2' }], error: null, count: null })
    const second = await fetchSurveySyncChunk({ offset: 250, limit: 250, useCache: false })
    expect(select).toHaveBeenLastCalledWith(expect.any(String), undefined)
    expect(second.total).toBeNull()
  })
})
