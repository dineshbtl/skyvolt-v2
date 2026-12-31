"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  Wrench,
  Search,
  Filter,
  LayoutGrid,
  Table2,
  Plus,
  Pencil,
  TrendingUp,
  Clock,
  Play,
  CheckCircle,
  Loader2,
  ClipboardCheck,
  Globe,
  KeyRound,
  MessageSquareWarning,
  X,
} from "lucide-react"
import Link from "next/link"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useInstallationsPaginated } from "@/lib/data/hooks"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from "@/components/ui/pagination"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { InstallationsListPageSkeleton } from "@/components/installations-loading-skeletons"
import { useRole } from "@/contexts/role-context"
import { hasAnyPermissionFromMap } from "@/lib/rbac"
import { INSTALLATIONS_CREATE_PERMISSIONS } from "@/lib/route-permissions"
import { prefetchInstallationEditPath, prefetchInstallationPaths } from "@/lib/sync/warm-offline-routes"
import { ListPageShell } from "@/components/list-page-shell"
import { InstallationsInstallerPortfolio } from "@/components/installations-installer-portfolio"
import { useInstallationWorkflowMode } from "@/lib/data/project-settings"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { toast } from "@/hooks/use-toast"
import {
  ALERTS_REFRESH_EVENT,
  getPostInstallStageMeta,
  type PostInstallWorkflowAction,
  type StageReasonStage,
} from "@/lib/installation-post-workflow"
import {
  DcrNumberDialog,
  PendingReasonDialog,
  runPostWorkflowAction,
} from "@/components/installation-post-workflow-card"
import type { InstallationAlertItem, PostInstallStageCounts } from "@/app/api/installations/alerts/route"

/**
 * Installation KPI tiles are role-specific (do not unify across roles):
 * - admin / manager: project-wide status counts (4 tiles)
 * - installer: assigned households / pending work / completed (3 tiles)
 */
export default function InstallationsPage() {
  const { role, roleReady, permissionMap, currentUser } = useRole()
  const effectiveRole = currentUser?.role ?? role
  const canCreateInstallation = hasAnyPermissionFromMap(
    effectiveRole,
    INSTALLATIONS_CREATE_PERMISSIONS,
    permissionMap,
  )
  const canEditInstallation = hasAnyPermissionFromMap(
    effectiveRole,
    ["installations.edit", "update_installations"],
    permissionMap,
  )
  const isInstaller = roleReady && effectiveRole === "installer"
  const { isSelfService: installerSelfService } = useInstallationWorkflowMode()
  const {
    data: items,
    total,
    kpi,
    kpiLoading,
    loadingExactTotal,
    loading,
    error,
    page,
    pageSize,
    search,
    statusFilter,
    setPage,
    setPageSize,
    setSearch,
    setStatusFilter,
  } = useInstallationsPaginated()

  const [view, setView] = useState<"cards" | "table">("table")

  // Coordinator post-install KPI counts (DCR Pending / Portal Pending / OTP Pending)
  const isCoordinatorView =
    roleReady &&
    (effectiveRole === "village_supervisor" ||
      effectiveRole === "supervisor" ||
      effectiveRole === "manager" ||
      effectiveRole === "admin")
  const [stageCounts, setStageCounts] = useState<PostInstallStageCounts>({
    awaitingCompletion: 0,
    dcrPending: 0,
    portalPending: 0,
    otpPending: 0,
    allDone: 0,
  })
  const [stageItems, setStageItems] = useState<InstallationAlertItem[]>([])
  const [stageLoading, setStageLoading] = useState(false)
  const [stageFilter, setStageFilter] = useState<StageReasonStage | null>(null)
  const [reasonDialogTarget, setReasonDialogTarget] = useState<InstallationAlertItem | null>(null)
  const [dcrDialogTarget, setDcrDialogTarget] = useState<InstallationAlertItem | null>(null)
  const [stageActionBusyId, setStageActionBusyId] = useState<string | null>(null)

  const handleDirectStageAction = async (
    item: InstallationAlertItem,
    action: Exclude<PostInstallWorkflowAction, "add_reason">,
    dcrNumber?: string,
  ) => {
    setStageActionBusyId(item.id)
    try {
      await runPostWorkflowAction({
        installationId: item.id,
        action,
        dcrNumber,
      })
      setDcrDialogTarget(null)
      await loadCoordinatorStageKpis()
      setPage(page)
    } catch (err) {
      toast({
        title: "Could not update stage",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setStageActionBusyId(null)
    }
  }

  const loadCoordinatorStageKpis = useCallback(async () => {
    if (!isCoordinatorView) return
    setStageLoading(true)
    try {
      const headers = await buildAuthHeaders(false)
      const res = await fetch("/api/installations/alerts", { headers, cache: "no-store" })
      if (!res.ok) return
      const json = (await res.json()) as {
        stageCounts?: PostInstallStageCounts
        items?: InstallationAlertItem[]
      }
      if (json.stageCounts) setStageCounts(json.stageCounts)
      setStageItems(json.items ?? [])
    } catch {
      // non-blocking
    } finally {
      setStageLoading(false)
    }
  }, [isCoordinatorView])

  useEffect(() => {
    if (!isCoordinatorView) return
    void loadCoordinatorStageKpis()
    const onRefresh = () => {
      void loadCoordinatorStageKpis()
    }
    window.addEventListener(ALERTS_REFRESH_EVENT, onRefresh)
    return () => window.removeEventListener(ALERTS_REFRESH_EVENT, onRefresh)
  }, [isCoordinatorView, loadCoordinatorStageKpis])

  // Debounce search input so we don't fire a query on every keystroke
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handleSearchChange = (value: string) => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current)
    searchTimeout.current = setTimeout(() => setSearch(value), 300)
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const showInitialSkeleton = loading && items.length === 0
  const showRefreshing = loading && items.length > 0

  const pending = kpi.pending
  const inProgress = kpi.inProgress
  const completed = kpi.completed
  const inspectionPending = kpi.inspectionPending

  if (!roleReady) {
    return <InstallationsListPageSkeleton />
  }

  if (isInstaller && !currentUser?.id) {
    return <InstallationsListPageSkeleton />
  }

  if (isInstaller && currentUser?.id) {
    return (
      <ListPageShell>
        <div className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold text-foreground">Installations</h1>
            <p className="mt-1 text-muted-foreground">
              {installerSelfService
                ? "Your installations and progress (self-service mode)"
                : "Your assigned households and installation progress"}
            </p>
          </div>
          {canCreateInstallation ? (
            <Link href="/installations/new">
              <Button className="bg-gradient-primary-button text-white hover:opacity-90 rounded-xl">
                <Plus className="mr-2 h-4 w-4" />
                New Installation
              </Button>
            </Link>
          ) : null}
        </div>
        <InstallationsInstallerPortfolio installerProfileId={currentUser.id} />
      </ListPageShell>
    )
  }

  if (showInitialSkeleton) {
    return <InstallationsListPageSkeleton />
  }

  if (error) {
    return (
      <ListPageShell>
        <p className="text-destructive">Could not load installations. Please refresh.</p>
      </ListPageShell>
    )
  }

  return (
    <ListPageShell>
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Installations</h1>
          <p className="mt-1 text-muted-foreground">Track and manage solar panel installations</p>
        </div>
        {canCreateInstallation ? (
          <Link href="/installations/new">
            <Button className="bg-gradient-primary-button text-white hover:opacity-90 rounded-xl">
              <Plus className="mr-2 h-4 w-4" />
              New Installation
            </Button>
          </Link>
        ) : null}
      </div>

      {(() => {
        const isScopedCoordinator = effectiveRole === "village_supervisor" || effectiveRole === "supervisor"
        const raisedCount = isScopedCoordinator
          ? items.filter((it) => it.status === "in_progress" || it.status === "pending").length
          : inProgress + pending
        if (raisedCount <= 0) return null
        return (
          <div className="mb-6 flex flex-col gap-2 rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 text-sm text-blue-900 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <strong>{raisedCount} installation{raisedCount === 1 ? "" : "s"} in progress</strong> — raised by installer, awaiting coordinator confirmation. Open an installation below to mark it completed and start DCR → Portal → OTP tracking.
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setStatusFilter("in_progress")}
              className="w-fit border-blue-400 bg-white text-blue-900 hover:bg-blue-100"
            >
              Show In Progress ({raisedCount})
            </Button>
          </div>
        )
      })()}

      <div className="mb-6 sm:mb-8 overflow-x-auto pb-2 sm:overflow-visible sm:pb-0">
        <div className="flex min-w-max gap-4 sm:gap-6 sm:min-w-0 sm:grid sm:grid-cols-2 lg:grid-cols-4">
          {([
            {
              id: "",
              label: "Total surveys",
              value: kpi.totalSurveys ?? kpi.total,
              caption:
                effectiveRole === "supervisor"
                  ? "In your section(s)"
                  : effectiveRole === "village_supervisor"
                    ? "Assigned to you"
                    : `Project ${ACTIVE_PROJECT_ID}`,
              icon: TrendingUp,
              filterable: true,
            },
            {
              id: "__not_raised__",
              label: "Pending",
              value: kpi.notRaised ?? pending,
              caption: "Installation not raised",
              icon: Clock,
              filterable: false,
            },
            {
              id: "in_progress",
              label: "In progress",
              value: kpi.raisedNotCompleted ?? (inProgress + pending),
              caption: "Raised, not completed",
              icon: Play,
              filterable: true,
            },
            {
              id: "completed",
              label: "Completed",
              value: kpi.completedSurveys ?? completed,
              caption:
                inspectionPending > 0
                  ? `${inspectionPending} awaiting inspection`
                  : "Marked complete",
              icon: CheckCircle,
              filterable: true,
            },
          ] as const).map((tile) => {
            const Icon = tile.icon
            const active = tile.filterable && statusFilter === tile.id
            return (
              <button
                key={tile.label}
                type="button"
                onClick={() => {
                  if (tile.filterable) setStatusFilter(tile.id)
                }}
                aria-pressed={active}
                disabled={kpiLoading}
                className={`w-[260px] shrink-0 rounded-xl bg-gradient-dark-green p-5 text-left shadow-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-80 sm:w-auto sm:shrink ${
                  tile.filterable ? "hover:brightness-110" : "cursor-default"
                } ${
                  active ? "ring-2 ring-amber-300 ring-offset-2 ring-offset-background" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white/85">{tile.label}</p>
                    <p className="mt-2 text-3xl font-bold tabular-nums text-white sm:text-4xl">
                      {kpiLoading ? "..." : tile.value}
                    </p>
                    <p className="mt-1 text-xs text-green-100">{tile.caption}</p>
                  </div>
                  <div className="rounded-lg bg-white/15 p-2.5 shrink-0">
                    <Icon className="h-6 w-6 text-white" aria-hidden />
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Coordinator post-install pending KPIs: DCR / Portal / OTP */}
      {isCoordinatorView ? (
        <div className="mb-6 sm:mb-8 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {([
              {
                stage: "dcr_pending" as const,
                label: "DCR Pending",
                value: stageCounts.dcrPending,
                caption: "Ready to create DCR",
                icon: ClipboardCheck,
                border: "border-blue-200",
                bg: "bg-blue-50/70",
                iconBg: "bg-blue-100 text-blue-700",
                text: "text-blue-900",
                ring: "ring-blue-500",
              },
              {
                stage: "portal_pending" as const,
                label: "Portal Pending",
                value: stageCounts.portalPending,
                caption: "DCR saved — update portal",
                icon: Globe,
                border: "border-purple-200",
                bg: "bg-purple-50/70",
                iconBg: "bg-purple-100 text-purple-700",
                text: "text-purple-900",
                ring: "ring-purple-500",
              },
              {
                stage: "otp_pending" as const,
                label: "OTP Pending",
                value: stageCounts.otpPending,
                caption: "Portal updated — awaiting OTP",
                icon: KeyRound,
                border: "border-orange-200",
                bg: "bg-orange-50/70",
                iconBg: "bg-orange-100 text-orange-700",
                text: "text-orange-900",
                ring: "ring-orange-500",
              },
            ]).map((tile) => {
              const Icon = tile.icon
              const active = stageFilter === tile.stage
              return (
                <button
                  key={tile.stage}
                  type="button"
                  onClick={() =>
                    setStageFilter((prev) => (prev === tile.stage ? null : tile.stage))
                  }
                  aria-pressed={active}
                  disabled={stageLoading}
                  className={`rounded-xl border ${tile.border} ${tile.bg} p-4 text-left shadow-sm transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 ${tile.ring} ${
                    active ? `ring-2 ${tile.ring} ring-offset-2 ring-offset-background` : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className={`text-sm font-medium ${tile.text}`}>{tile.label}</p>
                      <p className={`mt-1.5 text-3xl font-bold tabular-nums ${tile.text}`}>
                        {stageLoading ? "..." : tile.value}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {active ? "Showing list below — click to clear" : tile.caption}
                      </p>
                    </div>
                    <div className={`rounded-lg p-2.5 ${tile.iconBg}`}>
                      <Icon className="h-5 w-5" aria-hidden />
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {stageFilter ? (
            <Card className="border-border bg-card shadow-sm rounded-xl overflow-hidden">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 pb-3">
                <div>
                  <CardTitle className="text-base">
                    {getPostInstallStageMeta(stageFilter).label} (
                    {stageItems.filter((it) => it.stage === stageFilter).length})
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Add an excuse/reason if delayed, or open the installation to mark this stage completed.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setStageFilter(null)}
                  className="rounded-lg"
                >
                  <X className="mr-1 h-3.5 w-3.5" />
                  Clear Filter
                </Button>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                {stageItems.filter((it) => it.stage === stageFilter).length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    No installations currently in {getPostInstallStageMeta(stageFilter).shortLabel}.
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>ID</TableHead>
                        <TableHead>Customer</TableHead>
                        <TableHead>DCR No.</TableHead>
                        <TableHead>Pending Reason / Excuse</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stageItems
                        .filter((it) => it.stage === stageFilter)
                        .map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="font-medium">
                              <Link
                                href={`/installations/${item.id}`}
                                className="underline underline-offset-4"
                              >
                                {item.id}
                              </Link>
                            </TableCell>
                            <TableCell>
                              <div className="font-medium text-sm">{item.customerName}</div>
                              {item.engineerName ? (
                                <div className="text-xs text-muted-foreground">
                                  Installer: {item.engineerName}
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              {item.dcrNumber || "—"}
                            </TableCell>
                            <TableCell className="max-w-xs text-xs">
                              {item.pendingReason ? (
                                <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-950">
                                  <div>{item.pendingReason}</div>
                                  {item.pendingReasonBy ? (
                                    <div className="mt-0.5 text-[10px] text-amber-800/80">
                                      by {item.pendingReasonBy}
                                    </div>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-muted-foreground">No reason added yet</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={stageActionBusyId === item.id}
                                  onClick={() => setReasonDialogTarget(item)}
                                  className="rounded-lg border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100"
                                >
                                  <MessageSquareWarning className="mr-1.5 h-3.5 w-3.5" />
                                  {item.pendingReason ? "Edit Reason" : "Excuse / Reason"}
                                </Button>

                                {item.stage === "dcr_pending" ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={stageActionBusyId === item.id}
                                    onClick={() => setDcrDialogTarget(item)}
                                    className="rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                                  >
                                    {stageActionBusyId === item.id ? (
                                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <ClipboardCheck className="mr-1.5 h-3.5 w-3.5" />
                                    )}
                                    DCR Completed
                                  </Button>
                                ) : item.stage === "portal_pending" ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={stageActionBusyId === item.id}
                                    onClick={() => void handleDirectStageAction(item, "portal_updated")}
                                    className="rounded-lg bg-purple-600 text-white hover:bg-purple-700"
                                  >
                                    {stageActionBusyId === item.id ? (
                                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Globe className="mr-1.5 h-3.5 w-3.5" />
                                    )}
                                    Portal Updated
                                  </Button>
                                ) : item.stage === "otp_pending" ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={stageActionBusyId === item.id}
                                    onClick={() => void handleDirectStageAction(item, "otp_completed")}
                                    className="rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                                  >
                                    {stageActionBusyId === item.id ? (
                                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                                    )}
                                    OTP Completed
                                  </Button>
                                ) : null}

                                <Button asChild variant="outline" size="sm" className="rounded-lg">
                                  <Link href={`/installations/${item.id}`}>
                                    Open
                                  </Link>
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* Filters */}
      <Card className="mb-6 bg-card border-border shadow-sm rounded-xl">
        <CardContent className="pt-6">
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search by customer name, address, mobile, service number, or ID..."
                defaultValue={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                className="border-border bg-background pl-9 rounded-lg"
              />
            </div>
            <Select value={statusFilter || "all"} onValueChange={(v) => setStatusFilter(v === "all" ? "" : v)}>
              <SelectTrigger className="w-full border-border bg-background sm:w-[200px] rounded-lg">
                <Filter className="mr-2 h-4 w-4" />
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="in_progress">In Progress</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="inspection_pending">Inspection Pending</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card className="border-border bg-card shadow-sm rounded-xl">
        <Tabs value={view} onValueChange={(v) => setView(v as "cards" | "table")} className="min-h-0">
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-lg inline-flex items-center gap-2">
                  Installation List ({loadingExactTotal ? `~${total}` : total})
                  {showRefreshing ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Refreshing list" />
                  ) : null}
                </CardTitle>
                <p className="text-sm text-muted-foreground">List and track installation progress</p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <Select value={String(pageSize)} onValueChange={(v) => setPageSize(Number(v))}>
                  <SelectTrigger className="w-full sm:w-[140px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10 / page</SelectItem>
                    <SelectItem value="20">20 / page</SelectItem>
                    <SelectItem value="50">50 / page</SelectItem>
                  </SelectContent>
                </Select>

                <TabsList>
                  <TabsTrigger value="cards">
                    <LayoutGrid className="h-4 w-4" />
                    Cards
                  </TabsTrigger>
                  <TabsTrigger value="table">
                    <Table2 className="h-4 w-4" />
                    List
                  </TabsTrigger>
                </TabsList>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <TabsContent value="cards" className="min-h-0">
              {showInitialSkeleton ? (
                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                  {Array.from({ length: pageSize }).map((_, i) => (
                    <div key={i} className="h-56 animate-pulse rounded-xl bg-muted" />
                  ))}
                </div>
              ) : items.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">No installations found.</p>
              ) : (
                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                  {items.map((installation) => (
                    <Link
                      key={installation.id}
                      href={`/installations/${installation.id}`}
                      onClick={() => prefetchInstallationPaths(installation.id)}
                    >
                      <Card className="h-full border-border bg-card shadow-sm transition-all hover:shadow-lg rounded-xl">
                        <CardHeader>
                          <div className="flex items-start justify-between">
                            <div className="rounded-lg bg-gradient-light-green p-2">
                              <Wrench className="h-5 w-5 text-white" />
                            </div>
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${
                                installation.status === "completed"
                                  ? "bg-green-100 text-green-800"
                                  : installation.status === "in_progress"
                                    ? "bg-blue-100 text-blue-800"
                                    : "bg-yellow-100 text-yellow-800"
                              }`}
                            >
                              {installation.status.replace(/_/g, " ")}
                            </span>
                            {installation.id.startsWith("LOCAL-") ? (
                              <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                                Pending sync
                              </span>
                            ) : null}
                          </div>
                          <CardTitle className="mt-4 text-lg text-foreground">{installation.customerName}</CardTitle>
                            {installation.id && (
                              <p className="mt-1 text-xs text-muted-foreground">ID: {installation.id}</p>
                            )}
                            {(() => {
                              const meta = getPostInstallStageMeta(
                                installation.postInstallStage ??
                                  (installation.status === "completed" ? "dcr_pending" : "awaiting_completion"),
                              )
                              return (
                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                                  >
                                    {meta.label}
                                  </span>
                                  {installation.dcrNumber ? (
                                    <span className="font-mono text-[10px] text-muted-foreground">
                                      DCR: {installation.dcrNumber}
                                    </span>
                                  ) : null}
                                  {installation.pendingReason ? (
                                    <span className="w-full rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">
                                      Reason: {installation.pendingReason}
                                    </span>
                                  ) : null}
                                </div>
                              )
                            })()}
                        </CardHeader>
                        <CardContent>
                          <div className="space-y-3">
                            <div>
                              <p className="text-sm font-medium text-muted-foreground">Survey contact</p>
                              <p className="text-sm text-foreground">
                                {installation.surveyServiceNo || "—"}
                                {installation.surveyMobile ? ` · ${installation.surveyMobile}` : ""}
                              </p>
                              {installation.surveyCircle ? (
                                <p className="mt-0.5 text-xs text-muted-foreground">Circle: {installation.surveyCircle}</p>
                              ) : null}
                            </div>
                            {(installation.projectId || installation.surveyId) && (
                              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                {installation.projectId && <span>Project: {installation.projectId}</span>}
                                {installation.surveyId && <span>Survey: {installation.surveyId}</span>}
                              </div>
                            )}
                            <div>
                              <p className="text-sm font-medium text-muted-foreground">Engineer</p>
                              <p className="text-sm text-foreground">{installation.engineerName || installation.engineerId || "—"}</p>
                            </div>
                            <div>
                              <p className="text-sm font-medium text-muted-foreground">Assigned installer</p>
                              <p className="text-sm text-foreground">
                                {installation.assignedInstallerName || "—"}
                                {installation.installerAssignedByName ? (
                                  <span className="mt-0.5 block text-xs text-muted-foreground">
                                    Assigned by {installation.installerAssignedByName}
                                    {installation.installerAssignedAt
                                      ? ` · ${new Date(installation.installerAssignedAt).toLocaleString()}`
                                      : ""}
                                  </span>
                                ) : null}
                              </p>
                            </div>
                            {installation.createdAt && (
                              <p className="text-xs text-muted-foreground">
                                Created: {new Date(installation.createdAt).toLocaleDateString()}
                              </p>
                            )}
                            <div className="pt-2">
                              <div className="flex items-center gap-2">
                                <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200">
                                  <div
                                    className={`h-full bg-gradient-primary-button ${
                                      installation.status === "completed"
                                        ? "w-full"
                                        : installation.status === "in_progress"
                                          ? "w-2/3"
                                          : "w-1/3"
                                    }`}
                                  />
                                </div>
                                <span className="text-xs text-muted-foreground">
                                  {installation.status === "completed"
                                    ? "100%"
                                    : installation.status === "in_progress"
                                      ? "66%"
                                      : "33%"}
                                </span>
                              </div>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    </Link>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="table" className="min-h-0">
                <Table className="min-w-[1420px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="sticky left-0 z-20 bg-card shadow-[8px_0_10px_-8px_rgba(0,0,0,0.18)]">ID</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Service No.</TableHead>
                      <TableHead>Mobile</TableHead>
                      <TableHead>Circle</TableHead>
                      <TableHead>Project</TableHead>
                      <TableHead>Survey</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Post-Install Stage</TableHead>
                      <TableHead>Engineer</TableHead>
                      <TableHead>Assigned installer</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead>Started</TableHead>
                      <TableHead>Completed</TableHead>
                      <TableHead className="sticky right-0 z-20 bg-card text-right shadow-[-8px_0_10px_-8px_rgba(0,0,0,0.18)]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {showInitialSkeleton ? (
                      Array.from({ length: pageSize }).map((_, i) => (
                        <TableRow key={i}>
                          {Array.from({ length: 15 }).map((__, j) => (
                            <TableCell key={j}>
                              <div className="h-4 animate-pulse rounded bg-muted" />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    ) : items.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={15} className="py-10 text-center text-sm text-muted-foreground">
                          No installations found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      items.map((i) => (
                        <TableRow key={i.id}>
                          <TableCell className="sticky left-0 z-10 bg-card font-medium shadow-[8px_0_10px_-8px_rgba(0,0,0,0.12)]">
                            <Link
                              href={`/installations/${i.id}`}
                              className="underline underline-offset-4"
                              onClick={() => prefetchInstallationPaths(i.id)}
                            >
                              {i.id}
                            </Link>
                          </TableCell>
                          <TableCell>{i.customerName}</TableCell>
                          <TableCell>{i.surveyServiceNo || "—"}</TableCell>
                          <TableCell>{i.surveyMobile || "—"}</TableCell>
                          <TableCell>{i.surveyCircle || "—"}</TableCell>
                          <TableCell className="text-muted-foreground">{i.projectId || "—"}</TableCell>
                          <TableCell className="text-muted-foreground">{i.surveyId || "—"}</TableCell>
                          <TableCell>{i.status.replace(/_/g, " ")}</TableCell>
                          <TableCell>
                            {(() => {
                              const meta = getPostInstallStageMeta(
                                i.postInstallStage ?? (i.status === "completed" ? "dcr_pending" : "awaiting_completion"),
                              )
                              return (
                                <div className="flex flex-col gap-0.5">
                                  <span
                                    className={`inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${meta.badgeClass}`}
                                  >
                                    {meta.shortLabel}
                                  </span>
                                  {i.dcrNumber ? (
                                    <span className="font-mono text-[10px] text-muted-foreground">
                                      DCR: {i.dcrNumber}
                                    </span>
                                  ) : null}
                                  {i.pendingReason ? (
                                    <span
                                      title={i.pendingReason}
                                      className="inline-flex max-w-[200px] items-center gap-1 truncate rounded border border-amber-200 bg-amber-50 px-1.5 py-px text-[10px] font-medium text-amber-900"
                                    >
                                      <MessageSquareWarning className="h-2.5 w-2.5 shrink-0" />
                                      <span className="truncate">{i.pendingReason}</span>
                                    </span>
                                  ) : null}
                                </div>
                              )
                            })()}
                          </TableCell>
                          <TableCell>{i.engineerName || i.engineerId || "—"}</TableCell>
                          <TableCell className="min-w-[160px] max-w-[220px] text-sm">
                            {i.assignedInstallerName || "—"}
                            {i.installerAssignedByName ? (
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                by {i.installerAssignedByName}
                                {i.installerAssignedAt
                                  ? ` · ${new Date(i.installerAssignedAt).toLocaleString()}`
                                  : ""}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell>{i.createdAt ? new Date(i.createdAt).toLocaleDateString() : "—"}</TableCell>
                          <TableCell>{i.startedAt ? new Date(i.startedAt).toLocaleDateString() : "—"}</TableCell>
                          <TableCell>{i.completedAt ? new Date(i.completedAt).toLocaleDateString() : "—"}</TableCell>
                          <TableCell className="sticky right-0 z-10 bg-card text-right shadow-[-8px_0_10px_-8px_rgba(0,0,0,0.12)]">
                            {canEditInstallation ? (
                              <Link
                                href={`/installations/${i.id}/edit`}
                                onClick={() => prefetchInstallationEditPath(i.id)}
                                className="inline-flex min-h-9 items-center text-sm underline underline-offset-4"
                              >
                                <Pencil className="mr-1 h-4 w-4" />
                                Edit
                              </Link>
                            ) : (
                              <Link
                                href={`/installations/${i.id}`}
                                onClick={() => prefetchInstallationPaths(i.id)}
                                className="inline-flex min-h-9 items-center text-sm underline underline-offset-4"
                              >
                                View
                              </Link>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
            </TabsContent>

          {/* Pagination */}
          {total > 0 && (
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                Showing <span className="font-medium">{(page - 1) * pageSize + 1}</span>–
                <span className="font-medium">{Math.min(page * pageSize, total)}</span> of{" "}
                <span className="font-medium">{loadingExactTotal ? `~${total}` : total}</span>
                {loadingExactTotal ? " (updating...)" : ""}
              </p>

              <Pagination className="justify-end">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      href="#"
                      onClick={(e) => { e.preventDefault(); setPage(Math.max(1, page - 1)) }}
                      aria-disabled={page === 1}
                      className={page === 1 ? "pointer-events-none opacity-50" : ""}
                    />
                  </PaginationItem>

                  {Array.from({ length: Math.min(totalPages, 7) }).map((_, idx) => {
                    const pageNum = idx + 1
                    return (
                      <PaginationItem key={pageNum}>
                        <PaginationLink
                          href="#"
                          isActive={pageNum === page}
                          onClick={(e) => { e.preventDefault(); setPage(pageNum) }}
                        >
                          {pageNum}
                        </PaginationLink>
                      </PaginationItem>
                    )
                  })}

                  <PaginationItem>
                    <PaginationNext
                      href="#"
                      onClick={(e) => { e.preventDefault(); setPage(Math.min(totalPages, page + 1)) }}
                      aria-disabled={page === totalPages}
                      className={page === totalPages ? "pointer-events-none opacity-50" : ""}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          )}
          </CardContent>
          {dcrDialogTarget ? (
            <DcrNumberDialog
              open={Boolean(dcrDialogTarget)}
              onOpenChange={(open) => {
                if (!open) setDcrDialogTarget(null)
              }}
              installationId={dcrDialogTarget.id}
              customerName={dcrDialogTarget.customerName}
              initialDcrNumber={dcrDialogTarget.dcrNumber}
              busy={stageActionBusyId === dcrDialogTarget.id}
              onSubmit={(dcrNumber) =>
                handleDirectStageAction(dcrDialogTarget, "dcr_completed", dcrNumber)
              }
            />
          ) : null}
          {reasonDialogTarget &&
          (reasonDialogTarget.stage === "dcr_pending" ||
            reasonDialogTarget.stage === "portal_pending" ||
            reasonDialogTarget.stage === "otp_pending") ? (
            <PendingReasonDialog
              open={Boolean(reasonDialogTarget)}
              onOpenChange={(open) => {
                if (!open) setReasonDialogTarget(null)
              }}
              stage={reasonDialogTarget.stage}
              installationId={reasonDialogTarget.id}
              customerName={reasonDialogTarget.customerName}
              initialReason={reasonDialogTarget.pendingReason}
              onSaved={() => {
                void loadCoordinatorStageKpis()
              }}
            />
          ) : null}
        </Tabs>
      </Card>
    </ListPageShell>
  )
}
