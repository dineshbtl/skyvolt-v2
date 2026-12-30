'use client'

import { Progress } from '@/components/ui/progress'
import { useOfflineSync } from '@/contexts/offline-sync-context'

export function SyncUploadProgressBar() {
  const { syncing, uploadPhotoDone, uploadPhotoTotal, pendingCount, backgroundUpdating } = useOfflineSync()

  if (backgroundUpdating && pendingCount === 0) {
    return (
      <div className="hidden lg:flex min-w-[140px] flex-col gap-0.5 px-2">
        <p className="text-[10px] text-muted-foreground">Updating offline data…</p>
        <Progress value={50} className="h-1 opacity-60" />
      </div>
    )
  }

  if (!syncing || uploadPhotoTotal <= 0) return null

  const percent = Math.round((uploadPhotoDone / uploadPhotoTotal) * 100)

  return (
    <div className="hidden lg:flex min-w-[160px] flex-col gap-0.5 px-2">
      <p className="text-[10px] text-muted-foreground">
        Uploading {uploadPhotoDone}/{uploadPhotoTotal} photos
      </p>
      <Progress value={percent} className="h-1.5" />
    </div>
  )
}
