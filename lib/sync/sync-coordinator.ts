'use client'

import * as surveysSupabase from '@/lib/supabase/surveys'
import * as installationsSupabase from '@/lib/supabase/installations'
import { offlineDB } from '@/lib/data/offline-db'
import { dispatchSyncChange } from '@/lib/sync/types'
import { persistLastFullSyncAt, getPersistedLastFullSyncAt, persistOfflineBootstrap } from '@/lib/sync/cache-gate'
import { buildAuthHeaders } from '@/lib/data/auth-headers'
import { surveyFromApiRow } from '@/lib/supabase/surveys'
import { installationFromApiRow } from '@/lib/supabase/installations'

const CHUNK_SIZE = 250
const SYNC_JITTER_MS = 30_000

export type SyncPhase = 'idle' | 'counting' | 'surveys' | 'installations' | 'done' | 'error'

export type SyncProgress = {
  phase: SyncPhase
  done: number
  total: number
  percent: number
  label: string
}

export type SyncProgressCallback = (progress: SyncProgress) => void

let fullSyncInFlight: Promise<void> | null = null
let lastFullSyncAt: number | null = null

function emitProgress(onProgress: SyncProgressCallback | undefined, progress: SyncProgress): void {
  onProgress?.(progress)
}

function calcPercent(done: number, total: number): number {
  if (total <= 0) return done > 0 ? 100 : 0
  return Math.min(100, Math.round((done / total) * 100))
}

export function getLastFullSyncAt(): number | null {
  return lastFullSyncAt ?? getPersistedLastFullSyncAt()
}

/** Spread concurrent login sync spikes across clients (0–30s). */
export function syncDownJitterMs(): number {
  return Math.floor(Math.random() * SYNC_JITTER_MS)
}

export async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchSurveySyncChunkFromApi(
  offset: number,
  limit: number,
): Promise<{ items: ReturnType<typeof surveyFromApiRow>[]; total: number | null }> {
  const headers = await buildAuthHeaders(true)
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(limit),
  })
  const res = await fetch(`/api/surveys/sync-chunk?${params.toString()}`, { headers, cache: 'no-store' })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(typeof json?.error === 'string' ? json.error : 'Could not download survey chunk')
  }
  const rows = (json.items ?? []) as Record<string, unknown>[]
  return {
    items: rows.map((row) => surveyFromApiRow(row)),
    total: typeof json.total === 'number' ? json.total : null,
  }
}

async function syncSurveysChunked(
  estimatedTotal: number,
  onProgress: SyncProgressCallback | undefined,
  recordsDone: { value: number },
): Promise<number> {
  let offset = 0
  let surveyTotal = estimatedTotal

  while (true) {
    let items: ReturnType<typeof surveyFromApiRow>[]
    try {
      const chunk = await fetchSurveySyncChunkFromApi(offset, CHUNK_SIZE)
      items = chunk.items
      if (chunk.total != null && chunk.total > 0) surveyTotal = chunk.total
    } catch {
      const fallback = await surveysSupabase.listSurveysFromSupabasePaginated({
        limit: CHUNK_SIZE,
        offset,
        columnSet: 'sync',
      })
      items = fallback.items
      if (offset === 0 && fallback.total > 0) surveyTotal = fallback.total
    }

    if (items.length === 0) break
    await offlineDB.putMany('surveys', items)
    recordsDone.value += items.length
    emitProgress(onProgress, {
      phase: 'surveys',
      done: recordsDone.value,
      total: surveyTotal,
      percent: calcPercent(recordsDone.value, surveyTotal),
      label: `Downloading surveys… ${Math.min(recordsDone.value, surveyTotal).toLocaleString()} / ${surveyTotal.toLocaleString()}`,
    })
    offset += items.length
    if (items.length < CHUNK_SIZE) break
    if (surveyTotal > 0 && offset >= surveyTotal) break
  }

  return surveyTotal
}

async function fetchInstallationSyncChunkFromApi(
  offset: number,
  limit: number,
): Promise<{ items: ReturnType<typeof installationFromApiRow>[]; total: number | null }> {
  const headers = await buildAuthHeaders(true)
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(limit),
  })
  const res = await fetch(`/api/installations/sync-chunk?${params.toString()}`, { headers, cache: 'no-store' })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(typeof json?.error === 'string' ? json.error : 'Could not download installation chunk')
  }
  const rows = (json.items ?? []) as Record<string, unknown>[]
  return {
    items: rows.map((row) => installationFromApiRow(row)),
    total: typeof json.total === 'number' ? json.total : null,
  }
}

async function syncInstallationsChunked(
  surveyTotal: number,
  onProgress: SyncProgressCallback | undefined,
  recordsDone: { value: number },
): Promise<number> {
  let offset = 0
  let installationTotal = 0
  let grandTotal = surveyTotal

  while (true) {
    let items: ReturnType<typeof installationFromApiRow>[]
    try {
      const chunk = await fetchInstallationSyncChunkFromApi(offset, CHUNK_SIZE)
      items = chunk.items
      if (chunk.total != null && chunk.total > 0) {
        installationTotal = chunk.total
        grandTotal = surveyTotal + installationTotal
      }
    } catch {
      const fallback = await installationsSupabase.listInstallationsFromSupabaseSyncPaginated(
        offset,
        CHUNK_SIZE,
      )
      items = fallback.items
      if (offset === 0 && fallback.total > 0) {
        installationTotal = fallback.total
        grandTotal = surveyTotal + installationTotal
      }
    }

    if (items.length === 0) break
    await offlineDB.putMany('installations', items)
    recordsDone.value += items.length
    emitProgress(onProgress, {
      phase: 'installations',
      done: recordsDone.value,
      total: grandTotal,
      percent: calcPercent(recordsDone.value, grandTotal),
      label: `Downloading installations… ${Math.min(recordsDone.value - surveyTotal, installationTotal).toLocaleString()} / ${installationTotal.toLocaleString()}`,
    })
    offset += items.length
    if (items.length < CHUNK_SIZE) break
    if (installationTotal > 0 && offset >= installationTotal) break
  }

  return installationTotal
}

export type RunChunkedSyncOptions = {
  onProgress?: SyncProgressCallback
  /** When true, skip if another full sync is already running. */
  dedupe?: boolean
  /** When true, wait a random 0–30s before downloading (login herd protection). */
  jitter?: boolean
}

/** Paginated pull of all surveys + installations into IndexedDB with progress. */
export async function runChunkedSyncDown(options: RunChunkedSyncOptions = {}): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine) return

  const { onProgress, dedupe = true, jitter = true } = options

  if (dedupe && fullSyncInFlight) {
    await fullSyncInFlight
    return
  }

  const run = async () => {
    if (jitter) {
      await sleepMs(syncDownJitterMs())
    }

    emitProgress(onProgress, {
      phase: 'counting',
      done: 0,
      total: 0,
      percent: 0,
      label: 'Counting records…',
    })

    const recordsDone = { value: 0 }

    const surveyTotal = await syncSurveysChunked(0, onProgress, recordsDone)
    const installationTotal = await syncInstallationsChunked(surveyTotal, onProgress, recordsDone)
    const grandTotal = surveyTotal + installationTotal

    lastFullSyncAt = Date.now()
    persistLastFullSyncAt(lastFullSyncAt)
    persistOfflineBootstrap({ surveyCount: surveyTotal, installationCount: installationTotal })
    dispatchSyncChange()

    emitProgress(onProgress, {
      phase: 'done',
      done: grandTotal,
      total: grandTotal,
      percent: 100,
      label: 'Offline data ready',
    })
  }

  if (dedupe) {
    fullSyncInFlight = run().finally(() => {
      fullSyncInFlight = null
    })
    try {
      await fullSyncInFlight
    } catch (err) {
      emitProgress(onProgress, {
        phase: 'error',
        done: 0,
        total: 0,
        percent: 0,
        label: err instanceof Error ? err.message : 'Sync failed',
      })
      console.warn('[sync-coordinator] chunked sync down failed', err)
      throw err
    }
    return
  }

  try {
    await run()
  } catch (err) {
    emitProgress(onProgress, {
      phase: 'error',
      done: 0,
      total: 0,
      percent: 0,
      label: err instanceof Error ? err.message : 'Sync failed',
    })
    throw err
  }
}

/** Initial sync with progress — same as runChunkedSyncDown but always reports progress. */
export async function runInitialSync(onProgress?: SyncProgressCallback): Promise<void> {
  await runChunkedSyncDown({ onProgress, dedupe: true, jitter: true })
}

/** Pull all surveys + installations into IndexedDB (WhatsApp-style sync down). */
export async function runFullSyncDown(): Promise<void> {
  await runChunkedSyncDown({ dedupe: true, jitter: false })
}

/** Pull latest, push pending outbox, then one metadata refresh — run when back online. */
export async function runFullSyncAndPush(): Promise<{ synced: number; failed: number }> {
  if (typeof window === 'undefined' || !navigator.onLine) {
    return { synced: 0, failed: 0 }
  }

  const { drainSyncQueue } = await import('@/lib/sync/sync-engine')
  const result = await drainSyncQueue()

  // Refresh cache in background so pending photo uploads are not blocked on a full re-download.
  void runFullSyncDown().catch(() => {
    // Best-effort refresh after upload.
  })

  dispatchSyncChange()
  return result
}
