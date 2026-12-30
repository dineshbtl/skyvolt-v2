"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { Spinner } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"
import { isBootstrapComplete, getOfflineRouteWarm } from "@/lib/sync/cache-gate"
import {
  consumeOfflineIntentPath,
  peekOfflineFailedPath,
  storeOfflineFailedPath,
  warmSingleOfflinePath,
} from "@/lib/sync/warm-offline-routes"
import { useOfflineSync } from "@/contexts/offline-sync-context"

const INSTALLATION_EDIT_PATH = /^\/installations\/[^/]+\/edit$/
const INSTALLATION_DETAIL_PATH = /^\/installations\/[^/]+$/

export default function OfflineFallback() {
  const [isReady, setIsReady] = useState(false)
  const [bootstrapReady, setBootstrapReady] = useState(false)
  const [failedPath, setFailedPath] = useState<string | null>(null)
  const [warmHint, setWarmHint] = useState<string | null>(null)
  const [cachingPath, setCachingPath] = useState(false)
  const { forceRouteWarm, routeWarming, networkOnline } = useOfflineSync()

  const isEditPath = failedPath ? INSTALLATION_EDIT_PATH.test(failedPath) : false
  const isDetailPath = failedPath ? INSTALLATION_DETAIL_PATH.test(failedPath) : false
  const canCacheFailedPath = isEditPath || isDetailPath

  useEffect(() => {
    setIsReady(true)
    void (async () => {
      const ready = await isBootstrapComplete()
      setBootstrapReady(ready)
      const warm = getOfflineRouteWarm()
      if (warm && warm.total > 0 && warm.warmed < warm.total) {
        setWarmHint(`${warm.warmed} of ${warm.total} pages were cached. Retry while online.`)
      }

      const pathname = window.location.pathname
      if (pathname !== "/~offline" && pathname.startsWith("/")) {
        storeOfflineFailedPath(pathname)
      }

      const intent = consumeOfflineIntentPath() ?? peekOfflineFailedPath()
      if (intent) setFailedPath(intent)

      if (!ready || !navigator.onLine) return

      if (intent?.match(/^\/installations\/[^/]+$/) && !intent.includes("/edit")) {
        void warmSingleOfflinePath(intent).then((ok) => {
          if (ok) window.location.replace(intent)
        })
        return
      }

      if (intent?.match(/^\/installations\/[^/]+\/edit/)) {
        window.location.replace("/installations")
        return
      }

      const safeListPaths = ["/installations", "/surveys", "/surveys/new"]
      if (intent && safeListPaths.includes(intent)) {
        window.location.replace(intent)
      }
    })()
  }, [])

  const cacheFailedPath = async () => {
    if (!failedPath || !networkOnline) return
    setCachingPath(true)
    try {
      const ok = await warmSingleOfflinePath(failedPath)
      if (ok) {
        window.location.replace(failedPath)
      } else {
        setWarmHint("Could not cache this page. Try again on a stable connection.")
      }
    } finally {
      setCachingPath(false)
    }
  }

  if (!isReady) return null

  return (
    <div className="flex min-h-[80vh] flex-col items-center justify-center p-4 text-center font-sans">
      <div className="max-w-md rounded-2xl bg-amber-50 p-8 text-amber-950 shadow-xl border border-amber-200">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-200 mb-6 shadow-inner">
          <Spinner className="h-8 w-8 text-amber-700" />
        </div>
        <h1 className="text-2xl font-bold mb-3 tracking-tight">
          {bootstrapReady ? "Page not cached yet" : "You're Offline"}
        </h1>
        <p className="mb-4 text-amber-800/80 leading-relaxed">
          {bootstrapReady ? (
            <>
              Your offline <strong>data</strong> is ready, but this page&apos;s <strong>app shell</strong> was
              not saved for offline use.
              {isEditPath ? (
                <>
                  {" "}
                  Once cached, you can open this installation from the list and edit offline.
                </>
              ) : isDetailPath ? (
                <>
                  {" "}
                  Tap below to cache this installation page while online, then open it offline from the list.
                </>
              ) : (
                <> Open Installations while online once, or cache pages below.</>
              )}
            </>
          ) : (
            <>
              Your saved surveys and installations are on this device. Open them below — pending changes will
              sync when you&apos;re back online.
            </>
          )}
        </p>
        {failedPath && (
          <p className="mb-4 text-xs text-amber-900/90 break-all">
            Requested: <span className="font-mono">{failedPath}</span>
          </p>
        )}
        {warmHint && (
          <p className="mb-4 text-xs text-amber-900/90">{warmHint}</p>
        )}
        <div className="flex flex-col gap-3 justify-center">
          {bootstrapReady ? (
            <>
              <Link
                href="/installations"
                className="px-5 py-2.5 bg-gradient-to-r from-green-600 to-green-700 text-white rounded-xl font-semibold shadow-md hover:from-green-700 hover:to-green-800 transition-all text-sm"
              >
                Back to Installations
              </Link>
              {networkOnline && canCacheFailedPath && failedPath && (
                <Button
                  type="button"
                  variant="default"
                  className="w-full"
                  disabled={cachingPath || routeWarming}
                  onClick={() => void cacheFailedPath()}
                >
                  {cachingPath ? "Caching this page…" : "Cache this installation page"}
                </Button>
              )}
              {networkOnline && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={routeWarming || cachingPath}
                  onClick={() => void forceRouteWarm().then(() => window.location.reload())}
                >
                  {routeWarming ? "Caching pages…" : "Retry caching offline pages"}
                </Button>
              )}
            </>
          ) : (
            <>
              <Link
                href="/surveys"
                className="px-5 py-2.5 bg-gradient-to-r from-green-600 to-green-700 text-white rounded-xl font-semibold shadow-md hover:from-green-700 hover:to-green-800 transition-all text-sm"
              >
                Open Surveys
              </Link>
              <Link
                href="/installations"
                className="px-5 py-2.5 bg-gradient-to-r from-green-600 to-green-700 text-white rounded-xl font-semibold shadow-md hover:from-green-700 hover:to-green-800 transition-all text-sm"
              >
                Open Installations
              </Link>
            </>
          )}
          {!bootstrapReady && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 bg-amber-200/50 text-amber-900 rounded-xl font-semibold shadow-sm hover:bg-amber-200 transition-all text-sm"
            >
              Retry Connection
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
