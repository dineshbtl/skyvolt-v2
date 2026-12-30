"use client"

import { Fragment, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Download,
  Inbox,
  MapPin,
  Package,
  RefreshCw,
  Search,
  Truck,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { WarehouseModuleHeader } from "@/components/warehouse/warehouse-module-header"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"
import { cn } from "@/lib/utils"

type CustodyBalance = {
  materialName: string
  unit: string
  receivedQty: number
  outQty: number
  availableQty: number
  receivedSerials: string[]
  outSerials: string[]
  availableSerials: string[]
}

type SectionBalanceGroup = {
  sectionId: string
  sectionName: string
  balances: CustodyBalance[]
}

type DispatchRecord = {
  id: string
  dcNumber: string
  dispatchTier: "store_to_section" | "section_to_village" | "village_to_installer"
  dispatchDate: string
  status: string
  sectionName?: string | null
  toUserName?: string | null
  dispatchedByName?: string | null
  items: Array<{ name: string; qty: number; unit?: string; serialNos?: string[] }>
}

type StockRow = CustodyBalance & {
  sectionName: string
  dcSources: Array<{
    dcId: string
    dcNumber: string
    dispatchDate: string
    status: string
    qty: number
    serialNos: string[]
  }>
  pendingQty: number
}

type StockFilter = "all" | "in_stock" | "exhausted" | "serialized"

function formatDate(value: string | undefined): string {
  if (!value) return "—"
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

function normMat(name: string): string {
  return name.trim().toLowerCase()
}

export function SupervisorStockReport() {
  const { role } = useRole()
  const isVillageSupervisor = role === "village_supervisor"

  const [sectionBalances, setSectionBalances] = useState<SectionBalanceGroup[]>([])
  const [villageBalances, setVillageBalances] = useState<CustodyBalance[]>([])
  const [dispatches, setDispatches] = useState<DispatchRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [selectedSection, setSelectedSection] = useState<string>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [stockFilter, setStockFilter] = useState<StockFilter>("all")
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())

  const loadReport = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/overview", { headers, cache: "no-store" })
      const json = (await res.json()) as {
        dispatches?: DispatchRecord[]
        sectionBalances?: SectionBalanceGroup[]
        villageBalances?: CustodyBalance[]
        error?: string
      }
      if (!res.ok) {
        setError(json.error || `Could not load stock report (HTTP ${res.status})`)
        return
      }
      setDispatches(json.dispatches ?? [])
      setSectionBalances(json.sectionBalances ?? [])
      setVillageBalances(json.villageBalances ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load stock report")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadReport()
  }, [loadReport])

  const relevantDispatches = useMemo(() => {
    const targetTier = isVillageSupervisor ? "section_to_village" : "store_to_section"
    return dispatches.filter((d) => d.dispatchTier === targetTier)
  }, [dispatches, isVillageSupervisor])

  const sectionNames = useMemo(() => {
    const names = new Set<string>()
    for (const s of sectionBalances) names.add(s.sectionName)
    for (const d of relevantDispatches) {
      if (d.sectionName) names.add(d.sectionName)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [sectionBalances, relevantDispatches])

  const scopedDispatches = useMemo(() => {
    if (isVillageSupervisor || selectedSection === "all") return relevantDispatches
    return relevantDispatches.filter((d) => d.sectionName === selectedSection)
  }, [isVillageSupervisor, relevantDispatches, selectedSection])

  const receivedDispatches = useMemo(
    () => scopedDispatches.filter((d) => d.status === "received"),
    [scopedDispatches],
  )
  const pendingDispatches = useMemo(
    () => scopedDispatches.filter((d) => d.status !== "received"),
    [scopedDispatches],
  )

  // Map dispatch contributions per (section, normalized material name)
  const dcBreakdownMap = useMemo(() => {
    const map = new Map<
      string,
      {
        sources: StockRow["dcSources"]
        pendingQty: number
      }
    >()
    for (const d of scopedDispatches) {
      const secKey = isVillageSupervisor ? "__village__" : (d.sectionName ?? "Unassigned")
      for (const it of d.items ?? []) {
        const matKey = `${secKey}::${normMat(it.name)}`
        const existing = map.get(matKey) ?? { sources: [], pendingQty: 0 }
        const qty = Number(it.qty) || 0
        existing.sources.push({
          dcId: d.id,
          dcNumber: d.dcNumber,
          dispatchDate: d.dispatchDate,
          status: d.status,
          qty,
          serialNos: it.serialNos ?? [],
        })
        if (d.status !== "received") {
          existing.pendingQty += qty
        }
        map.set(matKey, existing)
      }
    }
    return map
  }, [isVillageSupervisor, scopedDispatches])

  const rows: StockRow[] = useMemo(() => {
    const out: StockRow[] = []
    if (isVillageSupervisor) {
      for (const b of villageBalances) {
        const info = dcBreakdownMap.get(`__village__::${normMat(b.materialName)}`)
        out.push({
          ...b,
          sectionName: "My Block",
          dcSources: info?.sources ?? [],
          pendingQty: info?.pendingQty ?? 0,
        })
      }
      return out.sort((a, b) => a.materialName.localeCompare(b.materialName))
    }

    const groups =
      selectedSection === "all"
        ? sectionBalances
        : sectionBalances.filter((s) => s.sectionName === selectedSection)

    for (const sec of groups) {
      for (const b of sec.balances) {
        const info = dcBreakdownMap.get(`${sec.sectionName}::${normMat(b.materialName)}`)
        out.push({
          ...b,
          sectionName: sec.sectionName,
          dcSources: info?.sources ?? [],
          pendingQty: info?.pendingQty ?? 0,
        })
      }
    }
    return out.sort(
      (a, b) =>
        a.sectionName.localeCompare(b.sectionName) || a.materialName.localeCompare(b.materialName),
    )
  }, [dcBreakdownMap, isVillageSupervisor, sectionBalances, selectedSection, villageBalances])

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return rows.filter((r) => {
      if (stockFilter === "in_stock" && r.availableQty <= 0) return false
      if (stockFilter === "exhausted" && r.availableQty > 0) return false
      if (stockFilter === "serialized" && r.receivedSerials.length === 0 && r.availableSerials.length === 0) {
        return false
      }
      if (!q) return true
      if (r.materialName.toLowerCase().includes(q)) return true
      if (r.sectionName.toLowerCase().includes(q)) return true
      if (r.availableSerials.some((s) => s.toLowerCase().includes(q))) return true
      if (r.outSerials.some((s) => s.toLowerCase().includes(q))) return true
      if (r.dcSources.some((dc) => dc.dcNumber.toLowerCase().includes(q))) return true
      return false
    })
  }, [rows, searchQuery, stockFilter])

  const totals = useMemo(() => {
    let receivedQty = 0
    let outQty = 0
    let availableQty = 0
    let inStockCount = 0
    let exhaustedCount = 0
    let serializedCount = 0
    for (const r of rows) {
      receivedQty += Number(r.receivedQty) || 0
      outQty += Number(r.outQty) || 0
      availableQty += Number(r.availableQty) || 0
      if (r.availableQty > 0) inStockCount += 1
      else exhaustedCount += 1
      if (r.receivedSerials.length > 0 || r.availableSerials.length > 0) serializedCount += 1
    }
    return {
      receivedQty,
      outQty,
      availableQty,
      inStockCount,
      exhaustedCount,
      serializedCount,
    }
  }, [rows])

  const toggleRow = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function exportCsv() {
    const d = new Date()
    const exportDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const lines = [
      ["Section", "Material", "Unit", "Received Qty", "Outward Qty", "Available Qty", "Pending DC Qty", "Received DCs", "Available Serials", "Used Serials"].join(","),
      ...filteredRows.map((r) =>
        [
          esc(r.sectionName),
          esc(r.materialName),
          esc(r.unit),
          String(r.receivedQty),
          String(r.outQty),
          String(r.availableQty),
          String(r.pendingQty),
          esc(
            r.dcSources
              .filter((s) => s.status === "received")
              .map((s) => `${s.dcNumber} (${s.qty})`)
              .join("; "),
          ),
          esc(r.availableSerials.join("; ")),
          esc(r.outSerials.join("; ")),
        ].join(","),
      ),
    ]
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `my_stock_report_${exportDate}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const showSectionColumn = !isVillageSupervisor && sectionNames.length > 1

  return (
    <div className="w-full px-4 py-6 sm:px-6 sm:py-8 lg:px-8 pb-10 font-sans space-y-6">
      <WarehouseModuleHeader
        title="My Stock Report"
        description={
          isVillageSupervisor
            ? "Combined material balance received from your Section Supervisor across all dispatches"
            : "Combined material balance across all received dispatches from the Store Manager"
        }
        icon={ClipboardList}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {!isVillageSupervisor && sectionNames.length > 1 ? (
              <Select value={selectedSection} onValueChange={setSelectedSection}>
                <SelectTrigger className="h-9 w-48 rounded-lg bg-background">
                  <SelectValue placeholder="All sections" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Sections ({sectionNames.length})</SelectItem>
                  {sectionNames.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Button variant="outline" size="sm" className="rounded-lg bg-background" onClick={() => void loadReport()} disabled={loading}>
              <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} />
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="rounded-lg bg-background"
              disabled={loading || filteredRows.length === 0}
              onClick={exportCsv}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export CSV
            </Button>
            <Button asChild size="sm" className="rounded-lg bg-gradient-primary-button text-white hover:opacity-90">
              <Link href="/warehouse/inward">
                <Inbox className="mr-1.5 h-3.5 w-3.5" />
                Incoming Dispatches
              </Link>
            </Button>
          </div>
        }
      />

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
        <Card className="gap-1.5 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Total Received</span>
            <div className="rounded-lg bg-blue-50 p-1.5 text-blue-600">
              <ArrowDownToLine className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl font-bold tabular-nums text-foreground">
            {loading ? "—" : totals.receivedQty}
          </div>
          <p className="text-xs text-muted-foreground">
            Across {receivedDispatches.length} received {receivedDispatches.length === 1 ? "DC" : "DCs"}
          </p>
        </Card>

        <Card className="gap-1.5 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Outward / Mapped</span>
            <div className="rounded-lg bg-indigo-50 p-1.5 text-indigo-600">
              <ArrowUpFromLine className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl font-bold tabular-nums text-foreground">
            {loading ? "—" : totals.outQty}
          </div>
          <p className="text-xs text-muted-foreground">
            Dispatched or mapped to sites
          </p>
        </Card>

        <Card className="gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-emerald-800">Available In Hand</span>
            <div className="rounded-lg bg-emerald-100 p-1.5 text-emerald-700">
              <Package className="h-4 w-4" />
            </div>
          </div>
          <div className="text-2xl font-bold tabular-nums text-emerald-800">
            {loading ? "—" : totals.availableQty}
          </div>
          <p className="text-xs text-emerald-700/80">
            {totals.inStockCount} {totals.inStockCount === 1 ? "material" : "materials"} available
          </p>
        </Card>

        <Link href="/warehouse/inward" className="block">
          <Card
            className={cn(
              "h-full gap-1.5 rounded-xl border p-4 shadow-sm transition-shadow hover:shadow-md",
              pendingDispatches.length > 0
                ? "border-amber-200 bg-amber-50/40"
                : "border-border bg-card",
            )}
          >
            <div className="flex items-center justify-between">
              <span
                className={cn(
                  "text-xs font-medium",
                  pendingDispatches.length > 0 ? "text-amber-800" : "text-muted-foreground",
                )}
              >
                Pending DCs
              </span>
              <div
                className={cn(
                  "rounded-lg p-1.5",
                  pendingDispatches.length > 0
                    ? "bg-amber-100 text-amber-700"
                    : "bg-muted text-muted-foreground",
                )}
              >
                <Clock className="h-4 w-4" />
              </div>
            </div>
            <div
              className={cn(
                "text-2xl font-bold tabular-nums",
                pendingDispatches.length > 0 ? "text-amber-800" : "text-foreground",
              )}
            >
              {loading ? "—" : pendingDispatches.length}
            </div>
            <p
              className={cn(
                "flex items-center gap-1 text-xs",
                pendingDispatches.length > 0 ? "text-amber-700 font-medium" : "text-muted-foreground",
              )}
            >
              {pendingDispatches.length > 0 ? (
                <>
                  Mark received in Inward <ArrowRight className="h-3 w-3" />
                </>
              ) : (
                "All dispatches received"
              )}
            </p>
          </Card>
        </Link>
      </div>

      {/* Main Material Balance Table */}
      <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-sm">
        <CardHeader className="gap-3 border-b border-border bg-muted/20 px-4 py-4 sm:px-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <CardTitle className="text-base font-semibold">Material Balance Summary</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Click any material row to view its serial numbers and contributing Delivery Challans (DCs).
              </CardDescription>
            </div>
            <div className="relative w-full lg:w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search material, serial no, or DC..."
                className="h-9 rounded-lg bg-background pl-9 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "all", label: "All Materials", count: rows.length },
                { id: "in_stock", label: "In Hand", count: totals.inStockCount },
                { id: "exhausted", label: "Fully Used", count: totals.exhaustedCount },
                { id: "serialized", label: "Serialized Only", count: totals.serializedCount },
              ] as const
            ).map((tab) => {
              const active = stockFilter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStockFilter(tab.id)}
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
        </CardHeader>

        <CardContent className="p-0 overflow-x-auto">
          {loading ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-11 animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          ) : error ? (
            <div className="m-6 flex flex-col items-center justify-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-8 text-center">
              <AlertCircle className="h-6 w-6 text-destructive" />
              <p className="text-sm font-medium text-destructive">{error}</p>
              <Button variant="outline" size="sm" onClick={() => void loadReport()}>
                Try Again
              </Button>
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-14 text-center">
              <div className="rounded-full bg-muted p-3">
                <Package className="h-7 w-7 text-muted-foreground" />
              </div>
              <p className="text-sm font-medium text-foreground">
                {rows.length === 0
                  ? "No received stock yet"
                  : "No materials match your search or filter"}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {rows.length === 0
                  ? pendingDispatches.length > 0
                    ? `You have ${pendingDispatches.length} pending ${pendingDispatches.length === 1 ? "dispatch" : "dispatches"} waiting in Material Inward. Mark them received to see your combined stock here.`
                    : "Once dispatches from the Store Manager are marked as received, your material balances and serials will appear here."
                  : "Try clearing the search box or switching the filter tab."}
              </p>
              {rows.length === 0 && pendingDispatches.length > 0 ? (
                <Button asChild size="sm" className="mt-2 bg-gradient-primary-button text-white hover:opacity-90">
                  <Link href="/warehouse/inward">
                    Go to Material Inward
                    <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead className="w-9" />
                  <TableHead>Material</TableHead>
                  {showSectionColumn ? <TableHead>Section</TableHead> : null}
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Outward</TableHead>
                  <TableHead className="text-right">Available</TableHead>
                  <TableHead className="text-center">DCs</TableHead>
                  <TableHead className="text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRows.map((row) => {
                  const rowKey = `${row.sectionName}::${row.materialName}`
                  const isOpen = expandedKeys.has(rowKey)
                  const receivedDcCount = row.dcSources.filter((s) => s.status === "received").length
                  const colSpan = showSectionColumn ? 8 : 7
                  return (
                    <Fragment key={rowKey}>
                      <TableRow
                        className="cursor-pointer transition-colors hover:bg-muted/40"
                        onClick={() => toggleRow(rowKey)}
                      >
                        <TableCell className="pr-0 text-muted-foreground">
                          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </TableCell>
                        <TableCell>
                          <div className="font-semibold text-sm text-foreground">{row.materialName}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <span>{row.unit}</span>
                            {row.availableSerials.length > 0 ? (
                              <span className="rounded bg-primary/10 px-1.5 py-px text-[11px] font-medium text-primary">
                                {row.availableSerials.length} serials in hand
                              </span>
                            ) : null}
                            {row.pendingQty > 0 ? (
                              <span className="rounded bg-amber-100 px-1.5 py-px text-[11px] font-medium text-amber-800">
                                +{row.pendingQty} pending DC
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        {showSectionColumn ? (
                          <TableCell className="text-sm text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5 text-primary/70" />
                              {row.sectionName}
                            </span>
                          </TableCell>
                        ) : null}
                        <TableCell className="text-right tabular-nums text-sm font-medium">
                          {row.receivedQty}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-sm text-muted-foreground">
                          {row.outQty}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-sm font-bold text-emerald-700">
                          {row.availableQty}
                        </TableCell>
                        <TableCell className="text-center tabular-nums text-xs text-muted-foreground">
                          {receivedDcCount}
                        </TableCell>
                        <TableCell className="text-right">
                          {row.availableQty > 0 ? (
                            <Badge
                              variant="outline"
                              className="rounded-full border-emerald-200 bg-emerald-50 text-emerald-700"
                            >
                              In Stock
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="rounded-full">
                              Fully Used
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>

                      {isOpen ? (
                        <TableRow className="bg-muted/20 hover:bg-muted/20">
                          <TableCell colSpan={colSpan} className="p-4 sm:px-6">
                            <div className="grid gap-4 lg:grid-cols-2">
                              {/* Serial numbers breakdown */}
                              <div className="space-y-3 rounded-lg border border-border bg-card p-3.5">
                                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                  Serial Numbers
                                </div>
                                {row.availableSerials.length === 0 && row.outSerials.length === 0 ? (
                                  <p className="text-xs text-muted-foreground">
                                    Non-serialized (quantity-only) material.
                                  </p>
                                ) : (
                                  <>
                                    <div>
                                      <p className="mb-1.5 text-xs font-medium text-emerald-700">
                                        Available In Hand ({row.availableSerials.length})
                                      </p>
                                      {row.availableSerials.length === 0 ? (
                                        <p className="text-xs text-muted-foreground">None remaining.</p>
                                      ) : (
                                        <div className="flex flex-wrap gap-1.5">
                                          {row.availableSerials.map((sn) => (
                                            <span
                                              key={sn}
                                              className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-800"
                                            >
                                              {sn}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                    {row.outSerials.length > 0 ? (
                                      <div className="pt-1">
                                        <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                                          Dispatched / Mapped Out ({row.outSerials.length})
                                        </p>
                                        <div className="flex flex-wrap gap-1.5">
                                          {row.outSerials.map((sn) => (
                                            <span
                                              key={sn}
                                              className="rounded border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground line-through"
                                            >
                                              {sn}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    ) : null}
                                  </>
                                )}
                              </div>

                              {/* Contributing DCs */}
                              <div className="space-y-2.5 rounded-lg border border-border bg-card p-3.5">
                                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                  Delivery Challans (DC Breakdown)
                                </div>
                                {row.dcSources.length === 0 ? (
                                  <p className="text-xs text-muted-foreground">No DC records linked.</p>
                                ) : (
                                  <div className="space-y-2">
                                    {row.dcSources.map((src) => {
                                      const isRec = src.status === "received"
                                      return (
                                        <div
                                          key={`${src.dcId}-${row.materialName}`}
                                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background px-3 py-2 text-xs"
                                        >
                                          <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-mono font-semibold text-foreground">
                                              {src.dcNumber}
                                            </span>
                                            <span className="inline-flex items-center gap-1 text-muted-foreground">
                                              <Calendar className="h-3 w-3" />
                                              {formatDate(src.dispatchDate)}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-2">
                                            <span className="font-semibold tabular-nums text-foreground">
                                              +{src.qty} {row.unit}
                                            </span>
                                            <Badge
                                              variant="outline"
                                              className={cn(
                                                "rounded-full text-[11px]",
                                                isRec
                                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                                  : "border-amber-200 bg-amber-50 text-amber-800",
                                              )}
                                            >
                                              {isRec ? "Received" : "Pending"}
                                            </Badge>
                                          </div>
                                        </div>
                                      )
                                    })}
                                  </div>
                                )}
                              </div>
                            </div>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* All Dispatches Overview */}
      {!loading && scopedDispatches.length > 0 ? (
        <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-sm">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/20 px-4 py-3.5 sm:px-6">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <Truck className="h-4 w-4 text-primary" />
                Dispatch History ({scopedDispatches.length})
              </CardTitle>
              <CardDescription className="text-xs">
                All delivery challans contributing to this stock report.
              </CardDescription>
            </div>
            <Button asChild variant="outline" size="sm" className="rounded-lg bg-background">
              <Link href="/warehouse/inward">
                Open Material Inward
                <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30 hover:bg-muted/30">
                  <TableHead>DC</TableHead>
                  <TableHead>Date</TableHead>
                  {!isVillageSupervisor ? <TableHead>Section</TableHead> : null}
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Total Qty</TableHead>
                  <TableHead className="text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {scopedDispatches.map((d) => {
                  const isRec = d.status === "received"
                  const itemCount = d.items?.length ?? 0
                  const totalQty = (d.items ?? []).reduce((s, it) => s + (Number(it.qty) || 0), 0)
                  return (
                    <TableRow key={d.id}>
                      <TableCell className="font-mono text-xs font-semibold">{d.dcNumber}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{formatDate(d.dispatchDate)}</TableCell>
                      {!isVillageSupervisor ? (
                        <TableCell className="text-xs">{d.sectionName ?? "—"}</TableCell>
                      ) : null}
                      <TableCell className="text-right tabular-nums text-xs">{itemCount}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-semibold">{totalQty}</TableCell>
                      <TableCell className="text-right">
                        {isRec ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            Received
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                            <Clock className="h-3 w-3" />
                            Pending
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
