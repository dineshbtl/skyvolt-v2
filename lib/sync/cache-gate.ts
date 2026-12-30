'use client'

import { offlineDB } from '@/lib/data/offline-db'

const LAST_SYNC_KEY = 'solarepc.lastFullSyncAt'
const BOOTSTRAP_KEY = 'solarepc.offlineBootstrap'
const ROUTE_WARM_KEY = 'solarepc.offlineRouteWarm'
const STALE_MS = 24 * 60 * 60 * 1000

export type OfflineRouteWarm = {
  warmed: number
  total: number
  completedAt: number
}

export type OfflineBootstrap = {
  surveyCount: number
  installationCount: number
  completedAt: number
}

export type LocalRecordCounts = {
  surveys: number
  installations: number
}

function getStorage(): Storage | null {
  if (typeof globalThis === 'undefined') return null
  try {
    const g = globalThis as typeof globalThis & {
      localStorage?: Storage
      window?: { localStorage?: Storage }
    }
    return g.localStorage ?? g.window?.localStorage ?? null
  } catch {
    return null
  }
}

export function getPersistedLastFullSyncAt(): number | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(LAST_SYNC_KEY)
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

export function persistLastFullSyncAt(at: number): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(LAST_SYNC_KEY, String(at))
  } catch {
    // ignore quota errors
  }
}

export function getOfflineBootstrap(): OfflineBootstrap | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(BOOTSTRAP_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as OfflineBootstrap
    if (
      !parsed ||
      typeof parsed.surveyCount !== 'number' ||
      typeof parsed.installationCount !== 'number' ||
      typeof parsed.completedAt !== 'number'
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function persistOfflineBootstrap(counts: Omit<OfflineBootstrap, 'completedAt'>): void {
  const storage = getStorage()
  if (!storage) return
  try {
    const payload: OfflineBootstrap = {
      surveyCount: counts.surveyCount,
      installationCount: counts.installationCount,
      completedAt: Date.now(),
    }
    storage.setItem(BOOTSTRAP_KEY, JSON.stringify(payload))
  } catch {
    // ignore quota errors
  }
}

export function clearOfflineBootstrap(): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(BOOTSTRAP_KEY)
    storage.removeItem(LAST_SYNC_KEY)
    storage.removeItem(ROUTE_WARM_KEY)
  } catch {
    // ignore
  }
}

export function getOfflineRouteWarm(): OfflineRouteWarm | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(ROUTE_WARM_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as OfflineRouteWarm
    if (
      !parsed ||
      typeof parsed.warmed !== 'number' ||
      typeof parsed.total !== 'number' ||
      typeof parsed.completedAt !== 'number'
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function persistOfflineRouteWarm(counts: Omit<OfflineRouteWarm, 'completedAt'>): void {
  const storage = getStorage()
  if (!storage) return
  try {
    const payload: OfflineRouteWarm = {
      warmed: counts.warmed,
      total: counts.total,
      completedAt: Date.now(),
    }
    storage.setItem(ROUTE_WARM_KEY, JSON.stringify(payload))
  } catch {
    // ignore quota errors
  }
}

/** True when the last warm run cached every planned path (or there were none). */
export function isRouteWarmComplete(live?: { warmed: number; total: number; warming: boolean }): boolean {
  if (live?.warming) return false
  if (live && live.total > 0) {
    return live.warmed >= live.total
  }
  const persisted = getOfflineRouteWarm()
  if (!persisted || persisted.total <= 0) return false
  return persisted.warmed >= persisted.total
}

export function isCacheStale(lastSyncAt: number | null): boolean {
  if (!lastSyncAt) return true
  return Date.now() - lastSyncAt > STALE_MS
}

export async function getLocalRecordCounts(): Promise<LocalRecordCounts> {
  if (typeof window === 'undefined') return { surveys: 0, installations: 0 }
  try {
    const [surveys, installations] = await Promise.all([
      offlineDB.getAll('surveys'),
      offlineDB.getAll('installations'),
    ])
    return { surveys: surveys.length, installations: installations.length }
  } catch {
    return { surveys: 0, installations: 0 }
  }
}

/** True only when a full bootstrap completed and local counts meet stored expectations. */
export async function isBootstrapComplete(): Promise<boolean> {
  const bootstrap = getOfflineBootstrap()
  if (!bootstrap?.completedAt) return false
  const local = await getLocalRecordCounts()
  return local.surveys >= bootstrap.surveyCount && local.installations >= bootstrap.installationCount
}

/** @deprecated Use isBootstrapComplete — partial paginated cache must not skip full sync. */
export async function hasOfflineCacheReady(): Promise<boolean> {
  return isBootstrapComplete()
}

export function formatLastSyncAgo(lastSyncAt: number | null): string {
  if (!lastSyncAt) return 'Never'
  const diffMs = Date.now() - lastSyncAt
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}
