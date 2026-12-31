'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/hooks/use-toast'
import {
  countPendingMutations,
  countPendingPhotoBlobs,
  groupPendingMutations,
  listPendingMutations,
  listSyncHistory,
} from '@/lib/sync/offline-outbox'
import { drainSyncQueue } from '@/lib/sync/sync-engine'
import {
  runFullSyncAndPush,
  runInitialSync,
  runChunkedSyncDown,
  type SyncProgress,
} from '@/lib/sync/sync-coordinator'
import {
  isBootstrapComplete,
  isCacheStale,
  isRouteWarmComplete,
  getPersistedLastFullSyncAt,
  getOfflineBootstrap,
  getLocalRecordCounts,
  formatLastSyncAgo,
} from '@/lib/sync/cache-gate'
import {
  warmOfflineRoutes,
  type WarmRoutesProgress,
} from '@/lib/sync/warm-offline-routes'
import { waitForSessionReady } from '@/lib/supabase/auth'
import { notifySyncComplete } from '@/lib/notifications/sync-notifications'
import {
  SYNC_EVENT,
  UPLOAD_PROGRESS_EVENT,
  type GroupedPendingMutations,
  type PendingMutation,
  type SyncHistoryEntry,
  type UploadProgressDetail,
} from '@/lib/sync/types'

const idleProgress: SyncProgress = {
  phase: 'idle',
  done: 0,
  total: 0,
  percent: 0,
  label: '',
}

type OfflineSyncContextValue = {
  pendingCount: number
  failedCount: number
  pending: PendingMutation[]
  grouped: GroupedPendingMutations
  history: SyncHistoryEntry[]
  syncing: boolean
  initialSyncRequired: boolean
  initialSyncComplete: boolean
  downloadProgress: SyncProgress
  uploadPhotoDone: number
  uploadPhotoTotal: number
  backgroundUpdating: boolean
  networkOnline: boolean
  localSurveyCount: number
  localInstallationCount: number
  bootstrapSurveyCount: number
  bootstrapInstallationCount: number
  lastSyncLabel: string
  routeWarming: boolean
  routeWarmDone: number
  routeWarmTotal: number
  routeWarmLabel: string
  routeWarmComplete: boolean
  refresh: () => Promise<void>
  syncNow: () => Promise<void>
  retryInitialSync: () => Promise<void>
  forceInitialSync: () => Promise<void>
  forceRouteWarm: () => Promise<void>
}

const OfflineSyncContext = createContext<OfflineSyncContextValue | null>(null)

const emptyGrouped: GroupedPendingMutations = { failed: [], waiting: [], uploading: [] }

export function OfflineSyncProvider({ children }: { children: React.ReactNode }) {
  const [pendingCount, setPendingCount] = useState(0)
  const [failedCount, setFailedCount] = useState(0)
  const [pending, setPending] = useState<PendingMutation[]>([])
  const [grouped, setGrouped] = useState<GroupedPendingMutations>(emptyGrouped)
  const [history, setHistory] = useState<SyncHistoryEntry[]>([])
  const [syncing, setSyncing] = useState(false)
  const [initialSyncRequired, setInitialSyncRequired] = useState(false)
  const [initialSyncComplete, setInitialSyncComplete] = useState(false)
  const [downloadProgress, setDownloadProgress] = useState<SyncProgress>(idleProgress)
  const [uploadPhotoDone, setUploadPhotoDone] = useState(0)
  const [uploadPhotoTotal, setUploadPhotoTotal] = useState(0)
  const [backgroundUpdating, setBackgroundUpdating] = useState(false)
  const [networkOnline, setNetworkOnline] = useState(true)
  const [localSurveyCount, setLocalSurveyCount] = useState(0)
  const [localInstallationCount, setLocalInstallationCount] = useState(0)
  const [bootstrapSurveyCount, setBootstrapSurveyCount] = useState(0)
  const [bootstrapInstallationCount, setBootstrapInstallationCount] = useState(0)
  const [lastSyncLabel, setLastSyncLabel] = useState('Never')
  const [routeWarming, setRouteWarming] = useState(false)
  const [routeWarmDone, setRouteWarmDone] = useState(0)
  const [routeWarmTotal, setRouteWarmTotal] = useState(0)
  const [routeWarmLabel, setRouteWarmLabel] = useState('')
  const gateChecked = useRef(false)
  const routeWarmRunning = useRef(false)
  const lastBackgroundSyncAt = useRef(0)
  const BACKGROUND_SYNC_DEBOUNCE_MS = 15 * 60 * 1000

  const refreshCounts = useCallback(async () => {
    const local = await getLocalRecordCounts()
    setLocalSurveyCount(local.surveys)
    setLocalInstallationCount(local.installations)
    const bootstrap = getOfflineBootstrap()
    setBootstrapSurveyCount(bootstrap?.surveyCount ?? 0)
    setBootstrapInstallationCount(bootstrap?.installationCount ?? 0)
    setLastSyncLabel(formatLastSyncAgo(getPersistedLastFullSyncAt()))
  }, [])

  const refresh = useCallback(async () => {
    const list = await listPendingMutations()
    const g = groupPendingMutations(list)
    setPending(list)
    setPendingCount(list.length)
    setFailedCount(g.failed.length)
    setGrouped(g)
    setHistory(await listSyncHistory())
    const photos = await countPendingPhotoBlobs()
    setUploadPhotoDone(photos.uploaded)
    setUploadPhotoTotal(photos.total)
    await refreshCounts()
  }, [refreshCounts])

  const runRouteWarm = useCallback(
    async (options?: { incremental?: boolean; backgroundToast?: boolean }) => {
      if (typeof window === 'undefined' || !navigator.onLine || routeWarmRunning.current) {
        return { warmed: 0, total: 0, failed: [] as string[] }
      }
      routeWarmRunning.current = true
      setRouteWarming(true)
      setRouteWarmDone(0)
      setRouteWarmTotal(0)
      setRouteWarmLabel('Caching offline pages…')
      try {
        const onProgress = (p: WarmRoutesProgress) => {
          setRouteWarmDone(p.done)
          setRouteWarmTotal(p.total)
          setRouteWarmLabel(p.label)
        }
        const result = await warmOfflineRoutes(onProgress, {
          incremental: options?.incremental ?? false,
        })
        setRouteWarmDone(result.warmed)
        setRouteWarmTotal(result.total)
        if (options?.backgroundToast && result.total > 0) {
          toast({
            title: 'Caching offline pages',
            description: `${result.warmed}/${result.total} pages cached in background.`,
          })
        }
        return result
      } catch {
        return { warmed: 0, total: 0, failed: [] as string[] }
      } finally {
        setRouteWarming(false)
        routeWarmRunning.current = false
      }
    },
    [],
  )

  const runBackgroundRefresh = useCallback(async () => {
    if (typeof window === 'undefined' || !navigator.onLine) return
    const now = Date.now()
    if (now - lastBackgroundSyncAt.current < BACKGROUND_SYNC_DEBOUNCE_MS) return
    const pending = await countPendingMutations()
    if (pending > 0) return
    lastBackgroundSyncAt.current = now
    setBackgroundUpdating(true)
    try {
      await runChunkedSyncDown({
        dedupe: true,
        onProgress: (p) => {
          if (p.phase !== 'idle') setDownloadProgress(p)
        },
      })
      await refreshCounts()
      void runRouteWarm({ incremental: true })
    } catch {
      // silent background refresh
    } finally {
      setBackgroundUpdating(false)
      setDownloadProgress(idleProgress)
    }
  }, [refreshCounts, runRouteWarm])

  const startInitialSync = useCallback(async () => {
    setInitialSyncRequired(true)
    setInitialSyncComplete(false)
    setDownloadProgress({ phase: 'counting', done: 0, total: 0, percent: 0, label: 'Starting…' })

    await waitForSessionReady(8_000)

    if (!navigator.onLine) {
      setDownloadProgress({
        phase: 'error',
        done: 0,
        total: 0,
        percent: 0,
        label: 'Connect to the internet once to download offline data.',
      })
      return
    }

    try {
      await runInitialSync((p) => setDownloadProgress(p))
      setInitialSyncComplete(true)
      setInitialSyncRequired(false)
      await refreshCounts()
      toast({
        title: 'Offline data ready',
        description: 'Surveys and installations are on this device. Caching pages in background.',
      })
      void runRouteWarm({ backgroundToast: true })
    } catch {
      setDownloadProgress((p) => ({
        ...p,
        phase: 'error',
        label: p.label || 'Could not download offline data',
      }))
    }
  }, [refreshCounts, runRouteWarm])

  const retryInitialSync = useCallback(async () => {
    await startInitialSync()
  }, [startInitialSync])

  const forceInitialSync = useCallback(async () => {
    if (syncing || backgroundUpdating) return
    if (downloadProgress.phase === 'counting' || downloadProgress.phase === 'surveys' || downloadProgress.phase === 'installations') {
      return
    }
    await startInitialSync()
  }, [syncing, backgroundUpdating, downloadProgress.phase, startInitialSync])

  const syncNow = useCallback(async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const { synced, failed } = await drainSyncQueue({ includeFailed: true })
      await refresh()
      if (synced > 0) {
        toast({
          title: 'Synced to server',
          description: `${synced} saved item${synced === 1 ? '' : 's'} uploaded.`,
        })
      }
      if (failed > 0) {
        toast({
          title: 'Some items need attention',
          description: 'Open sync status to retry failed uploads.',
          variant: 'destructive',
        })
      }
      void notifySyncComplete({ synced, failed })
    } finally {
      setSyncing(false)
    }
  }, [syncing, refresh])

  /** Automatic background drain: only retries `pending` items so permanently failed ones don't spam toasts every minute. */
  const autoRetryPending = useCallback(async () => {
    if (syncing || !navigator.onLine) return
    const items = await listPendingMutations()
    if (!items.some((m) => m.status === 'pending')) return
    setSyncing(true)
    try {
      const { synced, failed } = await drainSyncQueue({ includeFailed: false })
      await refresh()
      if (synced > 0) {
        toast({
          title: 'Synced to server',
          description: `${synced} saved item${synced === 1 ? '' : 's'} uploaded.`,
        })
      }
      if (failed > 0) {
        toast({
          title: 'Some items need attention',
          description: 'Open sync status to retry failed uploads.',
          variant: 'destructive',
        })
      }
      void notifySyncComplete({ synced, failed })
    } finally {
      setSyncing(false)
    }
  }, [syncing, refresh])

  useEffect(() => {
    const updateOnline = () => setNetworkOnline(typeof navigator !== 'undefined' && navigator.onLine)
    updateOnline()
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const onChange = () => void refresh()
    window.addEventListener(SYNC_EVENT, onChange)
    window.addEventListener('online', onChange)
    return () => {
      window.removeEventListener(SYNC_EVENT, onChange)
      window.removeEventListener('online', onChange)
    }
  }, [refresh])

  useEffect(() => {
    const onUploadProgress = (e: Event) => {
      const detail = (e as CustomEvent<UploadProgressDetail>).detail
      if (detail) {
        setUploadPhotoDone(detail.done)
        setUploadPhotoTotal(detail.total)
      }
    }
    window.addEventListener(UPLOAD_PROGRESS_EVENT, onUploadProgress)
    return () => window.removeEventListener(UPLOAD_PROGRESS_EVENT, onUploadProgress)
  }, [])

  useEffect(() => {
    if (gateChecked.current || typeof window === 'undefined') return
    gateChecked.current = true

    void (async () => {
      const bootstrapDone = await isBootstrapComplete()
      if (bootstrapDone) {
        setInitialSyncComplete(true)
        setInitialSyncRequired(false)
        await refreshCounts()
        if (navigator.onLine) {
          if (!isRouteWarmComplete()) {
            void runRouteWarm({ incremental: true })
          }
          if (isCacheStale(getPersistedLastFullSyncAt())) {
            void runBackgroundRefresh()
          }
        }
        return
      }

      if (!navigator.onLine) {
        setInitialSyncRequired(true)
        setInitialSyncComplete(false)
        await refreshCounts()
        setDownloadProgress({
          phase: 'error',
          done: 0,
          total: 0,
          percent: 0,
          label: 'Connect to the internet once to download offline data.',
        })
        return
      }

      await startInitialSync()
    })()
  }, [runBackgroundRefresh, runRouteWarm, startInitialSync, refreshCounts])

  useEffect(() => {
    const run = () => {
      if (!navigator.onLine) return
      void (async () => {
        setSyncing(true)
        try {
          const { synced, failed } = await runFullSyncAndPush()
          await refresh()
          if (synced > 0) {
            toast({
              title: 'Synced to server',
              description: `${synced} saved item${synced === 1 ? '' : 's'} uploaded.`,
            })
          }
          if (failed > 0) {
            toast({
              title: 'Some items need attention',
              description: 'Open sync status to retry failed uploads.',
              variant: 'destructive',
            })
          }
          void notifySyncComplete({ synced, failed })
        } finally {
          setSyncing(false)
        }
      })()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      void (async () => {
        const items = await listPendingMutations()
        if (items.some((m) => m.status === 'pending')) {
          void autoRetryPending()
          return
        }
        if (!(await isBootstrapComplete())) {
          void startInitialSync()
          return
        }
        if (isCacheStale(getPersistedLastFullSyncAt())) {
          void runBackgroundRefresh()
        }
        if (!isRouteWarmComplete()) {
          void runRouteWarm()
        }
      })()
    }
    window.addEventListener('online', run)
    document.addEventListener('visibilitychange', onVisibilityChange)
    const interval = window.setInterval(() => {
      if (navigator.onLine && pendingCount > failedCount) void autoRetryPending()
    }, 60_000)
    return () => {
      window.removeEventListener('online', run)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.clearInterval(interval)
    }
  }, [autoRetryPending, pendingCount, failedCount, refresh, runBackgroundRefresh, runRouteWarm, startInitialSync])

  const routeWarmComplete = isRouteWarmComplete({
    warmed: routeWarmDone,
    total: routeWarmTotal,
    warming: routeWarming,
  })

  const value = useMemo(
    () => ({
      pendingCount,
      failedCount,
      pending,
      grouped,
      history,
      syncing,
      initialSyncRequired,
      initialSyncComplete,
      downloadProgress,
      uploadPhotoDone,
      uploadPhotoTotal,
      backgroundUpdating,
      networkOnline,
      localSurveyCount,
      localInstallationCount,
      bootstrapSurveyCount,
      bootstrapInstallationCount,
      lastSyncLabel,
      routeWarming,
      routeWarmDone,
      routeWarmTotal,
      routeWarmLabel,
      routeWarmComplete,
      refresh,
      syncNow,
      retryInitialSync,
      forceInitialSync,
      forceRouteWarm: async () => {
        await runRouteWarm({ incremental: false })
      },
    }),
    [
      pendingCount,
      failedCount,
      pending,
      grouped,
      history,
      syncing,
      initialSyncRequired,
      initialSyncComplete,
      downloadProgress,
      uploadPhotoDone,
      uploadPhotoTotal,
      backgroundUpdating,
      networkOnline,
      localSurveyCount,
      localInstallationCount,
      bootstrapSurveyCount,
      bootstrapInstallationCount,
      lastSyncLabel,
      routeWarming,
      routeWarmDone,
      routeWarmTotal,
      routeWarmLabel,
      routeWarmComplete,
      refresh,
      syncNow,
      retryInitialSync,
      forceInitialSync,
      runRouteWarm,
    ],
  )

  return <OfflineSyncContext.Provider value={value}>{children}</OfflineSyncContext.Provider>
}

export function useOfflineSync(): OfflineSyncContextValue {
  const ctx = useContext(OfflineSyncContext)
  if (!ctx) {
    return {
      pendingCount: 0,
      failedCount: 0,
      pending: [],
      grouped: emptyGrouped,
      history: [],
      syncing: false,
      initialSyncRequired: false,
      initialSyncComplete: true,
      downloadProgress: idleProgress,
      uploadPhotoDone: 0,
      uploadPhotoTotal: 0,
      backgroundUpdating: false,
      networkOnline: true,
      localSurveyCount: 0,
      localInstallationCount: 0,
      bootstrapSurveyCount: 0,
      bootstrapInstallationCount: 0,
      lastSyncLabel: 'Never',
      routeWarming: false,
      routeWarmDone: 0,
      routeWarmTotal: 0,
      routeWarmLabel: '',
      routeWarmComplete: true,
      refresh: async () => {},
      syncNow: async () => {},
      retryInitialSync: async () => {},
      forceInitialSync: async () => {},
      forceRouteWarm: async () => {},
    }
  }
  return ctx
}
