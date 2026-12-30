"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Bell, CheckCircle2, ClipboardCheck, Clock, Globe, KeyRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { ALERTS_REFRESH_EVENT, type PostInstallStage } from "@/lib/installation-post-workflow"

type AlertItem = {
  id: string
  surveyId?: string
  customerName: string
  status: string
  stage: PostInstallStage
  stageLabel: string
  nextActionLabel?: string
  dcrNumber?: string
  engineerName?: string
  createdAt: string
}

const ALERT_ROLES = new Set(["village_supervisor", "supervisor", "manager", "admin"])

function StageIcon({ stage }: { stage: PostInstallStage }) {
  if (stage === "awaiting_completion") return <Clock className="h-4 w-4 shrink-0 text-amber-600" />
  if (stage === "dcr_pending") return <ClipboardCheck className="h-4 w-4 shrink-0 text-blue-600" />
  if (stage === "portal_pending") return <Globe className="h-4 w-4 shrink-0 text-purple-600" />
  if (stage === "otp_pending") return <KeyRound className="h-4 w-4 shrink-0 text-orange-600" />
  return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
}

export function CoordinatorAlertsBell({ role }: { role?: string | null }) {
  const [items, setItems] = useState<AlertItem[]>([])
  const [count, setCount] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)

  const enabled = Boolean(role && ALERT_ROLES.has(role))

  const loadAlerts = useCallback(async () => {
    if (!enabled) return
    if (typeof navigator !== "undefined" && !navigator.onLine) return
    try {
      const headers = await buildAuthHeaders(false)
      const res = await fetch("/api/installations/alerts", { headers, cache: "no-store" })
      if (!res.ok) return
      const json = (await res.json()) as {
        count?: number
        pendingCount?: number
        items?: AlertItem[]
      }
      setItems(Array.isArray(json.items) ? json.items : [])
      setCount(typeof json.count === "number" ? json.count : 0)
      setPendingCount(typeof json.pendingCount === "number" ? json.pendingCount : 0)
    } catch {
      // Non-blocking background poll
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    void loadAlerts()
    const onRefresh = () => void loadAlerts()
    window.addEventListener(ALERTS_REFRESH_EVENT, onRefresh)
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadAlerts()
    }, 60_000)
    return () => {
      window.removeEventListener(ALERTS_REFRESH_EVENT, onRefresh)
      window.clearInterval(timer)
    }
  }, [enabled, loadAlerts])

  if (!enabled) return null

  const badgeCount = pendingCount > 0 ? pendingCount : count

  return (
    <DropdownMenu modal={false} onOpenChange={(open) => { if (open) void loadAlerts() }}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative text-foreground hover:bg-muted rounded-full"
          aria-label={badgeCount > 0 ? `${badgeCount} installation alerts` : "Installation alerts"}
        >
          <Bell className="h-5 w-5" />
          {badgeCount > 0 ? (
            <span
              className={`absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ${
                pendingCount > 0 ? "bg-red-600" : "bg-blue-600"
              }`}
            >
              {badgeCount > 99 ? "99+" : badgeCount}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-h-96 overflow-y-auto">
        <DropdownMenuLabel className="flex items-center justify-between">
          <span>Installation Alerts</span>
          {pendingCount > 0 ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              {pendingCount} raised
            </span>
          ) : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {items.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            All caught up — no pending installation actions.
          </div>
        ) : (
          items.map((item) => (
            <DropdownMenuItem key={item.id} asChild className="cursor-pointer py-2.5">
              <Link href={`/installations/${item.id}`} className="flex w-full items-start gap-2.5">
                <div className="mt-0.5">
                  <StageIcon stage={item.stage} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {item.customerName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.id}
                    {item.dcrNumber ? ` · DCR: ${item.dcrNumber}` : ""}
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-foreground/85">
                    {item.stageLabel}
                    {item.nextActionLabel ? ` → ${item.nextActionLabel}` : ""}
                  </p>
                </div>
              </Link>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="cursor-pointer justify-center text-xs font-medium text-primary">
          <Link href="/installations">View all installations</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
