'use client'

import Link from 'next/link'
import { Cloud, CloudOff, RefreshCw, Download, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { useOfflineSync } from '@/contexts/offline-sync-context'
import { cn } from '@/lib/utils'

function formatTarget(local: number, target: number): string {
  if (target > 0) return `${local.toLocaleString()} / ${target.toLocaleString()}`
  return local.toLocaleString()
}

export function SidebarOfflineStatus() {
  const {
    networkOnline,
    downloadProgress,
    backgroundUpdating,
    initialSyncComplete,
    localSurveyCount,
    localInstallationCount,
    bootstrapSurveyCount,
    bootstrapInstallationCount,
    pendingCount,
    uploadPhotoDone,
    uploadPhotoTotal,
    syncing,
    lastSyncLabel,
    routeWarming,
    routeWarmDone,
    routeWarmTotal,
    routeWarmLabel,
    routeWarmComplete,
    syncNow,
    forceInitialSync,
    forceRouteWarm,
    retryInitialSync,
  } = useOfflineSync()

  const isDownloading =
    downloadProgress.phase === 'counting' ||
    downloadProgress.phase === 'surveys' ||
    downloadProgress.phase === 'installations' ||
    backgroundUpdating

  const hasError = downloadProgress.phase === 'error'
  const bootstrapReady =
    initialSyncComplete &&
    bootstrapSurveyCount > 0 &&
    localSurveyCount >= bootstrapSurveyCount &&
    localInstallationCount >= bootstrapInstallationCount

  return (
    <div className="mx-1 mb-4 rounded-xl border border-border bg-muted/30 p-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-foreground">
        {networkOnline ? (
          <Cloud className="h-3.5 w-3.5 text-green-600" aria-hidden />
        ) : (
          <CloudOff className="h-3.5 w-3.5 text-amber-600" aria-hidden />
        )}
        <span>{networkOnline ? 'Online' : 'Offline'}</span>
        {bootstrapReady && routeWarmComplete && !isDownloading && !routeWarming && (
          <span className="ml-auto rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-medium text-green-800">
            Ready
          </span>
        )}
      </div>

      {routeWarming && routeWarmTotal > 0 && (
        <div className="mt-2 space-y-1.5">
          <Progress value={routeWarmTotal > 0 ? (routeWarmDone / routeWarmTotal) * 100 : 0} className="h-1.5" />
          <p className="text-[10px] text-muted-foreground">
            {routeWarmLabel || `Offline pages: ${routeWarmDone}/${routeWarmTotal} cached`}
          </p>
        </div>
      )}

      {isDownloading && (
        <div className="mt-2 space-y-1.5">
          <Progress value={downloadProgress.percent} className="h-1.5" />
          <p className="text-[10px] text-muted-foreground">{downloadProgress.label || 'Updating offline data…'}</p>
        </div>
      )}

      <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
        <p>
          Surveys:{' '}
          <span className="font-medium text-foreground">
            {formatTarget(localSurveyCount, bootstrapSurveyCount)}
          </span>{' '}
          cached
        </p>
        <p>
          Installations:{' '}
          <span className="font-medium text-foreground">
            {formatTarget(localInstallationCount, bootstrapInstallationCount)}
          </span>{' '}
          cached
        </p>
        <p>Last full sync: {lastSyncLabel}</p>
        {bootstrapReady && !routeWarming && routeWarmTotal > 0 && routeWarmDone >= routeWarmTotal && (
          <p>
            Offline pages:{' '}
            <span className="font-medium text-foreground">
              {routeWarmDone}/{routeWarmTotal}
            </span>{' '}
            cached
          </p>
        )}
        {pendingCount > 0 && (
          <p className="text-amber-800 dark:text-amber-400">
            Pending uploads: {pendingCount} item{pendingCount === 1 ? '' : 's'}
            {uploadPhotoTotal > 0 ? ` · ${uploadPhotoDone}/${uploadPhotoTotal} photos` : ''}
          </p>
        )}
      </div>

      {hasError && <p className="mt-2 text-[11px] text-destructive">{downloadProgress.label}</p>}

      <div className="mt-3 flex flex-col gap-1.5">
        {(hasError || !bootstrapReady) && networkOnline && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 w-full text-xs"
            onClick={() => void (hasError ? retryInitialSync() : forceInitialSync())}
            disabled={isDownloading}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Download offline data
          </Button>
        )}
        {pendingCount > 0 && networkOnline && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 w-full text-xs"
            onClick={() => void syncNow()}
            disabled={syncing || isDownloading}
          >
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', syncing && 'animate-spin')} />
            Sync uploads now
          </Button>
        )}
        {bootstrapReady && !routeWarmComplete && networkOnline && (
          <Button
            size="sm"
            variant="outline"
            className="h-8 w-full text-xs"
            onClick={() => void forceRouteWarm()}
            disabled={routeWarming || isDownloading}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Cache offline pages
          </Button>
        )}
        <Button size="sm" variant="ghost" className="h-8 w-full justify-between text-xs font-medium" asChild>
          <Link href="/sync">
            View sync details
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
      </div>
    </div>
  )
}
