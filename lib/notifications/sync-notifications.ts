'use client'

const PERMISSION_ASKED_KEY = 'skyvolt.notificationPermissionAsked'

export type NotificationPermissionState = 'unsupported' | 'default' | 'granted' | 'denied'

export function getNotificationPermissionState(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  return Notification.permission as NotificationPermissionState
}

export async function requestSyncNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'granted') return 'granted'
  if (Notification.permission === 'denied') return 'denied'
  try {
    const result = await Notification.requestPermission()
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PERMISSION_ASKED_KEY, '1')
    }
    return result as NotificationPermissionState
  } catch {
    return 'denied'
  }
}

export function shouldPromptForNotificationPermission(): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false
  if (Notification.permission !== 'default') return false
  try {
    return localStorage.getItem(PERMISSION_ASKED_KEY) !== '1'
  } catch {
    return true
  }
}

/** Show a system notification when sync finishes (requires granted permission). */
export async function notifySyncComplete(params: {
  synced: number
  failed: number
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return
  if (Notification.permission !== 'granted') return

  const { synced, failed } = params
  if (synced === 0 && failed === 0) return

  const title =
    failed > 0
      ? 'Skyvolts sync — needs attention'
      : synced > 0
        ? 'Skyvolts sync complete'
        : 'Skyvolts sync'

  const body =
    failed > 0
      ? `${synced} item${synced === 1 ? '' : 's'} uploaded. ${failed} failed — open Sync to retry.`
      : `${synced} saved item${synced === 1 ? '' : 's'} uploaded to the server.`

  const options: NotificationOptions = {
    body,
    icon: '/icon-192x192.png',
    badge: '/icon-192x192.png',
    tag: 'skyvolt-sync',
    renotify: true,
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready
      await reg.showNotification(title, options)
      return
    }
  } catch {
    // fall through to page Notification
  }

  try {
    new Notification(title, options)
  } catch {
    // ignore — e.g. iOS quirks when not installed as PWA
  }
}
