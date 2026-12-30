import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildOptimisticSurvey } from '@/lib/sync/sync-engine'
import type { SurveyCreatePayload } from '@/lib/sync/types'

describe('sync-engine buildOptimisticSurvey', () => {
  it('uses LOCAL- id prefix and payload fields', () => {
    const payload: SurveyCreatePayload = {
      input: {
        beneficiaryName: 'Rama',
        serviceNo: 'S-99',
        aadharNo: '999988887777',
        discomName: 'APEPDCL',
        plantType: 'On Grid',
        buildingHeight: 10,
        totalRoofs: '2',
        roofType: 'RCC',
        siteLocation: { section: 'S1', subDivision: 'SD1' },
        bankDetails: { bankName: 'SBI', accountNo: '123', ifsc: 'SBIN0001' },
      },
      siteDetails: { overallFeasibility: 'feasible' },
      meta: {},
      submittedById: 'USR-1',
    }
    const survey = buildOptimisticSurvey(payload, 'mut_abc123')
    expect(survey.id).toBe('LOCAL-mut_abc123')
    expect(survey.beneficiaryName).toBe('Rama')
    expect(survey.serviceNo).toBe('S-99')
    expect(survey.status).toBe('pending')
  })
})

describe('createSurveyResilient upload order', () => {
  const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }))

  beforeEach(() => {
    vi.resetModules()
    fetchMock.mockReset()
    vi.doMock('@/lib/data/auth-headers', () => ({
      buildAuthHeaders: vi.fn().mockResolvedValue({ Authorization: 'Bearer t' }),
    }))
    vi.doMock('@/lib/data/fetch-with-timeout', () => ({
      fetchWithTimeout: (url: string, init?: RequestInit) => fetchMock(url, init),
    }))
    vi.doMock('@/lib/data/offline-db', () => ({
      offlineDB: { putOne: vi.fn().mockResolvedValue(undefined) },
    }))
  })

  it('calls next-id, upload-file, then finalize', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'SUR-100' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          meta: { name: 'a.jpg', type: 'image/jpeg', size: 10, url: 'https://x/a.jpg' },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          survey: { id: 'SUR-100', beneficiaryName: 'Rama', serviceNo: 'S-1', status: 'pending' },
        }),
      })

    const { createSurveyResilient } = await import('@/lib/sync/sync-engine')
    const file = new File([new Uint8Array([1, 2])], 'aadhaar.jpg', { type: 'image/jpeg' })
    const survey = await createSurveyResilient(
      {
        input: {
          beneficiaryName: 'Rama',
          serviceNo: 'S-1',
          aadharNo: '111122223333',
          discomName: 'D',
          plantType: 'On Grid',
          buildingHeight: 0,
          totalRoofs: '1',
          roofType: 'RCC',
          siteLocation: { section: 'A', subDivision: 'B' },
          bankDetails: { bankName: 'B', accountNo: '1', ifsc: 'IFSC' },
        },
        siteDetails: {},
        meta: {},
      },
      { aadhaarCard: file },
    )

    expect(survey.id).toBe('SUR-100')
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes('next-id'))).toBe(true)
    expect(urls.some((u) => u.includes('upload-file'))).toBe(true)
    expect(urls.some((u) => u.includes('finalize'))).toBe(true)
  })
})
