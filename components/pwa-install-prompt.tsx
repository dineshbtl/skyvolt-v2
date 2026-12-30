"use client"

import { useState, useEffect, useRef } from "react"
import { Download, X } from "lucide-react"
import { useRole } from "@/contexts/role-context"

const ANDROID_HINT_DELAY_MS = 2500
const IOS_DISMISS_KEY = "skyvolt.iosInstallDismissed"
const ANDROID_DISMISS_KEY = "skyvolt.androidInstallDismissed"

function isIos(): boolean {
  if (typeof navigator === "undefined") return false
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
}

function isAndroid(): boolean {
  if (typeof navigator === "undefined") return false
  return /android/i.test(navigator.userAgent) && !isIos()
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export function PWAInstallPrompt() {
  const { hasSession, roleReady, currentUser } = useRole()
  const isAuthenticated = hasSession === true || !!currentUser?.id
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [showNativePrompt, setShowNativePrompt] = useState(false)
  const [showIosHint, setShowIosHint] = useState(false)
  const [showAndroidHint, setShowAndroidHint] = useState(false)
  const gotBeforeInstallPrompt = useRef(false)

  useEffect(() => {
    if (isStandalone()) return
    if (!roleReady || !isAuthenticated) return

    if (isIos()) {
      const dismissed = sessionStorage.getItem(IOS_DISMISS_KEY)
      if (!dismissed) setShowIosHint(true)
      return
    }

    if (!isAndroid()) {
      const handler = (e: Event) => {
        e.preventDefault()
        setDeferredPrompt(e as BeforeInstallPromptEvent)
        setShowNativePrompt(true)
      }
      window.addEventListener("beforeinstallprompt", handler)
      return () => window.removeEventListener("beforeinstallprompt", handler)
    }

    const dismissed = sessionStorage.getItem(ANDROID_DISMISS_KEY)
    if (dismissed) return

    const handler = (e: Event) => {
      e.preventDefault()
      gotBeforeInstallPrompt.current = true
      setShowAndroidHint(false)
      setDeferredPrompt(e as BeforeInstallPromptEvent)
      setShowNativePrompt(true)
    }

    window.addEventListener("beforeinstallprompt", handler)

    const timer = window.setTimeout(() => {
      if (!gotBeforeInstallPrompt.current && !isStandalone()) {
        setShowAndroidHint(true)
      }
    }, ANDROID_HINT_DELAY_MS)

    return () => {
      window.removeEventListener("beforeinstallprompt", handler)
      window.clearTimeout(timer)
    }
  }, [hasSession, roleReady, isAuthenticated, currentUser?.id])

  const handleInstallClick = async () => {
    if (!deferredPrompt) return
    deferredPrompt.prompt()
    await deferredPrompt.userChoice
    setDeferredPrompt(null)
    setShowNativePrompt(false)
    setShowAndroidHint(false)
  }

  if (showIosHint) {
    return (
      <div className="fixed bottom-4 left-4 right-4 z-50 max-w-md md:left-auto md:right-4 bg-slate-900 border border-amber-500/30 rounded-xl p-4 shadow-[0_0_20px_rgba(245,158,11,0.15)] animate-in slide-in-from-bottom-8 duration-300">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Install Skyvolts on iPhone</h3>
            <p className="text-xs text-slate-400 mt-1">
              Tap Share, then &quot;Add to Home Screen&quot; for offline survey access.
            </p>
          </div>
          <button
            onClick={() => {
              sessionStorage.setItem(IOS_DISMISS_KEY, "1")
              setShowIosHint(false)
            }}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    )
  }

  if (showAndroidHint && !showNativePrompt) {
    return (
      <div className="fixed bottom-4 left-4 right-4 z-50 max-w-md md:left-auto md:right-4 bg-slate-900 border border-amber-500/30 rounded-xl p-4 shadow-[0_0_20px_rgba(245,158,11,0.15)] animate-in slide-in-from-bottom-8 duration-300">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Install Skyvolts on Android</h3>
            <p className="text-xs text-slate-400 mt-1">
              Open the browser menu (⋮), then tap &quot;Install app&quot; or &quot;Add to Home screen&quot; for offline access.
            </p>
          </div>
          <button
            onClick={() => {
              sessionStorage.setItem(ANDROID_DISMISS_KEY, "1")
              setShowAndroidHint(false)
            }}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    )
  }

  if (!showNativePrompt) return null

  return (
    <div className="fixed bottom-4 left-4 right-4 z-50 max-w-md md:left-auto md:right-4 bg-slate-900 border border-amber-500/30 rounded-xl p-4 shadow-[0_0_20px_rgba(245,158,11,0.15)] flex items-center justify-between gap-4 animate-in slide-in-from-bottom-8 duration-300">
      <div className="flex items-center gap-3">
        <div className="h-10 w-10 shrink-0 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-center justify-center text-amber-500">
          <Download className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-sm font-semibold text-white">Install Skyvolts</h3>
          <p className="text-xs text-slate-400">Add to home screen for quick offline access</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={handleInstallClick}
          className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-slate-950 font-medium text-xs rounded-lg transition-colors cursor-pointer"
        >
          Install
        </button>
        <button
          onClick={() => {
            setShowNativePrompt(false)
            setShowAndroidHint(false)
          }}
          className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
