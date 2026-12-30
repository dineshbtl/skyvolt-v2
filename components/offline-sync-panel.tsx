'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  Download,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { useOfflineSync } from '@/contexts/offline-sync-context'
import { offlineDB } from '@/lib/data/offline-db'
import { getMutationBlobs, getMutationLabel, removeMutation, retryMutation } from '@/lib/sync/offline-outbox'
import type { PendingMutation } from '@/lib/sync/types'
import type { Installation } from '@/lib/store/installations'
import type { Survey } from '@/lib/store/surveys'
import { cn } from '@/lib/utils'

function formatType(type: string): string {
  return type.replace(/_/g, ' ')
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

function formatTarget(local: number, target: number): string {
  if (target > 0) return `${local.toLocaleString()} / ${target.toLocaleString()}`
  return local.toLocaleString()
}

function isLocalId(id: string | undefined): boolean {
  return Boolean(id?.startsWith('LOCAL-'))
}

function mutationDetailHref(mutation: PendingMutation): string | null {
  const surveyTypes = ['survey_create', 'survey_update'] as const
  const installTypes = ['installation_create', 'installation_update'] as const
  const entityId =
    mutation.entityId ??
    (mutation.type === 'survey_update'
      ? (mutation.payload as { surveyId?: string }).surveyId
      : mutation.type === 'installation_update'
        ? (mutation.payload as { installationId?: string }).installationId
        : undefined)

  if (surveyTypes.includes(mutation.type as (typeof surveyTypes)[number])) {
    if (isLocalId(entityId)) return '/surveys'
    return entityId ? `/surveys/${entityId}` : '/surveys'
  }
  if (installTypes.includes(mutation.type as (typeof installTypes)[number])) {
    if (isLocalId(entityId)) return '/installations'
    return entityId ? `/installations/${entityId}` : '/installations'
  }
  return null
}

function MutationRow({
  mutation,
  statusLabel,
  statusVariant,
  onRetry,
  onDelete,
}: {
  mutation: PendingMutation
  statusLabel: string
  statusVariant: 'destructive' | 'secondary' | 'outline' | 'default'
  onRetry: () => void
  onDelete: () => void
}) {
  const [photoCount, setPhotoCount] = useState(0)
  const [uploadedCount, setUploadedCount] = useState(0)
  const detailHref = mutationDetailHref(mutation)

  useEffect(() => {
    let cancelled = false
    void getMutationBlobs(mutation.id).then((blobs) => {
      if (cancelled) return
      setPhotoCount(blobs.length)
      setUploadedCount(blobs.filter((b) => b.uploadedUrl).length)
    })
    return () => {
      cancelled = true
    }
  }, [mutation.id, mutation.status, mutation.updatedAt])

  return (
    <li className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{getMutationLabel(mutation)}</div>
          <div className="text-muted-foreground mt-0.5 text-xs capitalize">{formatType(mutation.type)}</div>
        </div>
        <Badge variant={statusVariant} className="shrink-0 text-[10px]">
          {statusLabel}
        </Badge>
      </div>
      {photoCount > 0 && (
        <div className="text-muted-foreground mt-1 text-xs">
          Photos: {uploadedCount}/{photoCount} uploaded on device
        </div>
      )}
      {mutation.lastError && <p className="text-destructive mt-1 break-words text-xs">{mutation.lastError}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {detailHref && (
          <Button size="sm" variant="outline" asChild>
            <Link href={detailHref}>View record</Link>
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onRetry}>
          Retry
        </Button>
        <Button size="sm" variant="ghost" className="text-destructive" onClick={onDelete}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </li>
  )
}

function Section({
  title,
  icon,
  empty,
  children,
}: {
  title: string
  icon: React.ReactNode
  empty: string
  children: React.ReactNode
}) {
  const childArray = Array.isArray(children) ? children : [children]
  const hasItems = childArray.some((c) => c != null)
  return (
    <section className="mt-6">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {icon}
        {title}
      </h3>
      {!hasItems ? (
        <p className="text-muted-foreground mt-2 text-xs">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-2">{children}</ul>
      )}
    </section>
  )
}

type LocalDraft = { id: string; label: string; kind: 'survey' | 'installation' }

export function OfflineSyncPanel({ className }: { className?: string }) {
  const {
    pendingCount,
    failedCount,
    grouped,
    history,
    syncing,
    syncNow,
    refresh,
    networkOnline,
    downloadProgress,
    backgroundUpdating,
    initialSyncComplete,
    localSurveyCount,
    localInstallationCount,
    bootstrapSurveyCount,
    bootstrapInstallationCount,
    uploadPhotoDone,
    uploadPhotoTotal,
    lastSyncLabel,
    routeWarming,
    routeWarmDone,
    routeWarmTotal,
    routeWarmLabel,
    routeWarmComplete,
    forceInitialSync,
    forceRouteWarm,
    retryInitialSync,
  } = useOfflineSync()

  const [localDrafts, setLocalDrafts] = useState<LocalDraft[]>([])

  const loadLocalDrafts = useCallback(async () => {
    const [surveys, installations] = await Promise.all([
      offlineDB.getAll<Survey>('surveys'),
      offlineDB.getAll<Installation>('installations'),
    ])
    const drafts: LocalDraft[] = []
    for (const s of surveys) {
      if (!s.id.startsWith('LOCAL-')) continue
      drafts.push({
        id: s.id,
        kind: 'survey',
        label: s.beneficiaryName?.trim() || s.serviceNo?.trim() || s.id,
      })
    }
    for (const i of installations) {
      if (!i.id.startsWith('LOCAL-')) continue
      drafts.push({
        id: i.id,
        kind: 'installation',
        label: i.customerName?.trim() || i.id,
      })
    }
    setLocalDrafts(drafts)
  }, [])

  useEffect(() => {
    void loadLocalDrafts()
  }, [loadLocalDrafts, pendingCount, history.length])

  const handleRetry = useCallback(
    async (mutationId: string) => {
      await retryMutation(mutationId)
      await refresh()
      void syncNow()
      void loadLocalDrafts()
    },
    [refresh, syncNow, loadLocalDrafts],
  )

  const handleDelete = useCallback(
    async (mutationId: string) => {
      await removeMutation(mutationId)
      await refresh()
      void loadLocalDrafts()
    },
    [refresh, loadLocalDrafts],
  )

  const isDownloading =
    downloadProgress.phase === 'counting' ||
    downloadProgress.phase === 'surveys' ||
    downloadProgress.phase === 'installations' ||
    backgroundUpdating

  const hasError = downloadProgress.phase === 'error'
  const surveysCached =
    bootstrapSurveyCount > 0 && localSurveyCount >= bootstrapSurveyCount
  const installationsCached =
    bootstrapInstallationCount > 0 && localInstallationCount >= bootstrapInstallationCount
  const bootstrapReady = initialSyncComplete && surveysCached && installationsCached

  const notSyncedCount =
    grouped.failed.length + grouped.waiting.length + grouped.uploading.length + localDrafts.length

  return (
    <div className={cn(className)}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              {networkOnline ? (
                <Cloud className="h-4 w-4 text-green-600" />
              ) : (
                <CloudOff className="h-4 w-4 text-amber-600" />
              )}
              Connection
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p className="font-semibold">{networkOnline ? 'Online' : 'Offline'}</p>
            <p className="text-muted-foreground mt-1 text-xs">
              {networkOnline ? 'Uploads run when you tap Sync now.' : 'Changes save on this device until online.'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Surveys (cached)</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p className="font-semibold">{formatTarget(localSurveyCount, bootstrapSurveyCount)}</p>
            <Badge variant={surveysCached ? 'default' : 'secondary'} className="mt-2 text-[10px]">
              {surveysCached ? 'Synced for offline' : 'Still downloading'}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Installations (cached)</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p className="font-semibold">{formatTarget(localInstallationCount, bootstrapInstallationCount)}</p>
            <Badge variant={installationsCached ? 'default' : 'secondary'} className="mt-2 text-[10px]">
              {installationsCached ? 'Synced for offline' : 'Still downloading'}
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Pending uploads</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p className="font-semibold">
              {pendingCount} item{pendingCount === 1 ? '' : 's'}
              {uploadPhotoTotal > 0 ? ` · ${uploadPhotoDone}/${uploadPhotoTotal} photos` : ''}
            </p>
            <Badge variant={pendingCount > 0 ? 'outline' : 'default'} className="mt-2 text-[10px]">
              {pendingCount > 0 ? 'Not synced to server' : 'All uploads clear'}
            </Badge>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Offline data on this device</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground text-xs">Last full download: {lastSyncLabel}</p>
          {bootstrapReady && routeWarmComplete && !isDownloading && !routeWarming && (
            <p className="text-xs font-medium text-green-700 dark:text-green-400">Ready for offline use</p>
          )}
          {routeWarming && routeWarmTotal > 0 && (
            <div className="space-y-1.5">
              <Progress value={routeWarmTotal > 0 ? (routeWarmDone / routeWarmTotal) * 100 : 0} className="h-2" />
              <p className="text-muted-foreground text-xs">
                {routeWarmLabel || `Caching pages: ${routeWarmDone}/${routeWarmTotal}`}
              </p>
            </div>
          )}
          {isDownloading && (
            <div className="space-y-1.5">
              <Progress value={downloadProgress.percent} className="h-2" />
              <p className="text-muted-foreground text-xs">{downloadProgress.label || 'Updating offline data…'}</p>
            </div>
          )}
          {hasError && <p className="text-destructive text-xs">{downloadProgress.label}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void syncNow()} disabled={syncing || pendingCount === 0}>
              <RefreshCw className={cn('mr-1.5 h-4 w-4', syncing && 'animate-spin')} />
              Sync uploads now
            </Button>
            {(hasError || !bootstrapReady) && networkOnline && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void (hasError ? retryInitialSync() : forceInitialSync())}
                disabled={isDownloading}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Download offline data
              </Button>
            )}
            {bootstrapReady && !routeWarmComplete && networkOnline && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void forceRouteWarm()}
                disabled={routeWarming || isDownloading}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Cache offline pages
              </Button>
            )}
            <Button size="sm" variant="outline" asChild>
              <Link href="/surveys">Surveys</Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href="/installations">Installations</Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      <p className="text-muted-foreground mt-6 text-xs">
        {notSyncedCount === 0
          ? 'Everything on this device is synced with the server, or only cached read-only copies remain.'
          : `${notSyncedCount} item${notSyncedCount === 1 ? '' : 's'} still need to reach the server.`}
      </p>

      {localDrafts.length > 0 && (
        <Section
          title="Saved on device only (awaiting server ID)"
          icon={<Clock className="h-4 w-4 text-amber-600" />}
          empty=""
        >
          {localDrafts.map((d) => (
            <li key={d.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{d.label}</div>
                  <div className="text-muted-foreground mt-0.5 text-xs capitalize">{d.kind} · {d.id}</div>
                </div>
                <Badge variant="outline" className="text-[10px]">
                  Not on server
                </Badge>
              </div>
              <Button size="sm" variant="outline" className="mt-2" asChild>
                <Link href={d.kind === 'survey' ? '/surveys' : '/installations'}>
                  Open {d.kind === 'survey' ? 'surveys' : 'installations'}
                </Link>
              </Button>
            </li>
          ))}
        </Section>
      )}

      <Section
        title="Failed — not synced"
        icon={<AlertCircle className="h-4 w-4 text-destructive" />}
        empty="No failed uploads."
      >
        {grouped.failed.map((m) => (
          <MutationRow
            key={m.id}
            mutation={m}
            statusLabel="Failed"
            statusVariant="destructive"
            onRetry={() => void handleRetry(m.id)}
            onDelete={() => void handleDelete(m.id)}
          />
        ))}
      </Section>

      <Section
        title="Waiting for connection — not synced"
        icon={<Clock className="h-4 w-4 text-amber-600" />}
        empty="Nothing waiting."
      >
        {grouped.waiting.map((m) => (
          <MutationRow
            key={m.id}
            mutation={m}
            statusLabel="Waiting"
            statusVariant="secondary"
            onRetry={() => void handleRetry(m.id)}
            onDelete={() => void handleDelete(m.id)}
          />
        ))}
      </Section>

      <Section
        title="Uploading now — not synced yet"
        icon={<Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        empty="No active uploads."
      >
        {grouped.uploading.map((m) => (
          <MutationRow
            key={m.id}
            mutation={m}
            statusLabel="Uploading"
            statusVariant="outline"
            onRetry={() => void handleRetry(m.id)}
            onDelete={() => void handleDelete(m.id)}
          />
        ))}
      </Section>

      <Section
        title="Recently synced on this device"
        icon={<CheckCircle2 className="h-4 w-4 text-green-600" />}
        empty="No recent sync history on this device."
      >
        {history.map((h) => {
          const href = h.type.startsWith('survey')
            ? isLocalId(h.entityId)
              ? '/surveys'
              : `/surveys/${h.entityId}`
            : isLocalId(h.entityId)
              ? '/installations'
              : `/installations/${h.entityId}`
          return (
            <li key={h.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{h.label}</div>
                  <div className="text-muted-foreground mt-0.5 text-xs capitalize">
                    {formatType(h.type)} · {h.entityId}
                  </div>
                  <div className="text-muted-foreground mt-0.5 text-xs">{formatTime(h.syncedAt)}</div>
                </div>
                <Badge className="text-[10px]">Synced</Badge>
              </div>
              <Button size="sm" variant="outline" className="mt-2" asChild>
                <Link href={href}>View record</Link>
              </Button>
            </li>
          )
        })}
      </Section>

      {failedCount > 0 && (
        <p className="text-muted-foreground mt-4 text-xs">
          {failedCount} failed upload{failedCount === 1 ? '' : 's'}. Tap Retry or Sync uploads now when online.
        </p>
      )}
    </div>
  )
}
