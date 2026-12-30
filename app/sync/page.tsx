'use client'

import { OfflineSyncPanel } from '@/components/offline-sync-panel'
import { RefreshCw } from 'lucide-react'

export default function SyncPage() {
  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 lg:py-8">
        <div className="mb-6 sm:mb-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-primary-button text-white">
              <RefreshCw className="h-5 w-5" aria-hidden />
            </div>
            <div>
              <h1 className="text-gradient-green text-2xl font-bold sm:text-3xl">Sync status</h1>
              <p className="text-muted-foreground mt-1 text-sm sm:text-base">
                See what is cached on this device, what has reached the server, and what is still waiting to upload.
              </p>
            </div>
          </div>
        </div>
        <OfflineSyncPanel />
      </main>
    </div>
  )
}
