"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  Truck,
  User,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"
import { cn } from "@/lib/utils"

type CustodyBalance = {
  materialName: string
  unit: string
  availableQty: number
  availableSerials: string[]
}

type DispatchItem = {
  name: string
  qty: number
  unit?: string
  serialNos?: string[]
}

type DispatchRecord = {
  id: string
  dcNumber: string
  dispatchTier: "store_to_section" | "section_to_village"
  dispatchDate: string
  status: string
  sectionName?: string | null
  toUserName?: string | null
  dispatchedByName?: string | null
  items: DispatchItem[]
}

type StatusFilter = "all" | "pending" | "received"

const MAX_VISIBLE_SERIALS = 5

function formatDispatchDate(value: string | undefined): string | null {
  if (!value) return null
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

function SerialChips({ serials }: { serials: string[] }) {
  const [expanded, setExpanded] = useState(false)
  if (serials.length === 0) return null

  const hasMore = serials.length > MAX_VISIBLE_SERIALS
  const visible = expanded || !hasMore ? serials : serials.slice(0, MAX_VISIBLE_SERIALS)
  const hiddenCount = serials.length - MAX_VISIBLE_SERIALS

  return (
    <div className="flex flex-wrap items-center gap-1 pt-0.5">
      {visible.map((sn, i) => (
        <span
          key={`${sn}-${i}`}
          className="inline-flex items-center rounded border border-border/70 bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] leading-none text-foreground/85"
        >
          {sn}
        </span>
      ))}
      {hasMore ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10 transition-colors"
        >
          {expanded ? "Show less" : `+${hiddenCount} more`}
        </button>
      ) : null}
    </div>
  )
}

function DispatchCard({
  dispatch,
  receiving,
  defaultExpanded,
  onReceive,
}: {
  dispatch: DispatchRecord
  receiving: boolean
  defaultExpanded: boolean
  onReceive: (dispatch: DispatchRecord) => void
}) {
  const [itemsOpen, setItemsOpen] = useState(defaultExpanded)
  const isReceived = dispatch.status === "received"
  const items = dispatch.items ?? []
  const totalQty = items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0)
  const serializedCount = items.filter((it) => (it.serialNos?.length ?? 0) > 0).length
  const dateLabel = formatDispatchDate(dispatch.dispatchDate)

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border bg-background shadow-xs transition-shadow hover:shadow-sm border-l-4",
        isReceived ? "border-border border-l-emerald-500" : "border-amber-200/80 border-l-amber-500",
      )}
    >
      {/* Dispatch Header */}
      <div
        className={cn(
          "flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5",
          isReceived ? "bg-emerald-50/30 dark:bg-emerald-950/10" : "bg-amber-50/40 dark:bg-amber-950/10",
        )}
      >
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-md border border-border bg-card px-2.5 py-0.5 font-mono text-sm font-semibold tracking-tight text-foreground">
              {dispatch.dcNumber}
            </span>
            <Badge
              variant="outline"
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-medium",
                isReceived
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-800",
              )}
            >
              <span
                className={cn(
                  "mr-1.5 inline-block h-1.5 w-1.5 rounded-full",
                  isReceived ? "bg-emerald-500" : "bg-amber-500",
                )}
              />
              {isReceived ? "Received" : "Pending Receipt"}
            </Badge>
            <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {dispatch.dispatchTier === "store_to_section" ? "Store → Section" : "Section → Village"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {dispatch.sectionName ? (
              <span className="inline-flex items-center gap-1 font-medium text-foreground/85">
                <MapPin className="h-3.5 w-3.5 text-primary shrink-0" />
                {dispatch.sectionName}
              </span>
            ) : null}
            {dispatch.toUserName ? (
              <span className="inline-flex items-center gap-1">
                <User className="h-3.5 w-3.5 shrink-0" />
                To: {dispatch.toUserName}
              </span>
            ) : null}
            {dispatch.dispatchedByName ? (
              <span className="inline-flex items-center gap-1">
                <User className="h-3.5 w-3.5 shrink-0" />
                By: {dispatch.dispatchedByName}
              </span>
            ) : null}
            {dateLabel ? (
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 shrink-0" />
                {dateLabel}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:justify-end shrink-0">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-card px-2.5 py-1.5 text-xs text-muted-foreground tabular-nums">
            <Package className="h-3.5 w-3.5 text-primary" />
            <span>
              <strong className="text-foreground">{items.length}</strong>{" "}
              {items.length === 1 ? "item" : "items"}
            </span>
            <span className="text-border">·</span>
            <span>
              <strong className="text-foreground">{totalQty}</strong> total qty
            </span>
          </div>

          {!isReceived ? (
            <Button
              size="sm"
              className="rounded-lg bg-gradient-primary-button text-white shadow-sm hover:opacity-90"
              disabled={receiving}
              onClick={() => onReceive(dispatch)}
            >
              {receiving ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-1.5 h-4 w-4" />
              )}
              {receiving ? "Receiving..." : "Mark Received"}
            </Button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              In Stock
            </span>
          )}
        </div>
      </div>

      {/* Materials Grid */}
      <div className="border-t border-border/70 bg-muted/10">
        <button
          type="button"
          onClick={() => setItemsOpen((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-2 text-left text-xs font-medium text-muted-foreground hover:bg-muted/30 transition-colors sm:px-5"
        >
          <span className="flex items-center gap-2">
            <span>Materials &amp; Serial Numbers</span>
            {serializedCount > 0 ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                {serializedCount} serialized
              </span>
            ) : null}
          </span>
          <span className="inline-flex items-center gap-1 text-foreground/70">
            {itemsOpen ? "Hide items" : `Show ${items.length} items`}
            {itemsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </span>
        </button>

        {itemsOpen ? (
          <div className="px-4 pb-4 pt-1 sm:px-5">
            {items.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted-foreground">No items listed on this dispatch.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((it, idx) => {
                  const hasSerials = (it.serialNos?.length ?? 0) > 0
                  return (
                    <div
                      key={`${it.name}-${idx}`}
                      className={cn(
                        "flex flex-col gap-1.5 rounded-lg border bg-card px-3 py-2.5",
                        hasSerials ? "border-primary/25 bg-primary/[0.02]" : "border-border/80",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold leading-snug text-foreground break-words">
                          {it.name}
                        </span>
                        <span className="shrink-0 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary tabular-nums whitespace-nowrap">
                          × {it.qty}
                          {it.unit ? <span className="ml-1 font-normal opacity-80">{it.unit}</span> : null}
                        </span>
                      </div>
                      {hasSerials ? <SerialChips serials={it.serialNos!} /> : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Embedded inside /warehouse/inward so Section Supervisors and Village Supervisors
 * receive dispatched material directly as their Inward stock — no separate page needed.
 */
export function IncomingDispatchesPanel() {
  const { role } = useRole()
  const isSupervisor = role === "supervisor"
  const isVillageSupervisor = role === "village_supervisor"
  const isOversight = role === "admin" || role === "manager"

  const [dispatches, setDispatches] = useState<DispatchRecord[]>([])
  const [sectionBalances, setSectionBalances] = useState<
    Array<{ sectionId: string; sectionName: string; balances: CustodyBalance[] }>
  >([])
  const [villageBalances, setVillageBalances] = useState<CustodyBalance[]>([])
  const [loading, setLoading] = useState(true)
  const [receivingId, setReceivingId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")

  const shouldShow = isSupervisor || isVillageSupervisor || isOversight

  const loadData = useCallback(async () => {
    if (!shouldShow) return
    setLoading(true)
    setLoadError(null)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/overview", { headers })
      const json = (await res.json()) as {
        dispatches?: DispatchRecord[]
        sectionBalances?: Array<{ sectionId: string; sectionName: string; balances: CustodyBalance[] }>
        villageBalances?: CustodyBalance[]
        migrationRequired?: boolean
        error?: string
      }
      if (!res.ok) {
        setLoadError(json.error || `Could not load incoming dispatches (HTTP ${res.status})`)
        return
      }
      setMigrationRequired(Boolean(json.migrationRequired))
      setDispatches(json.dispatches ?? [])
      setSectionBalances(json.sectionBalances ?? [])
      setVillageBalances(json.villageBalances ?? [])
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load incoming dispatches")
    } finally {
      setLoading(false)
    }
  }, [shouldShow])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const incoming = useMemo(() => {
    const filtered = dispatches.filter((d) => {
      if (isSupervisor) return d.dispatchTier === "store_to_section"
      if (isVillageSupervisor) return d.dispatchTier === "section_to_village"
      return true
    })
    return [...filtered].sort((a, b) => {
      const aPending = a.status !== "received" ? 0 : 1
      const bPending = b.status !== "received" ? 0 : 1
      return aPending - bPending
    })
  }, [dispatches, isSupervisor, isVillageSupervisor])

  const pendingCount = useMemo(() => incoming.filter((d) => d.status !== "received").length, [incoming])
  const receivedCount = incoming.length - pendingCount

  const visibleDispatches = useMemo(() => {
    if (statusFilter === "pending") return incoming.filter((d) => d.status !== "received")
    if (statusFilter === "received") return incoming.filter((d) => d.status === "received")
    return incoming
  }, [incoming, statusFilter])

  if (!shouldShow || migrationRequired) return null

  if (!loading && !loadError && incoming.length === 0 && sectionBalances.length === 0 && villageBalances.length === 0) {
    return null
  }

  const handleReceive = async (dispatch: DispatchRecord) => {
    setReceivingId(dispatch.id)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/receive", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ dispatchId: dispatch.id }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not mark received")
      toast({
        title: "Material received into Inward stock",
        description: `Dispatch ${dispatch.dcNumber} is now available for outward dispatch.`,
      })
      await loadData()
    } catch (e) {
      toast({
        title: "Receive failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setReceivingId(null)
    }
  }

  const title = isSupervisor
    ? "Incoming Dispatches from Store Manager"
    : isVillageSupervisor
      ? "Incoming Dispatches from Section Supervisor"
      : "Section & Village Incoming Dispatches"

  const sectionStockList = sectionBalances.flatMap((sec) =>
    sec.balances.map((b) => ({ ...b, sectionId: sec.sectionId, sectionName: sec.sectionName })),
  )

  return (
    <div className="mb-6 space-y-5 font-sans">
      <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-sm">
        <CardHeader className="gap-3 border-b border-border bg-muted/20 px-4 py-4 sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="shrink-0 rounded-xl bg-gradient-dark-green p-2.5 text-white shadow-xs">
                <Truck className="h-5 w-5" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <CardTitle className="text-lg font-semibold leading-tight text-foreground">{title}</CardTitle>
                <CardDescription className="text-sm leading-snug">
                  Mark dispatched material as received here — once received, you can outward it from{" "}
                  <Link href="/warehouse/dispatch/new" className="font-medium text-primary underline underline-offset-2">
                    Warehouse → Dispatch (Outward)
                  </Link>
                  .
                </CardDescription>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="rounded-lg bg-background"
                onClick={() => void loadData()}
                disabled={loading}
              >
                <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} />
                Refresh
              </Button>
              <Button asChild size="sm" className="rounded-lg bg-gradient-primary-button text-white hover:opacity-90">
                <Link href="/warehouse/dispatch/new">
                  Go to Outward
                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>
          </div>

          {!loading && !loadError && incoming.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {(
                [
                  { id: "all", label: "All Dispatches", count: incoming.length, activeClass: "bg-foreground text-background" },
                  { id: "pending", label: "Pending", count: pendingCount, activeClass: "bg-amber-600 text-white" },
                  { id: "received", label: "Received", count: receivedCount, activeClass: "bg-emerald-600 text-white" },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      active
                        ? cn("border-transparent", tab.activeClass)
                        : "border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    {tab.label}
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-px text-[11px] tabular-nums",
                        active ? "bg-white/20 text-inherit" : "bg-muted text-foreground/80",
                      )}
                    >
                      {tab.count}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="overflow-hidden rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-2">
                      <div className="h-5 w-40 animate-pulse rounded bg-muted" />
                      <div className="h-3.5 w-64 animate-pulse rounded bg-muted" />
                    </div>
                    <div className="h-9 w-32 animate-pulse rounded-lg bg-muted" />
                  </div>
                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from({ length: 6 }).map((__, j) => (
                      <div key={j} className="h-12 animate-pulse rounded-lg bg-muted/70" />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-8 text-center">
              <AlertCircle className="h-6 w-6 text-destructive" />
              <p className="text-sm font-medium text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={() => void loadData()} className="mt-1">
                Try Again
              </Button>
            </div>
          ) : visibleDispatches.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/15 px-4 py-10 text-center">
              <div className="rounded-full bg-muted p-3">
                <Package className="h-6 w-6 text-muted-foreground" />
              </div>
              <p className="text-sm font-medium text-foreground">
                {incoming.length === 0
                  ? "No incoming dispatches waiting."
                  : `No ${statusFilter} dispatches.`}
              </p>
              {statusFilter !== "all" && incoming.length > 0 ? (
                <Button variant="ghost" size="sm" onClick={() => setStatusFilter("all")}>
                  Show all dispatches
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4">
              {visibleDispatches.map((d, idx) => (
                <DispatchCard
                  key={d.id}
                  dispatch={d}
                  receiving={receivingId === d.id}
                  defaultExpanded={d.status !== "received" || visibleDispatches.length <= 2 || idx === 0}
                  onReceive={(dispatch) => void handleReceive(dispatch)}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {isSupervisor && sectionStockList.length > 0 ? (
        <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-sm">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-3 sm:px-6">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Package className="h-4 w-4 text-primary" />
              My Received Section Stock (Available for Outward)
            </CardTitle>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="tabular-nums">
                {sectionStockList.length} {sectionStockList.length === 1 ? "material" : "materials"}
              </Badge>
              <Button asChild variant="outline" size="sm" className="h-7 rounded-lg bg-background px-2.5 text-xs">
                <Link href="/warehouse/stock-report">
                  Full Stock Report
                  <ArrowRight className="ml-1 h-3 w-3" />
                </Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
            {sectionStockList.map((b) => (
              <div
                key={`${b.sectionId}-${b.materialName}`}
                className="flex flex-col gap-2 rounded-lg border border-border/80 bg-background p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold leading-snug text-foreground">{b.materialName}</div>
                    <div className="mt-0.5 flex items-center gap-1 text-muted-foreground">
                      <MapPin className="h-3 w-3 shrink-0" />
                      {b.sectionName}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                    {b.availableQty} {b.unit}
                  </span>
                </div>
                {b.availableSerials.length > 0 ? <SerialChips serials={b.availableSerials} /> : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {isVillageSupervisor && villageBalances.length > 0 ? (
        <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between border-b border-border bg-muted/20 px-4 py-3 sm:px-6">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Package className="h-4 w-4 text-primary" />
              My Received Stock (Available to Map to Locations)
            </CardTitle>
            <Badge variant="secondary" className="tabular-nums">
              {villageBalances.length} {villageBalances.length === 1 ? "material" : "materials"}
            </Badge>
          </CardHeader>
          <CardContent className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
            {villageBalances.map((b) => (
              <div
                key={b.materialName}
                className="flex flex-col gap-2 rounded-lg border border-border/80 bg-background p-3.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-semibold leading-snug text-foreground">{b.materialName}</div>
                  <span className="shrink-0 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                    {b.availableQty} {b.unit}
                  </span>
                </div>
                {b.availableSerials.length > 0 ? <SerialChips serials={b.availableSerials} /> : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
