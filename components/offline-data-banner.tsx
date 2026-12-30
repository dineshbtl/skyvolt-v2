'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { CloudOff } from 'lucide-react'
import { hasCachedSurveys } from '@/lib/data/surveys'
import * as installationsData from '@/lib/data/installations'

export function OfflineDataBanner() {
  const pathname = usePathname()
  const [offline, setOffline] = useState(false)
  const [emptyCache, setEmptyCache] = useState(false)

  useEffect(() => {
    const updateOnline = () => setOffline(typeof navigator !== 'undefined' && !navigator.onLine)
    updateOnline()
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  useEffect(() => {
    if (!offline) {
      setEmptyCache(false)
      return
    }
    let cancelled = false
    void (async () => {
      if (pathname.startsWith('/surveys')) {
        const has = await hasCachedSurveys()
        if (!cancelled) setEmptyCache(!has)
      } else if (pathname.startsWith('/installations')) {
        const peek = await installationsData.peekInstallationsPaginated({
          limit: 1,
          offset: 0,
          includeKpi: false,
        })
        if (!cancelled) setEmptyCache(!peek || peek.total === 0)
      } else {
        setEmptyCache(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [offline, pathname])

  if (!offline || !emptyCache) return null
  if (!pathname.startsWith('/surveys') && !pathname.startsWith('/installations')) return null

  return (
    <div
      className="mx-4 mb-4 mt-2 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:mx-6 lg:mx-8"
      role="status"
    >
      <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
      <div>
        <p className="font-medium">No offline data on this device yet</p>
        <p className="mt-1 text-amber-800/90">
          Connect to the internet once while logged in to download your{' '}
          {pathname.startsWith('/surveys') ? 'surveys' : 'installations'}. After that, you can work offline and changes
          will sync automatically.
        </p>
        <p className="mt-2">
          <Link href={pathname.startsWith('/surveys') ? '/installations' : '/surveys'} className="underline font-medium">
            Open {pathname.startsWith('/surveys') ? 'installations' : 'surveys'}
          </Link>
        </p>
      </div>
    </div>
  )
}
