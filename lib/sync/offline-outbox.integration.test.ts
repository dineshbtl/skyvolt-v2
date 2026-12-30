import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryOfflineDB, resetMemoryOfflineDB } from '@/lib/sync/test-helpers/memory-offline-db'

vi.mock('@/lib/data/offline-db', () => ({
  offlineDB: memoryOfflineDB,
}))

vi.mock('@/lib/sync/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/sync/types')>()
  return { ...actual, dispatchSyncChange: vi.fn() }
})

import {
  appendSyncHistory,
  enqueueSurveyMutation,
  getMutationBlobs,
  listSyncHistory,
  markBlobUploaded,
  removeMutation,
  resetOrphanedSyncingMutations,
  updateMutation,
} from '@/lib/sync/offline-outbox'
import type { SurveyCreatePayload } from '@/lib/sync/types'

const surveyPayload: SurveyCreatePayload = {
  input: {
    beneficiaryName: 'Test Beneficiary',
    serviceNo: 'SRV-001',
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
}

function mockJpegFile(name: string, size = 128): File {
  const bytes = new Uint8Array(size)
  return new File([bytes], name, { type: 'image/jpeg' })
}

describe('offline-outbox integration (photos in pendingBlobs)', () => {
  beforeEach(() => {
    resetMemoryOfflineDB()
  })

  it('enqueueSurveyMutation stores mutation and photo blobs in browser DB stores', async () => {
    const mutation = await enqueueSurveyMutation('survey_create', surveyPayload, {
      aadhaarCard: mockJpegFile('aadhaar.jpg'),
      beneficiaryPhoto: mockJpegFile('beneficiary.jpg'),
    })

    const blobs = await getMutationBlobs(mutation.id)
    expect(blobs).toHaveLength(2)
    expect(blobs.map((b) => b.fieldKey).sort()).toEqual(['aadhaarCard', 'beneficiaryPhoto'])
    expect(blobs.every((b) => b.mutationId === mutation.id)).toBe(true)
    expect(blobs.every((b) => b.blob.size > 0)).toBe(true)

    const mutations = await memoryOfflineDB.getAll('pendingMutations')
    expect(mutations).toHaveLength(1)
    expect(mutations[0].id).toBe(mutation.id)
  })

  it('markBlobUploaded sets uploadedUrl on blob record', async () => {
    const mutation = await enqueueSurveyMutation('survey_create', surveyPayload, {
      eBill: mockJpegFile('ebill.jpg'),
    })
    const [blob] = await getMutationBlobs(mutation.id)
    await markBlobUploaded(blob.id, 'https://example.com/ebill.jpg')
    const updated = await getMutationBlobs(mutation.id)
    expect(updated[0].uploadedUrl).toBe('https://example.com/ebill.jpg')
  })

  it('removeMutation clears pendingMutations and pendingBlobs', async () => {
    const mutation = await enqueueSurveyMutation('survey_create', surveyPayload, {
      panCard: mockJpegFile('pan.jpg'),
    })
    await removeMutation(mutation.id)
    expect(await getMutationBlobs(mutation.id)).toHaveLength(0)
    expect(await memoryOfflineDB.getAll('pendingMutations')).toHaveLength(0)
  })

  it('resetOrphanedSyncingMutations moves syncing rows back to pending', async () => {
    const mutation = await enqueueSurveyMutation('survey_create', surveyPayload, {})
    await updateMutation({ id: mutation.id, status: 'syncing' })
    await resetOrphanedSyncingMutations()
    const row = await memoryOfflineDB.getOne<typeof mutation>('pendingMutations', mutation.id)
    expect(row?.status).toBe('pending')
  })

  it('appendSyncHistory keeps at most 20 entries', async () => {
    for (let i = 0; i < 22; i++) {
      await appendSyncHistory({
        type: 'survey_create',
        label: `Survey ${i}`,
        entityId: `SUR-${i}`,
        syncedAt: new Date(2026, 0, 1, 0, i).toISOString(),
      })
    }
    const history = await listSyncHistory()
    expect(history.length).toBeLessThanOrEqual(20)
    expect(history[0].label).toMatch(/Survey/)
  })
})
