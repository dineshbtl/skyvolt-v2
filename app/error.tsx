"use client"

import { useEffect } from "react"

function isChunkLoadError(message: string): boolean {
  return (
    message.includes("ChunkLoadError") ||
    message.includes("Loading chunk") ||
    message.includes("Failed to fetch dynamically imported module")
  )
}

function offlineEntryPath(): string {
  if (typeof window === "undefined") return "/surveys"
  const cachedUser = window.localStorage.getItem("solarepc.currentUser")
  return cachedUser ? "/surveys" : "/~offline"
}

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const message = error.message || ""
  const chunkError = isChunkLoadError(message)
  const offline = typeof navigator !== "undefined" && !navigator.onLine

  useEffect(() => {
    console.error("[SolarEPC app error]", error)
    if (chunkError && offline) {
      window.location.replace(offlineEntryPath())
    }
  }, [error, chunkError, offline])

  if (chunkError && offline) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 py-12 font-sans text-foreground">
        <p className="text-sm text-muted-foreground">Opening offline mode…</p>
      </div>
    )
  }

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-6 px-6 py-12 font-sans text-foreground">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {chunkError
            ? "The app was updated or a required file failed to load. Reload once while online, or open Surveys if you are offline."
            : "A client error occurred. Use the button below, then try a hard refresh. Safari Private Mode or a strict content‑security policy can block required scripts — open the site in a normal window or allow scripts for this domain if the problem persists."}
        </p>
        <pre className="mt-4 max-h-40 overflow-auto rounded-md bg-muted p-3 text-left text-xs text-red-600 font-mono">
          {message || "Unknown error occurred"}
        </pre>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          className="rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800"
          onClick={() => (chunkError && offline ? window.location.replace(offlineEntryPath()) : reset())}
        >
          {chunkError ? "Open offline app" : "Try again"}
        </button>
        {chunkError && !offline && (
          <button
            type="button"
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        )}
        <button
          type="button"
          className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
          onClick={async () => {
            try {
              const regs = await navigator.serviceWorker.getRegistrations()
              for (const r of regs) {
                await r.unregister()
              }
              window.localStorage.clear()
              window.sessionStorage.clear()
            } catch {}
            window.location.href = offlineEntryPath()
          }}
        >
          Clear Cache & Reload
        </button>
      </div>
    </div>
  )
}
