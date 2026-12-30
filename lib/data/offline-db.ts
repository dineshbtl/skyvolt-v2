/**
 * Zero-dependency native IndexedDB local client database for SolarEPC.
 * Caches fetched entities and stores offline mutation outbox + photo blobs.
 */

export class OfflineDB {
  private dbName = 'SolarEPCOfflineDB'
  private version = 5
  private db: IDBDatabase | null = null

  private getDB(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB is not available'))
    }
    if (this.db) return Promise.resolve(this.db)
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('IndexedDB open request timed out after 3000ms'))
      }, 3000)

      const request = indexedDB.open(this.dbName, this.version)

      request.onupgradeneeded = () => {
        const db = request.result
        const entityStores = ['projects', 'surveys', 'installations', 'inspections', 'users']
        for (const store of entityStores) {
          if (!db.objectStoreNames.contains(store)) {
            db.createObjectStore(store, { keyPath: 'id' })
          }
        }
        if (!db.objectStoreNames.contains('pendingMutations')) {
          db.createObjectStore('pendingMutations', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('pendingBlobs')) {
          const blobStore = db.createObjectStore('pendingBlobs', { keyPath: 'id' })
          blobStore.createIndex('mutationId', 'mutationId', { unique: false })
        }
        if (!db.objectStoreNames.contains('syncHistory')) {
          db.createObjectStore('syncHistory', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('photoCache')) {
          db.createObjectStore('photoCache', { keyPath: 'id' })
        }
      }

      request.onsuccess = () => {
        clearTimeout(timeout)
        this.db = request.result
        this.db.onclose = () => {
          this.db = null
        }
        this.db.onversionchange = () => {
          if (this.db) {
            this.db.close()
            this.db = null
          }
        }
        resolve(request.result)
      }

      request.onerror = () => {
        clearTimeout(timeout)
        reject(request.error)
      }

      request.onblocked = () => {
        clearTimeout(timeout)
        reject(new Error('IndexedDB upgrade blocked by another tab'))
      }
    })
  }

  async putMany(storeName: string, items: { id: string }[]): Promise<void> {
    if (typeof indexedDB === 'undefined') return
    const db = await this.getDB()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      const store = tx.objectStore(storeName)
      for (const item of items) {
        if (item?.id) store.put(item)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async putOne(storeName: string, item: { id: string }): Promise<void> {
    if (!item?.id) return
    await this.putMany(storeName, [item])
  }

  async getAll<T = unknown>(storeName: string): Promise<T[]> {
    if (typeof indexedDB === 'undefined') return []
    try {
      const db = await this.getDB()
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly')
        const store = tx.objectStore(storeName)
        const request = store.getAll()
        request.onsuccess = () => resolve((request.result || []) as T[])
        request.onerror = () => reject(request.error)
      })
    } catch {
      return []
    }
  }

  async getOne<T = unknown>(storeName: string, id: string): Promise<T | undefined> {
    if (typeof indexedDB === 'undefined') return undefined
    try {
      const db = await this.getDB()
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly')
        const store = tx.objectStore(storeName)
        const request = store.get(id)
        request.onsuccess = () => resolve(request.result as T | undefined)
        request.onerror = () => reject(request.error)
      })
    } catch {
      return undefined
    }
  }

  async deleteOne(storeName: string, id: string): Promise<void> {
    if (typeof indexedDB === 'undefined') return
    const db = await this.getDB()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      const store = tx.objectStore(storeName)
      store.delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async getBlobsByMutationId(mutationId: string): Promise<unknown[]> {
    if (typeof indexedDB === 'undefined') return []
    try {
      const db = await this.getDB()
      return new Promise((resolve, reject) => {
        const tx = db.transaction('pendingBlobs', 'readonly')
        const store = tx.objectStore('pendingBlobs')
        const index = store.index('mutationId')
        const request = index.getAll(mutationId)
        request.onsuccess = () => resolve(request.result || [])
        request.onerror = () => reject(request.error)
      })
    } catch {
      return []
    }
  }

  async deleteBlobsByMutationId(mutationId: string): Promise<void> {
    const blobs = (await this.getBlobsByMutationId(mutationId)) as { id: string }[]
    for (const b of blobs) {
      if (b?.id) await this.deleteOne('pendingBlobs', b.id)
    }
  }
}

export const offlineDB = new OfflineDB()
