'use client'

import { offlineDB } from '@/lib/data/offline-db'

const MAX_CACHE_ENTRIES = 300

type PhotoCacheEntry = {
  id: string
  url: string
  blob: Blob
  cachedAt: string
}

function cacheKey(url: string): string {
  let h = 0
  for (let i = 0; i < url.length; i++) h = (Math.imul(31, h) + url.charCodeAt(i)) | 0
  return `photo_${Math.abs(h)}`
}

const objectUrlByRemote = new Map<string, string>()

/** Fetch and store image blobs for offline viewing (lazy, on detail open). */
export async function prefetchPhotoUrls(urls: string[]): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine) return
  const unique = [...new Set(urls.filter((u) => u && !u.startsWith('data:') && !u.startsWith('blob:')))]
  for (const url of unique) {
    try {
      const existing = await offlineDB.getOne<PhotoCacheEntry>('photoCache', cacheKey(url))
      if (existing?.blob) continue
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' })
      if (!res.ok) continue
      const blob = await res.blob()
      if (!blob.type.startsWith('image/')) continue
      await offlineDB.putOne('photoCache', {
        id: cacheKey(url),
        url,
        blob,
        cachedAt: new Date().toISOString(),
      })
      await trimPhotoCache()
    } catch {
      // Best-effort — signed URLs may expire; skip silently.
    }
  }
}

async function trimPhotoCache(): Promise<void> {
  const all = await offlineDB.getAll<PhotoCacheEntry>('photoCache')
  if (all.length <= MAX_CACHE_ENTRIES) return
  const sorted = all.sort((a, b) => a.cachedAt.localeCompare(b.cachedAt))
  for (const old of sorted.slice(0, all.length - MAX_CACHE_ENTRIES)) {
    await offlineDB.deleteOne('photoCache', old.id)
    const objUrl = objectUrlByRemote.get(old.url)
    if (objUrl) {
      URL.revokeObjectURL(objUrl)
      objectUrlByRemote.delete(old.url)
    }
  }
}

/** Resolve a remote URL to a local blob URL when offline or when cached. */
export async function resolvePhotoUrl(remoteUrl: string | undefined): Promise<string | undefined> {
  if (!remoteUrl) return undefined
  if (remoteUrl.startsWith('data:') || remoteUrl.startsWith('blob:')) return remoteUrl

  const cachedObj = objectUrlByRemote.get(remoteUrl)
  if (cachedObj) return cachedObj

  const entry = await offlineDB.getOne<PhotoCacheEntry>('photoCache', cacheKey(remoteUrl))
  if (entry?.blob) {
    const objUrl = URL.createObjectURL(entry.blob)
    objectUrlByRemote.set(remoteUrl, objUrl)
    return objUrl
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) return undefined
  return remoteUrl
}

/** Extract http(s) image URLs from survey upload meta map. */
export function extractSurveyPhotoUrls(
  uploads: Record<string, { url?: string }> | undefined,
): string[] {
  if (!uploads) return []
  return Object.values(uploads)
    .map((m) => m?.url)
    .filter((u): u is string => !!u && u.startsWith('http'))
}
