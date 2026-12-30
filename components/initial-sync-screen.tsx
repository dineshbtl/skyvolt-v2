'use client'

import { useEffect, useState } from 'react'
import { CloudDownload, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { useOfflineSync } from '@/contexts/offline-sync-context'

export function InitialSyncScreen() {
  const { initialSyncRequired, initialSyncComplete, downloadProgress, retryInitialSync } = useOfflineSync()
  const [mounted, setMounted] = useState(false)

  useEffect(() => setMounted(true), [])

  if (!mounted || !initialSyncRequired || initialSyncComplete) return null

  const isError = downloadProgress.phase === 'error'

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="initial-sync-title"
    >
      <div className="mx-4 w-full max-w-md rounded-2xl border bg-card p-8 shadow-lg">
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
            {isError ? (
              <RefreshCw className="h-7 w-7 text-destructive" />
            ) : (
              <CloudDownload className="h-7 w-7 text-primary" />
            )}
          </div>
          <h2 id="initial-sync-title" className="text-lg font-semibold text-foreground">
            {isError ? 'Download interrupted' : 'Preparing offline data'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {isError
              ? downloadProgress.label
              : 'Downloading surveys and installations so you can work without internet.'}
          </p>
          {!isError && (
            <>
              <div className="mt-6 w-full space-y-2">
                <Progress value={downloadProgress.percent} className="h-2" />
                <p className="text-xs text-muted-foreground">{downloadProgress.label}</p>
              </div>
              <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner className="h-4 w-4" />
                One-time setup on this device
              </div>
            </>
          )}
          {isError && (
            <Button className="mt-6" onClick={() => void retryInitialSync()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Try again
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
