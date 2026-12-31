"use client"

import { useRef } from "react"
import Link from "next/link"
import { CheckCircle, Clock, Loader2, Pencil, Search, TrendingUp } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useInstallationWorkflowMode } from "@/lib/data/project-settings"
import { useInstallerPortfolioKpi, useInstallationsPaginated, useSurveysPaginated } from "@/lib/data/hooks"
import { useRole } from "@/contexts/role-context"
import { hasAnyPermissionFromMap } from "@/lib/rbac"
import { INSTALLATIONS_CREATE_PERMISSIONS } from "@/lib/route-permissions"
import {
  SURVEYS_INSTALLATION_FILTER_IN_PROGRESS,
  SURVEYS_INSTALLATION_FILTER_NONE,
} from "@/lib/supabase/surveys"
import { prefetchInstallationEditPath, prefetchInstallationPaths } from "@/lib/sync/warm-offline-routes"

function installationStatusLabel(survey: {
  installationId?: string
  installationStatus?: string
}): string {
  if (!survey.installationId) return "Not started"
  return survey.installationStatus?.replace(/_/g, " ") ?? "Started"
}

function formatInstallationStatus(status?: string): string {
  if (!status) return "—"
  return status.replace(/_/g, " ")
}

type KpiFilterId = "" | "pending" | "in_progress" | "completed"

function kpiFilterToInstallationStatus(filter: KpiFilterId): string {
  if (filter === "pending") return SURVEYS_INSTALLATION_FILTER_NONE
  if (filter === "in_progress") return SURVEYS_INSTALLATION_FILTER_IN_PROGRESS
  if (filter === "completed") return "completed"
  return ""
}

function kpiFilterToInstallationListStatus(filter: KpiFilterId): string {
  if (filter === "completed") return "completed"
  if (filter === "in_progress") return "in_progress"
  return ""
}

function installationStatusToKpiFilter(value: string): KpiFilterId {
  if (value === SURVEYS_INSTALLATION_FILTER_NONE) return "pending"
  if (value === SURVEYS_INSTALLATION_FILTER_IN_PROGRESS || value === "in_progress") return "in_progress"
  if (value === "completed") return "completed"
  return ""
}

function InstallerAssignedPortfolio({ installerProfileId }: { installerProfileId: string }) {
  const { role, currentUser, permissionMap } = useRole()
  const effectiveRole = currentUser?.role ?? role
  const canCreateInstallation = hasAnyPermissionFromMap(
    effectiveRole,
    INSTALLATIONS_CREATE_PERMISSIONS,
    permissionMap,
  )
  const { kpi, kpiLoading } = useInstallerPortfolioKpi()
  const {
    data: surveys,
    total,
    page,
    pageSize,
    loading,
    error,
    search,
    setSearch,
    setPage,
    installationStatusFilter,
    setInstallationStatusFilter,
  } = useSurveysPaginated({
    pageSize: 10,
    listSource: "assignment",
    fixedInstallerFilter: installerProfileId,
  })

  const assignmentKpi = kpi.surveyAssignment
  const activeKpiFilter = installationStatusToKpiFilter(installationStatusFilter)
  const unfilteredList = installationStatusFilter === "" && !search.trim()
  const kpiLooksEmpty =
    !kpiLoading &&
    (!assignmentKpi ||
      (assignmentKpi.assignedHouseholds === 0 &&
        assignmentKpi.householdsPendingWork === 0 &&
        assignmentKpi.householdsInProgress === 0 &&
        assignmentKpi.householdsCompleted === 0))
  const useListTotalFallback = unfilteredList && kpiLooksEmpty && total > 0

  const totalAssigned = useListTotalFallback
    ? total
    : (assignmentKpi?.assignedHouseholds ?? 0)
  const completedCount = assignmentKpi?.householdsCompleted ?? 0
  const inProgressCount = assignmentKpi?.householdsInProgress ?? 0
  const pendingWork = useListTotalFallback
    ? Math.max(0, total - completedCount - inProgressCount)
    : (assignmentKpi?.householdsPendingWork ?? 0)

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handleSearchChange = (value: string) => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current)
    searchTimeout.current = setTimeout(() => setSearch(value), 300)
  }

  const applyKpiFilter = (filter: KpiFilterId) => {
    setInstallationStatusFilter(kpiFilterToInstallationStatus(filter))
    setPage(1)
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const showInitialSkeleton = loading && surveys.length === 0
  const showRefreshing = loading && surveys.length > 0

  const kpiTiles = [
    {
      id: "" as const,
      label: "Total assigned",
      value: totalAssigned,
      caption: "Households assigned to you",
      icon: TrendingUp,
    },
    {
      id: "pending" as const,
      label: "Pending",
      value: pendingWork,
      caption: "Not started yet",
      icon: Clock,
    },
    {
      id: "in_progress" as const,
      label: "In progress",
      value: inProgressCount,
      caption: "Raised / awaiting completion",
      icon: Loader2,
    },
    {
      id: "completed" as const,
      label: "Completed",
      value: completedCount,
      caption: "Marked complete",
      icon: CheckCircle,
    },
  ]

  return (
    <>
      <PortfolioKpiTiles
        tiles={kpiTiles}
        activeKpiFilter={activeKpiFilter}
        kpiLoading={kpiLoading}
        onFilter={applyKpiFilter}
      />
      <PortfolioSearch defaultValue={search} onSearch={handleSearchChange} />
      <Card className="border-border bg-card shadow-sm rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg inline-flex items-center gap-2">
            Assigned households ({loading && total === 0 ? "…" : total})
            {showRefreshing ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Refreshing list" />
            ) : null}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Your assignment list. Use the KPI tiles above to filter, or search below.
          </p>
        </CardHeader>
        <CardContent>
          {error ? (
            <p className="py-10 text-center text-sm text-destructive">
              Could not load assigned households. Please refresh.
            </p>
          ) : showInitialSkeleton ? (
            <PortfolioTableSkeleton />
          ) : surveys.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No assigned households found.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[900px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Survey</TableHead>
                    <TableHead>Beneficiary</TableHead>
                    <TableHead>Service no.</TableHead>
                    <TableHead>Mobile</TableHead>
                    <TableHead>Installation</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {surveys.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-sm">{row.id}</TableCell>
                      <TableCell className="max-w-[200px] truncate">{row.beneficiaryName || "—"}</TableCell>
                      <TableCell>{row.serviceNo || "—"}</TableCell>
                      <TableCell className="tabular-nums text-sm">{row.mobile?.trim() || "—"}</TableCell>
                      <TableCell className="capitalize">{installationStatusLabel(row)}</TableCell>
                      <TableCell className="text-right">
                        {row.installationId ? (
                          <Button variant="outline" size="sm" asChild className="rounded-lg">
                            <Link
                              href={`/installations/${row.installationId}`}
                              onClick={() => prefetchInstallationPaths(row.installationId!)}
                            >View</Link>
                          </Button>
                        ) : canCreateInstallation ? (
                          <Button variant="outline" size="sm" asChild className="rounded-lg">
                            <Link href={`/installations/new?surveyId=${encodeURIComponent(row.id)}`}>
                              Start installation
                            </Link>
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">No create access</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <PortfolioPagination total={total} page={page} pageSize={pageSize} totalPages={totalPages} setPage={setPage} />
        </CardContent>
      </Card>
    </>
  )
}

function InstallerOwnInstallationsPortfolio() {
  const { role, currentUser, permissionMap } = useRole()
  const effectiveRole = currentUser?.role ?? role
  const canEditInstallation = hasAnyPermissionFromMap(
    effectiveRole,
    ["installations.edit", "update_installations"],
    permissionMap,
  )
  const {
    data: items,
    total,
    kpi,
    kpiLoading,
    loading,
    error,
    page,
    pageSize,
    search,
    statusFilter,
    setPage,
    setSearch,
    setStatusFilter,
  } = useInstallationsPaginated({ pageSize: 10 })

  const activeKpiFilter = installationStatusToKpiFilter(statusFilter)
  const pendingWork = kpi.pending + kpi.inProgress

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handleSearchChange = (value: string) => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current)
    searchTimeout.current = setTimeout(() => setSearch(value), 300)
  }

  const applyKpiFilter = (filter: KpiFilterId) => {
    setStatusFilter(kpiFilterToInstallationListStatus(filter))
    setPage(1)
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const showInitialSkeleton = loading && items.length === 0
  const showRefreshing = loading && items.length > 0

  const kpiTiles = [
    {
      id: "" as const,
      label: "My installations",
      value: kpi.total,
      caption: "Installations you performed",
      icon: TrendingUp,
    },
    {
      id: "pending" as const,
      label: "In progress",
      value: pendingWork,
      caption: "Pending or in progress",
      icon: Clock,
    },
    {
      id: "completed" as const,
      label: "Completed",
      value: kpi.completed,
      caption: "Marked complete",
      icon: CheckCircle,
    },
  ]

  return (
    <>
      <PortfolioKpiTiles
        tiles={kpiTiles}
        activeKpiFilter={activeKpiFilter}
        kpiLoading={kpiLoading}
        onFilter={applyKpiFilter}
      />
      <PortfolioSearch defaultValue={search} onSearch={handleSearchChange} />
      <Card className="border-border bg-card shadow-sm rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg inline-flex items-center gap-2">
            My installations ({loading && total === 0 ? "…" : total})
            {showRefreshing ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Refreshing list" />
            ) : null}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Installations you created. Pick a new household from New Installation when ready.
          </p>
        </CardHeader>
        <CardContent>
          {error ? (
            <p className="py-10 text-center text-sm text-destructive">
              Could not load your installations. Please refresh.
            </p>
          ) : showInitialSkeleton ? (
            <PortfolioTableSkeleton />
          ) : items.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No installations yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table className="min-w-[900px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Installation</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Survey</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-sm">{row.id}</TableCell>
                      <TableCell className="max-w-[200px] truncate">{row.customerName || "—"}</TableCell>
                      <TableCell className="font-mono text-sm">{row.surveyId || "—"}</TableCell>
                      <TableCell className="capitalize">{formatInstallationStatus(row.status)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button variant="outline" size="sm" asChild className="rounded-lg">
                            <Link
                              href={`/installations/${row.id}`}
                              onClick={() => prefetchInstallationPaths(row.id)}
                            >
                              View
                            </Link>
                          </Button>
                          {canEditInstallation &&
                          row.status !== "completed" &&
                          row.status !== "inspection_pending" ? (
                            <Button variant="outline" size="sm" asChild className="rounded-lg">
                              <Link
                                href={`/installations/${row.id}/edit`}
                                onClick={() => prefetchInstallationEditPath(row.id)}
                              >
                                <Pencil className="mr-1 h-3.5 w-3.5" />
                                Edit
                              </Link>
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <PortfolioPagination total={total} page={page} pageSize={pageSize} totalPages={totalPages} setPage={setPage} />
        </CardContent>
      </Card>
    </>
  )
}

function PortfolioKpiTiles({
  tiles,
  activeKpiFilter,
  kpiLoading,
  onFilter,
}: {
  tiles: Array<{
    id: KpiFilterId
    label: string
    value: number
    caption: string
    icon: typeof TrendingUp
  }>
  activeKpiFilter: KpiFilterId
  kpiLoading: boolean
  onFilter: (filter: KpiFilterId) => void
}) {
  return (
    <div className="mb-6 sm:mb-8 overflow-x-auto pb-2 sm:overflow-visible sm:pb-0">
      <div className={`flex min-w-max gap-4 sm:gap-6 sm:min-w-0 sm:grid sm:grid-cols-2 ${tiles.length >= 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {tiles.map((tile) => {
          const Icon = tile.icon
          const active = activeKpiFilter === tile.id
          return (
            <button
              key={tile.id || "all"}
              type="button"
              onClick={() => onFilter(tile.id)}
              aria-pressed={active}
              disabled={kpiLoading}
              className={`w-[260px] shrink-0 rounded-xl bg-gradient-dark-green p-5 text-left shadow-lg transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-80 sm:w-auto sm:shrink ${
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
  )
}

function PortfolioSearch({
  defaultValue,
  onSearch,
}: {
  defaultValue: string
  onSearch: (value: string) => void
}) {
  return (
    <Card className="mb-6 bg-card border-border shadow-sm rounded-xl">
      <CardContent className="pt-6">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by beneficiary, service number, mobile, or survey ID..."
            defaultValue={defaultValue}
            onChange={(e) => onSearch(e.target.value)}
            className="border-border bg-background pl-9 rounded-lg"
          />
        </div>
      </CardContent>
    </Card>
  )
}

function PortfolioTableSkeleton() {
  return (
    <div className="space-y-2 py-4">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-12 animate-pulse rounded bg-muted" />
      ))}
    </div>
  )
}

function PortfolioPagination({
  total,
  page,
  pageSize,
  totalPages,
  setPage,
}: {
  total: number
  page: number
  pageSize: number
  totalPages: number
  setPage: (page: number) => void
}) {
  if (total <= 0) return null
  return (
    <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">
        Showing <span className="font-medium">{(page - 1) * pageSize + 1}</span>–
        <span className="font-medium">{Math.min(page * pageSize, total)}</span> of{" "}
        <span className="font-medium">{total}</span>
      </p>
      <Pagination className="justify-end">
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious
              href="#"
              onClick={(e) => {
                e.preventDefault()
                setPage(Math.max(1, page - 1))
              }}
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
                  onClick={(e) => {
                    e.preventDefault()
                    setPage(pageNum)
                  }}
                >
                  {pageNum}
                </PaginationLink>
              </PaginationItem>
            )
          })}
          <PaginationItem>
            <PaginationNext
              href="#"
              onClick={(e) => {
                e.preventDefault()
                setPage(Math.min(totalPages, page + 1))
              }}
              aria-disabled={page === totalPages}
              className={page === totalPages ? "pointer-events-none opacity-50" : ""}
            />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  )
}

export function InstallationsInstallerPortfolio({
  installerProfileId,
}: {
  installerProfileId: string
}) {
  const { isSelfService, loading } = useInstallationWorkflowMode()

  if (loading) {
    return <PortfolioTableSkeleton />
  }

  if (isSelfService) {
    return <InstallerOwnInstallationsPortfolio />
  }

  return <InstallerAssignedPortfolio installerProfileId={installerProfileId} />
}
