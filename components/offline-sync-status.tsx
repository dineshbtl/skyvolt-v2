'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Cloud, CloudOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { OfflineSyncPanel } from '@/components/offline-sync-panel'
import { useOfflineSync } from '@/contexts/offline-sync-context'

export function OfflineSyncStatus() {
  const { pendingCount, failedCount } = useOfflineSync()
  const [open, setOpen] = useState(false)

  const badgeLabel =
    failedCount > 0 ? `${failedCount} failed` : pendingCount > 0 ? `${pendingCount} pending` : null

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          className={`relative flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
            failedCount > 0
              ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400'
              : pendingCount > 0
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                : 'border-border bg-muted/50 text-muted-foreground'
          }`}
          aria-label={badgeLabel ?? 'Sync status'}
        >
          {failedCount > 0 || pendingCount > 0 ? (
            <CloudOff className="h-4 w-4" />
          ) : (
            <Cloud className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">{badgeLabel ?? 'Sync'}</span>
          {badgeLabel && <span className="sm:hidden">{pendingCount || failedCount}</span>}
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Offline sync</SheetTitle>
          <SheetDescription>
            Photos are stored in this device&apos;s browser until upload completes.
          </SheetDescription>
        </SheetHeader>
        <div className="mt-3">
          <Button size="sm" variant="outline" className="w-full" asChild>
            <Link href="/sync" onClick={() => setOpen(false)}>
              Open full sync page
            </Link>
          </Button>
        </div>
        <OfflineSyncPanel className="mt-4" />
      </SheetContent>
    </Sheet>
  )
}
