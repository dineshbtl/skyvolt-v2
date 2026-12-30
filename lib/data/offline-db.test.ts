import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', globalThis)

let idbPolyfillReady = false
try {
  await import('fake-indexeddb/auto')
  idbPolyfillReady = typeof indexedDB !== 'undefined'
} catch {
  idbPolyfillReady = false
}

describe.skipIf(!idbPolyfillReady)('OfflineDB (IndexedDB stores)', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('stores and retrieves pendingBlobs by mutationId', async () => {
    const { offlineDB } = await import('@/lib/data/offline-db')
    const mutationId = 'mut_test_1'
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })
    await offlineDB.putOne('pendingBlobs', {
      id: 'blob_1',
      mutationId,
      fieldKey: 'aadhaarCard',
      blob,
      fileName: 'aadhaar.jpg',
      mimeType: 'image/jpeg',
    })
    const found = (await offlineDB.getBlobsByMutationId(mutationId)) as {
      fieldKey: string
      blob: Blob
    }[]
    expect(found).toHaveLength(1)
    expect(found[0].fieldKey).toBe('aadhaarCard')
    expect(found[0].blob.size).toBe(3)
    await offlineDB.deleteBlobsByMutationId(mutationId)
    expect(await offlineDB.getBlobsByMutationId(mutationId)).toHaveLength(0)
  })
})
