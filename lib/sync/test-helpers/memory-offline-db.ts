/**
 * In-memory OfflineDB stand-in for Vitest (no browser IndexedDB required).
 */
const memoryStores: Record<string, Map<string, unknown>> = {}

function getStore(name: string): Map<string, unknown> {
  if (!memoryStores[name]) memoryStores[name] = new Map()
  return memoryStores[name]
}

export const memoryOfflineDB = {
  async putMany(storeName: string, items: { id: string }[]): Promise<void> {
    const s = getStore(storeName)
    for (const item of items) {
      if (item?.id) s.set(item.id, item)
    }
  },

  async putOne(storeName: string, item: { id: string }): Promise<void> {
    if (!item?.id) return
    getStore(storeName).set(item.id, item)
  },

  async getAll<T>(storeName: string): Promise<T[]> {
    return [...getStore(storeName).values()] as T[]
  },

  async getOne<T>(storeName: string, id: string): Promise<T | undefined> {
    return getStore(storeName).get(id) as T | undefined
  },

  async deleteOne(storeName: string, id: string): Promise<void> {
    getStore(storeName).delete(id)
  },

  async getBlobsByMutationId(mutationId: string): Promise<unknown[]> {
    return [...getStore('pendingBlobs').values()].filter(
      (b) => (b as { mutationId?: string }).mutationId === mutationId,
    )
  },

  async deleteBlobsByMutationId(mutationId: string): Promise<void> {
    for (const [id, blob] of [...getStore('pendingBlobs')]) {
      if ((blob as { mutationId?: string }).mutationId === mutationId) {
        getStore('pendingBlobs').delete(id)
      }
    }
  },
}

export function resetMemoryOfflineDB(): void {
  for (const key of Object.keys(memoryStores)) {
    memoryStores[key].clear()
  }
}
