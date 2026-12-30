'use client'

import { offlineDB } from '@/lib/data/offline-db'
import { persistOfflineRouteWarm } from '@/lib/sync/cache-gate'
import type { Installation } from '@/lib/store/installations'

export type WarmRoutesProgress = {
  done: number
  total: number
  label: string
}

export type WarmRoutesCallback = (progress: WarmRoutesProgress) => void

export type WarmRoutesResult = {
  warmed: number
  total: number
  failed: string[]
}

export type WarmOfflineRoutesOptions = {
  /** When true, only warm paths not recorded in solarepc.offlineWarmedPaths. */
  incremental?: boolean
  concurrency?: number
}

export const OFFLINE_INTENT_KEY = 'solarepc.offlineIntentPath'
export const OFFLINE_FAILED_PATH_KEY = 'solarepc.offlineFailedPath'
export const OFFLINE_WARMED_PATHS_KEY = 'solarepc.offlineWarmedPaths'

/** Must match Workbox cacheName in next.config.mjs */
export const INSTALLATIONS_PAGES_CACHE = 'installations-pages'
export const SURVEYS_PAGES_CACHE = 'surveys-pages'

/** Request header so Workbox can cache warm fetches (not mode navigate). */
export const OFFLINE_WARM_HEADER = 'X-SolarEPC-Offline-Warm'

const BASE_PATHS = ['/installations', '/installations/new', '/surveys', '/surveys/new'] as const
/** Recent installations: cache both detail + edit shells (×2 paths each). */
const RECENT_INSTALLATION_SHELL_LIMIT = 150
const DEFAULT_CONCURRENCY = 6

function installationSortKey(inst: Installation): number {
  for (const raw of [inst.completedAt, inst.startedAt, inst.submittedAt, inst.createdAt]) {
    if (!raw) continue
    const t = Date.parse(raw)
    if (Number.isFinite(t)) return t
  }
  return 0
}

function readWarmedPathsSet(): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = localStorage.getItem(OFFLINE_WARMED_PATHS_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as string[]
    return new Set(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Set()
  }
}

function persistWarmedPathsSet(paths: Set<string>): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(OFFLINE_WARMED_PATHS_KEY, JSON.stringify([...paths]))
  } catch {
    // ignore quota
  }
}

function markPathWarmed(path: string, warmed: Set<string>): void {
  warmed.add(path)
  persistWarmedPathsSet(warmed)
}

function cacheNameForPath(path: string): string | null {
  if (path.startsWith('/installations')) return INSTALLATIONS_PAGES_CACHE
  if (path.startsWith('/surveys')) return SURVEYS_PAGES_CACHE
  return null
}

function resolveWarmUrl(path: string): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return new URL(path, window.location.origin).href
  }
  return path
}

function buildWarmRequest(path: string): Request {
  return new Request(resolveWarmUrl(path), {
    credentials: 'include',
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      [OFFLINE_WARM_HEADER]: '1',
    },
  })
}

/** Match Workbox navigate requests so warmed shells are found offline. */
function buildNavigateRequest(path: string): Request {
  const url = resolveWarmUrl(path)
  const init = {
    credentials: 'include' as RequestCredentials,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
  }
  try {
    return new Request(url, { ...init, mode: 'navigate' })
  } catch {
    // Node/Vitest reject mode: 'navigate'; browser navigate cache keys still use the try branch.
    return new Request(url, init)
  }
}

/** Priority paths: list pages + recent installation edit/detail shells (bounded for speed). */
export async function buildPriorityOfflineRoutePaths(): Promise<string[]> {
  if (typeof window === 'undefined') return [...BASE_PATHS]

  const installations = await offlineDB.getAll<Installation>('installations')
  const sorted = [...installations].sort((a, b) => installationSortKey(b) - installationSortKey(a))

  const ordered: string[] = [...BASE_PATHS]
  const seen = new Set(ordered)

  for (const inst of sorted.slice(0, RECENT_INSTALLATION_SHELL_LIMIT)) {
    if (!inst?.id) continue
    for (const suffix of ['', '/edit'] as const) {
      const path = `/installations/${inst.id}${suffix}`
      if (!seen.has(path)) {
        seen.add(path)
        ordered.push(path)
      }
    }
  }

  return ordered
}

/** @deprecated Use buildPriorityOfflineRoutePaths — kept for tests and callers. */
export async function buildOfflineRoutePaths(): Promise<string[]> {
  return buildPriorityOfflineRoutePaths()
}

async function pathsToWarm(incremental: boolean): Promise<string[]> {
  const priority = await buildPriorityOfflineRoutePaths()
  if (!incremental) return priority

  const warmed = readWarmedPathsSet()
  return priority.filter((p) => !warmed.has(p))
}

async function warmOnePath(path: string): Promise<boolean> {
  const cacheName = cacheNameForPath(path)
  const cacheStorage = typeof globalThis !== 'undefined' ? globalThis.caches : undefined
  if (!cacheName || !cacheStorage) return false

  const warmRequest = buildWarmRequest(path)
  const navigateRequest = buildNavigateRequest(path)
  const response = await fetch(warmRequest)
  if (!response.ok) return false

  const cache = await cacheStorage.open(cacheName)
  await cache.put(warmRequest, response.clone())
  await cache.put(navigateRequest, response.clone())
  return true
}

/** Warm a single path (e.g. when user taps Edit while online). */
export async function warmSingleOfflinePath(path: string): Promise<boolean> {
  if (typeof window === 'undefined' || !navigator.onLine) return false
  if (process.env.NODE_ENV === 'development') return false
  try {
    const ok = await warmOnePath(path)
    if (ok) {
      const warmed = readWarmedPathsSet()
      markPathWarmed(path, warmed)
    }
    return ok
  } catch {
    return false
  }
}

/** Check if a path exists in Workbox runtime caches. */
export async function isOfflinePathCached(path: string): Promise<boolean> {
  const cacheName = cacheNameForPath(path)
  const cacheStorage = typeof globalThis !== 'undefined' ? globalThis.caches : undefined
  if (!cacheName || !cacheStorage) return false
  try {
    const cache = await cacheStorage.open(cacheName)
    const navigateRequest = buildNavigateRequest(path)
    const warmRequest = buildWarmRequest(path)
    const navigateHit = await cache.match(navigateRequest)
    if (navigateHit) return true
    const warmHit = await cache.match(warmRequest)
    return !!warmHit
  } catch {
    return false
  }
}

async function warmPathsParallel(
  paths: string[],
  concurrency: number,
  onProgress?: WarmRoutesCallback,
  warmedSet?: Set<string>,
): Promise<{ warmed: number; failed: string[] }> {
  if (paths.length === 0) return { warmed: 0, failed: [] }

  let warmed = 0
  const failed: string[] = []
  let completed = 0
  const queue = [...paths]
  const workerCount = Math.min(Math.max(1, concurrency), queue.length)

  const worker = async () => {
    while (queue.length > 0) {
      const path = queue.shift()
      if (!path) break
      try {
        const ok = await warmOnePath(path)
        if (ok) {
          warmed += 1
          if (warmedSet) markPathWarmed(path, warmedSet)
        } else {
          failed.push(path)
        }
      } catch {
        failed.push(path)
      }
      completed += 1
      onProgress?.({
        done: completed,
        total: paths.length,
        label: `Caching offline pages… ${warmed}/${paths.length}`,
      })
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  return { warmed, failed }
}

/** Fetch pages while online and store in Workbox runtime caches for offline navigation. */
export async function warmOfflineRoutes(
  onProgress?: WarmRoutesCallback,
  options: WarmOfflineRoutesOptions = {},
): Promise<WarmRoutesResult> {
  if (typeof window === 'undefined' || !navigator.onLine) {
    return { warmed: 0, total: 0, failed: [] }
  }

  const incremental = options.incremental ?? false
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY
  const paths = await pathsToWarm(incremental)

  if (paths.length === 0) {
    const warmedSet = readWarmedPathsSet()
    const total = (await buildPriorityOfflineRoutePaths()).length
    persistOfflineRouteWarm({ warmed: warmedSet.size, total })
    return { warmed: 0, total: 0, failed: [] }
  }

  if (!incremental) {
    persistWarmedPathsSet(new Set())
  }
  const warmedSet = readWarmedPathsSet()

  onProgress?.({ done: 0, total: paths.length, label: `Caching offline pages… 0/${paths.length}` })

  const { warmed, failed } = await warmPathsParallel(paths, concurrency, onProgress, warmedSet)

  const priorityTotal = (await buildPriorityOfflineRoutePaths()).length
  persistOfflineRouteWarm({
    warmed: warmedSet.size,
    total: priorityTotal,
  })

  return { warmed, total: paths.length, failed }
}

/** Re-run page cache warm only (no full data sync). */
export async function forceRouteWarm(
  onProgress?: WarmRoutesCallback,
  options?: WarmOfflineRoutesOptions,
): Promise<WarmRoutesResult> {
  return warmOfflineRoutes(onProgress, options)
}

export function storeOfflineIntentPath(path: string): void {
  if (typeof window === 'undefined') return
  try {
    sessionStorage.setItem(OFFLINE_INTENT_KEY, path)
  } catch {
    // ignore private mode
  }
}

export function storeOfflineFailedPath(path: string): void {
  if (typeof window === 'undefined') return
  try {
    sessionStorage.setItem(OFFLINE_FAILED_PATH_KEY, path)
  } catch {
    // ignore
  }
}

export function peekOfflineFailedPath(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return sessionStorage.getItem(OFFLINE_FAILED_PATH_KEY)
  } catch {
    return null
  }
}

export function consumeOfflineIntentPath(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const path = sessionStorage.getItem(OFFLINE_INTENT_KEY)
    if (path) sessionStorage.removeItem(OFFLINE_INTENT_KEY)
    return path
  } catch {
    return null
  }
}

/** Prefetch detail + edit shells when user opens an installation (online only). */
export function prefetchInstallationPaths(installationId: string): void {
  if (!installationId || typeof window === 'undefined' || !navigator.onLine) return
  const detailPath = `/installations/${installationId}`
  const editPath = `/installations/${installationId}/edit`
  storeOfflineIntentPath(detailPath)
  void warmSingleOfflinePath(detailPath)
  void warmSingleOfflinePath(editPath)
}

/** Prefetch edit shell when user taps Edit (online only). */
export function prefetchInstallationEditPath(installationId: string): void {
  if (!installationId || typeof window === 'undefined' || !navigator.onLine) return
  const path = `/installations/${installationId}/edit`
  storeOfflineIntentPath(path)
  void warmSingleOfflinePath(path)
  void warmSingleOfflinePath(`/installations/${installationId}`)
}
