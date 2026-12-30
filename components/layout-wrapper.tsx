"use client"

import type React from "react"
import { usePathname, useRouter } from "next/navigation"
import { useEffect } from "react"
import { IdleSessionWatcher } from "@/components/idle-session-watcher"
import { Sidebar } from "@/components/sidebar"
import { TopHeader } from "@/components/top-header"
import { RoleProvider, useRole } from "@/contexts/role-context"
import { OfflineSyncProvider } from "@/contexts/offline-sync-context"
import { OfflineDataBanner } from "@/components/offline-data-banner"
import { InitialSyncScreen } from "@/components/initial-sync-screen"
import { PWAInstallPrompt } from "@/components/pwa-install-prompt"
import { installOfflineFetchInterceptor } from "@/lib/sync/offline-fetch-interceptor"
import { canAccessRoute, getAccessibleRoutes } from "@/lib/route-permissions"
import { hasPermissionFromMap } from "@/lib/rbac"

function RouteGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const { role, currentUser, permissionMap, roleReady, hasSession } = useRole()

  useEffect(() => {
    const publicPages = ["/", "/signup", "/logout", "/login"]
    if (publicPages.includes(pathname)) return

    if (!roleReady) return

    if (hasSession === false) {
      router.replace("/")
      return
    }

    if (!currentUser) return

    if (currentUser.status === "inactive") {
      router.push("/logout")
      return
    }

    if (!canAccessRoute(role, pathname, permissionMap)) {
      if (hasPermissionFromMap(role, "dashboard.view", permissionMap)) {
        router.push("/dashboard")
        return
      }

      const firstAllowed = getAccessibleRoutes(role, permissionMap)[0]
      if (firstAllowed) {
        router.push(firstAllowed.href)
        return
      }

      router.push("/logout")
    }
  }, [pathname, role, currentUser, router, permissionMap, roleReady, hasSession])

  return <>{children}</>
}

export function LayoutWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const isPublicPage = pathname === "/" || pathname === "/signup" || pathname === "/logout"

  useEffect(() => {
    installOfflineFetchInterceptor()
  }, [])

  if (isPublicPage) {
    return <>{children}</>
  }

  return (
    <RoleProvider>
      <OfflineSyncProvider>
        <InitialSyncScreen />
        <IdleSessionWatcher />
        <RouteGuard>
          <PWAInstallPrompt />
          <div className="flex h-[100dvh] max-h-[100dvh] min-h-0 w-full overflow-hidden bg-page">
            <Sidebar />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <div className="hidden lg:block">
                <TopHeader />
              </div>
              <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y bg-page pt-16 lg:pt-0 [-webkit-overflow-scrolling:touch]">
                <OfflineDataBanner />
                {children}
              </main>
            </div>
          </div>
        </RouteGuard>
      </OfflineSyncProvider>
    </RoleProvider>
  )
}
