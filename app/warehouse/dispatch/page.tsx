"use client"

import { useEffect, useMemo, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  Truck,
  Plus,
  Package,
  Pencil,
  Trash2,
  FileSpreadsheet,
  Lock,
  Search,
  ChevronRight,
  MapPin,
} from "lucide-react"
import Link from "next/link"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { deleteDispatch, listDispatches } from "@/lib/supabase/warehouse"
import type { MaterialDispatch } from "@/lib/store/warehouse"
import { toast } from "@/hooks/use-toast"
import { WarehouseModuleHeader } from "@/components/warehouse/warehouse-module-header"
import {
  SiteAllocationsDialog,
  type GroupedSite,
  type SectionCustodyBalance,
  type SiteDeliveryItem,
} from "@/components/warehouse/site-allocations-dialog"
import { useRole } from "@/contexts/role-context"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { cn } from "@/lib/utils"

const STATUS_STYLES: Record<string, string> = {
  dispatched: "bg-blue-100 text-blue-800",
  received: "bg-green-100 text-green-800",
  draft: "bg-gray-100 text-gray-700",
}

type SiteDeliveryRow = SiteDeliveryItem

type SiteStatusFilter = "all" | "editable" | "locked"

export default function DispatchListPage() {
  const { role } = useRole()
  const isSupervisor = role === "supervisor"
  const isVillageSupervisor = role === "village_supervisor"

  const [dispatches, setDispatches] = useState<MaterialDispatch[]>([])
  const [installerDispatches, setInstallerDispatches] = useState<MaterialDispatch[]>([])
  const [siteDeliveries, setSiteDeliveries] = useState<SiteDeliveryRow[]>([])
  const [sectionBalancesByName, setSectionBalancesByName] = useState<
    Record<string, SectionCustodyBalance[]>
  >({})
  const [loading, setLoading] = useState(true)
  const [deleteTarget, setDeleteTarget] = useState<MaterialDispatch | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  // Grouped site view state (Section Supervisor)
  const [siteSearch, setSiteSearch] = useState("")
  const [siteFilter, setSiteFilter] = useState<SiteStatusFilter>("all")
  const [activeSiteId, setActiveSiteId] = useState<string | null>(null)

  const load = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true)
    try {
      if (isSupervisor || isVillageSupervisor) {
        const headers = await buildAuthHeaders(true)
        const res = await fetch("/api/material-flow/overview", { headers, cache: "no-store" })
        const json = (await res.json()) as {
          dispatches?: Array<{
            id: string
            dcNumber: string
            dispatchTier: "store_to_section" | "section_to_village" | "village_to_installer"
            dispatchDate: string
            status: string
            sectionName?: string | null
            villageBlock?: string | null
            toUserName?: string | null
            vehicleNo?: string | null
            driverName?: string | null
            driverMobile?: string | null
            items: MaterialDispatch["items"]
            notes?: string | null
            createdAt: string
          }>
          deliveries?: SiteDeliveryRow[]
          sectionBalances?: Array<{
            sectionId: string
            sectionName: string
            balances: SectionCustodyBalance[]
          }>
          error?: string
        }
        if (!res.ok) throw new Error(json.error || "Could not load outward records")

        const balMap: Record<string, SectionCustodyBalance[]> = {}
        for (const group of json.sectionBalances ?? []) {
          balMap[group.sectionName] = group.balances ?? []
        }
        setSectionBalancesByName(balMap)

        if (isVillageSupervisor) {
          // Block / Village Supervisor outward = site-mapped deliveries + stock issued directly to installers (Hybrid)
          setSiteDeliveries(json.deliveries ?? [])
          const issuedToInst: MaterialDispatch[] = (json.dispatches ?? [])
            .filter((d) => d.dispatchTier === "village_to_installer")
            .map((d) => ({
              id: d.id,
              dcNumber: d.dcNumber,
              dispatchDate: d.dispatchDate,
              status: d.status as MaterialDispatch["status"],
              fromLocation: d.villageBlock ? `Block: ${d.villageBlock}` : undefined,
              toLocation: d.toUserName ?? undefined,
              vehicleNo: d.vehicleNo ?? undefined,
              driverName: d.driverName ?? undefined,
              driverMobile: d.driverMobile ?? undefined,
              items: d.items ?? [],
              notes: d.notes ?? undefined,
              createdAt: d.createdAt,
            }))
          setInstallerDispatches(issuedToInst)
          setDispatches([])
        } else {
          // Section Supervisor outward = ONLY dispatches sent from their section to created blocks
          const outgoing: MaterialDispatch[] = (json.dispatches ?? [])
            .filter((d) => d.dispatchTier === "section_to_village")
            .map((d) => ({
              id: d.id,
              dcNumber: d.dcNumber,
              dispatchDate: d.dispatchDate,
              status: d.status as MaterialDispatch["status"],
              fromLocation: d.sectionName ? `Section: ${d.sectionName}` : undefined,
              toLocation: d.villageBlock
                ? `Block: ${d.villageBlock}`
                : d.toUserName ?? undefined,
              vehicleNo: d.vehicleNo ?? undefined,
              driverName: d.driverName ?? undefined,
              driverMobile: d.driverMobile ?? undefined,
              items: d.items ?? [],
              notes: d.notes ?? undefined,
              createdAt: d.createdAt,
            }))
          setDispatches(outgoing)
          setSiteDeliveries(json.deliveries ?? [])
          setInstallerDispatches([])
        }
      } else {
        const all = await listDispatches()
        const centralOnly = all.filter((d) => {
          const from = String(d.fromLocation ?? "").trim().toUpperCase()
          const to = String(d.toLocation ?? "").trim().toUpperCase()
          return (
            !from.startsWith("SECTION:") &&
            !from.startsWith("VILLAGE:") &&
            !to.startsWith("INSTALLER:")
          )
        })
        setDispatches(centralOnly)
        setSiteDeliveries([])
        setInstallerDispatches([])
      }
    } catch (err) {
      toast({
        title: "Could not load outward records",
        description: err instanceof Error ? err.message : "Please refresh.",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSupervisor, isVillageSupervisor])

  const onDeleteConfirm = async () => {
    if (!deleteTarget) return
    setIsDeleting(true)
    try {
      await deleteDispatch(deleteTarget.id)
      toast({ title: "Dispatch removed", description: `${deleteTarget.dcNumber} deleted.` })
      setDeleteTarget(null)
      void load()
    } catch (e) {
      toast({
        title: "Could not delete",
        description: e instanceof Error ? e.message : "Try again.",
        variant: "destructive",
      })
    } finally {
      setIsDeleting(false)
    }
  }

  // Group active (non-returned) deliveries by site so each house appears once
  const groupedSites = useMemo<GroupedSite[]>(() => {
    const map = new Map<string, GroupedSite>()
    for (const row of siteDeliveries) {
      if (row.status === "returned") continue
      const key = row.locationId || row.serviceNo || row.id
      const existing = map.get(key)
      const qty = Number(row.qty) || 0
      const hasSerial = (row.serialNos?.length ?? 0) > 0
      const completed = Boolean(row.installationCompleted || row.status === "installed")
      if (!existing) {
        map.set(key, {
          locationId: key,
          beneficiaryName: row.beneficiaryName ?? "—",
          serviceNo: row.serviceNo ?? "",
          villageName: row.villageName ?? "",
          sectionName: row.sectionName ?? "",
          installationCompleted: completed,
          installationStatus: row.installationStatus ?? null,
          items: [row],
          totalQty: qty,
          serializedCount: hasSerial ? 1 : 0,
          latestCreatedAt: row.createdAt,
        })
      } else {
        existing.items.push(row)
        existing.totalQty += qty
        if (hasSerial) existing.serializedCount += 1
        if (completed) existing.installationCompleted = true
        if (!existing.installationStatus && row.installationStatus) {
          existing.installationStatus = row.installationStatus
        }
        if (row.createdAt > existing.latestCreatedAt) {
          existing.latestCreatedAt = row.createdAt
        }
      }
    }
    return [...map.values()]
      .map((site) => ({
        ...site,
        items: [...site.items].sort((a, b) => {
          const aSer = (a.serialNos?.length ?? 0) > 0 ? 0 : 1
          const bSer = (b.serialNos?.length ?? 0) > 0 ? 0 : 1
          if (aSer !== bSer) return aSer - bSer
          return a.materialName.localeCompare(b.materialName)
        }),
      }))
      .sort((a, b) => b.latestCreatedAt.localeCompare(a.latestCreatedAt))
  }, [siteDeliveries])

  const filteredGroupedSites = useMemo(() => {
    const q = siteSearch.trim().toLowerCase()
    return groupedSites.filter((s) => {
      if (siteFilter === "editable" && s.installationCompleted) return false
      if (siteFilter === "locked" && !s.installationCompleted) return false
      if (!q) return true
      if (s.beneficiaryName.toLowerCase().includes(q)) return true
      if (s.serviceNo.toLowerCase().includes(q)) return true
      if (s.villageName.toLowerCase().includes(q)) return true
      if (
        s.items.some(
          (it) =>
            it.materialName.toLowerCase().includes(q) ||
            it.serialNos.some((sn) => sn.toLowerCase().includes(q)),
        )
      ) {
        return true
      }
      return false
    })
  }, [groupedSites, siteFilter, siteSearch])

  const activeSite = useMemo(
    () => (activeSiteId ? groupedSites.find((s) => s.locationId === activeSiteId) ?? null : null),
    [activeSiteId, groupedSites],
  )

  const editableSiteCount = useMemo(
    () => groupedSites.filter((s) => !s.installationCompleted).length,
    [groupedSites],
  )
  const lockedSiteCount = groupedSites.length - editableSiteCount

  const activeSiteBalances = useMemo(() => {
    if (!activeSite) return []
    if (activeSite.sectionName && sectionBalancesByName[activeSite.sectionName]) {
      return sectionBalancesByName[activeSite.sectionName]
    }
    const firstKey = Object.keys(sectionBalancesByName)[0]
    return firstKey ? sectionBalancesByName[firstKey] : []
  }, [activeSite, sectionBalancesByName])

  const headerTitle = isVillageSupervisor
    ? "Site Material Allocations (Read-only)"
    : isSupervisor
      ? "Outward · Site Material Mapping"
      : "DC · Material Dispatch"

  const headerDescription = isVillageSupervisor
    ? "Panels, inverters, and quantities mapped to your block's houses by the Section Supervisor"
    : isSupervisor
      ? "Map received stock directly to sites — upload Excel or map manually"
      : "Dispatch from central warehouse to sections or destinations"

  const primaryActionLabel = isSupervisor ? "Upload Excel Mapping" : "New Dispatch"

  return (
    <div className="w-full px-4 py-6 sm:px-6 sm:py-8 lg:px-8 pb-10">
      <WarehouseModuleHeader
        title={headerTitle}
        description={headerDescription}
        icon={Truck}
        actions={
          isVillageSupervisor ? null : isSupervisor ? (
            <div className="flex flex-wrap gap-2">
              <Link href="/warehouse/dispatch/excel">
                <Button className="rounded-xl bg-gradient-primary-button text-white hover:opacity-90">
                  <FileSpreadsheet className="mr-2 h-4 w-4" />
                  {primaryActionLabel}
                </Button>
              </Link>
              <Link href="/warehouse/dispatch/new">
                <Button variant="outline" className="rounded-xl">
                  <Plus className="mr-2 h-4 w-4" />
                  Manual Mapping
                </Button>
              </Link>
            </div>
          ) : (
            <Link href="/warehouse/dispatch/new">
              <Button className="rounded-xl bg-gradient-primary-button text-white hover:opacity-90">
                <Plus className="mr-2 h-4 w-4" />
                {primaryActionLabel}
              </Button>
            </Link>
          )
        }
      />

      {isSupervisor ? (
        <>
          <Card className="gap-0 overflow-hidden border-border bg-card py-0 shadow-sm rounded-xl">
            <CardHeader className="gap-3 border-b border-border bg-muted/20 px-4 py-4 sm:px-6">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <CardTitle className="text-lg">
                    Allocated Sites {!loading && `(${groupedSites.length})`}
                  </CardTitle>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    Click any site to view all mapped materials, add items, adjust quantities, or remove items (locked once installation is completed).
                  </p>
                </div>
                {groupedSites.length > 0 ? (
                  <div className="relative w-full lg:w-80">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={siteSearch}
                      onChange={(e) => setSiteSearch(e.target.value)}
                      placeholder="Search site, service no, village, serial..."
                      className="h-9 rounded-lg bg-background pl-9 text-sm"
                    />
                  </div>
                ) : null}
              </div>

              {!loading && groupedSites.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: "all", label: "All Sites", count: groupedSites.length },
                      { id: "editable", label: "Editable", count: editableSiteCount },
                      { id: "locked", label: "Installed · Locked", count: lockedSiteCount },
                    ] as const
                  ).map((tab) => {
                    const active = siteFilter === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSiteFilter(tab.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                          active
                            ? "border-transparent bg-primary text-primary-foreground"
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
            <CardContent className="p-0 overflow-x-auto">
              {loading ? (
                <div className="space-y-3 p-6">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="h-14 animate-pulse rounded-lg bg-muted" />
                  ))}
                </div>
              ) : groupedSites.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
                  <div className="rounded-full bg-muted p-4 mb-4">
                    <Package className="h-10 w-10 text-muted-foreground" />
                  </div>
                  <p className="text-base font-medium text-foreground mb-1">No site materials mapped yet</p>
                  <p className="text-sm text-muted-foreground">
                    Use <strong>Upload Excel Mapping</strong> or <strong>Manual Mapping</strong> above to assign your received inward stock to sites.
                  </p>
                </div>
              ) : filteredGroupedSites.length === 0 ? (
                <div className="py-12 px-4 text-center text-sm text-muted-foreground">
                  No sites match your search or filter.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableHead>Site / Service No</TableHead>
                      <TableHead>Village</TableHead>
                      <TableHead className="text-center">Materials</TableHead>
                      <TableHead className="text-right">Total Qty</TableHead>
                      <TableHead>Key Serials</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredGroupedSites.map((site) => {
                      const serialPreview = site.items.flatMap((it) => it.serialNos ?? [])
                      const visibleSerials = serialPreview.slice(0, 3)
                      const extraSerials = serialPreview.length - visibleSerials.length
                      return (
                        <TableRow
                          key={site.locationId}
                          className="cursor-pointer transition-colors hover:bg-muted/40"
                          onClick={() => setActiveSiteId(site.locationId)}
                        >
                          <TableCell>
                            <div className="font-semibold text-sm text-foreground">{site.beneficiaryName}</div>
                            <div className="font-mono text-xs text-muted-foreground">
                              {site.serviceNo || site.locationId}
                            </div>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5 text-primary/70 shrink-0" />
                              {site.villageName || "—"}
                            </span>
                          </TableCell>
                          <TableCell className="text-center">
                            <Badge variant="secondary" className="rounded-md font-medium tabular-nums">
                              {site.items.length} {site.items.length === 1 ? "item" : "items"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right text-sm font-semibold tabular-nums">
                            {site.totalQty}
                          </TableCell>
                          <TableCell>
                            {visibleSerials.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {visibleSerials.map((sn, i) => (
                                  <span
                                    key={`${sn}-${i}`}
                                    className="rounded border border-border/70 bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-foreground/85"
                                  >
                                    {sn}
                                  </span>
                                ))}
                                {extraSerials > 0 ? (
                                  <span className="text-[11px] font-medium text-muted-foreground">
                                    +{extraSerials} more
                                  </span>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">Qty only</span>
                            )}
                          </TableCell>
                          <TableCell>
                            {site.installationCompleted ? (
                              <Badge
                                variant="outline"
                                className="rounded-full border-emerald-200 bg-emerald-50 text-emerald-700"
                              >
                                <Lock className="mr-1 h-3 w-3" />
                                Installed
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="rounded-full border-blue-200 bg-blue-50 text-blue-700"
                              >
                                Allocated
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant={site.installationCompleted ? "outline" : "default"}
                              size="sm"
                              className={cn(
                                "rounded-lg",
                                !site.installationCompleted &&
                                  "bg-gradient-primary-button text-white hover:opacity-90",
                              )}
                              onClick={(ev) => {
                                ev.stopPropagation()
                                setActiveSiteId(site.locationId)
                              }}
                            >
                              {site.installationCompleted ? "View" : "View / Edit"}
                              <ChevronRight className="ml-1 h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <SiteAllocationsDialog
            open={Boolean(activeSite)}
            onOpenChange={(open) => {
              if (!open) setActiveSiteId(null)
            }}
            site={activeSite}
            balances={activeSiteBalances}
            canEdit={isSupervisor}
            onChanged={() => load({ silent: true })}
          />
        </>
      ) : isVillageSupervisor ? (
        <div className="space-y-6">
        {installerDispatches.length > 0 ? (
        <Card className="border-border bg-card shadow-sm rounded-xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">
              Issued Stock to Installers ({installerDispatches.length})
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Legacy bulk/kit stock issued to installers — they select exact serials when raising an installation.
            </p>
          </CardHeader>
          <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>DC No</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Installer</TableHead>
                      <TableHead>Materials &amp; Serial Numbers</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {installerDispatches.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-mono text-xs font-medium">{d.dcNumber}</TableCell>
                        <TableCell className="text-xs">
                          {d.dispatchDate
                            ? new Date(d.dispatchDate).toLocaleDateString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })
                            : "—"}
                        </TableCell>
                        <TableCell className="text-sm font-medium">{d.toLocation || "—"}</TableCell>
                        <TableCell className="text-xs">
                          {(d.items ?? []).map((it, idx) => (
                            <div key={idx}>
                              <strong>{it.name}</strong> × {it.qty}
                              {it.serialNos?.length ? (
                                <span className="text-muted-foreground font-mono"> [{it.serialNos.join(", ")}]</span>
                              ) : null}
                            </div>
                          ))}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
          </CardContent>
        </Card>
        ) : null}

        <Card className="border-border bg-card shadow-sm rounded-xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">
              Mapped Site Deliveries {!loading && `(${siteDeliveries.length})`}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Panels, inverters, and quantities mapped to your block&apos;s houses by the Section Supervisor.
            </p>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
                ))}
              </div>
            ) : siteDeliveries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <div className="rounded-full bg-muted p-4 mb-4">
                  <Package className="h-10 w-10 text-muted-foreground" />
                </div>
                <p className="text-base font-medium text-foreground mb-1">No materials mapped to your block&apos;s houses yet</p>
                <p className="text-sm text-muted-foreground">
                  Once your Section Supervisor uploads the Excel outward mapping, assigned panel and inverter serials will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Location / Service No</TableHead>
                      <TableHead>Village</TableHead>
                      <TableHead>Material</TableHead>
                      <TableHead>Qty</TableHead>
                      <TableHead>Serial Numbers</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {siteDeliveries.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>
                          <div className="font-medium text-sm">{row.beneficiaryName ?? "—"}</div>
                          <div className="font-mono text-xs text-muted-foreground">{row.serviceNo ?? "—"}</div>
                        </TableCell>
                        <TableCell className="text-sm">{row.villageName ?? "—"}</TableCell>
                        <TableCell className="text-sm font-medium">{row.materialName}</TableCell>
                        <TableCell className="text-sm">
                          {row.qty} {row.unit ?? "Nos"}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {(row.serialNos ?? []).join(", ") || "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant={row.status === "installed" ? "default" : "secondary"}>
                            {row.status}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
        </div>
      ) : (
        <Card className="border-border bg-card shadow-sm rounded-xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">
              {isSupervisor ? "Outward Dispatches to Blocks" : "Dispatch Challans"}{" "}
              {!loading && `(${dispatches.length})`}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {isSupervisor
                ? "Only dispatches sent from your section to created blocks"
                : "All delivery challans from central warehouse"}
            </p>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
                ))}
              </div>
            ) : dispatches.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="rounded-full bg-muted p-4 mb-4">
                  <Package className="h-10 w-10 text-muted-foreground" />
                </div>
                <p className="text-base font-medium text-foreground mb-1">No dispatches yet</p>
                <p className="text-sm text-muted-foreground mb-6">
                  Create the first dispatch to start tracking material movement.
                </p>
                <Link href="/warehouse/dispatch/new">
                  <Button className="bg-gradient-primary-button text-white hover:opacity-90 rounded-xl">
                    <Plus className="mr-2 h-4 w-4" />
                    Create First Dispatch
                  </Button>
                </Link>
              </div>
            ) : (
              <Table className="min-w-[980px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="sticky left-0 z-20 bg-card shadow-[8px_0_10px_-8px_rgba(0,0,0,0.18)]">DC No</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>To</TableHead>
                    <TableHead>Vehicle No</TableHead>
                    <TableHead>Driver</TableHead>
                    <TableHead className="text-center">Items</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="sticky right-0 z-20 bg-card text-right shadow-[-8px_0_10px_-8px_rgba(0,0,0,0.18)]">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dispatches.map((d) => (
                    <TableRow key={d.id} className="hover:bg-muted/40">
                      <TableCell className="sticky left-0 z-10 bg-card font-medium shadow-[8px_0_10px_-8px_rgba(0,0,0,0.12)]">
                        <Link
                          href={`/warehouse/dispatch/${d.id}`}
                          className="underline underline-offset-4 hover:text-green-700"
                        >
                          {d.dcNumber}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {d.dispatchDate
                          ? new Date(d.dispatchDate).toLocaleDateString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            })
                          : "—"}
                      </TableCell>
                      <TableCell className="text-sm">
                        {d.toLocation
                          ? d.toLocation.replace(/^(SECTION|VILLAGE):/i, "").trim()
                          : "—"}
                      </TableCell>
                      <TableCell>{d.vehicleNo || "—"}</TableCell>
                      <TableCell>{d.driverName || "—"}</TableCell>
                      <TableCell className="text-center">{d.items.length}</TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${
                            STATUS_STYLES[d.status] ?? "bg-gray-100 text-gray-700"
                          }`}
                        >
                          {d.status}
                        </span>
                      </TableCell>
                      <TableCell className="sticky right-0 z-10 bg-card text-right shadow-[-8px_0_10px_-8px_rgba(0,0,0,0.12)]">
                        <div className="flex items-center justify-end gap-1">
                          <Link href={`/warehouse/dispatch/${d.id}/edit`}>
                            <Button variant="ghost" size="sm" className="min-h-9">
                              <Pencil className="mr-1.5 h-4 w-4" />
                              Edit
                            </Button>
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-9 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setDeleteTarget(d)}
                            disabled={isDeleting}
                          >
                            <Trash2 className="mr-1.5 h-4 w-4" />
                            Remove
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
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove dispatch challan?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget ? (
                <>
                  This deletes <span className="font-medium">{deleteTarget.dcNumber}</span>. Stock views will treat these
                  quantities as never dispatched. You cannot delete if a receipt or household delivery still references
                  this DC.
                </>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isDeleting}
              onClick={(e) => {
                e.preventDefault()
                void onDeleteConfirm()
              }}
            >
              {isDeleting ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
