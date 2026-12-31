"use client"

import { useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Truck, Undo2, BarChart3, Building2, Inbox, Repeat2, ScrollText, ClipboardList, PackageSearch, Wrench, Package, RefreshCw, FileSpreadsheet, Users } from "lucide-react"
import Link from "next/link"
import { buildAuthHeaders } from "@/lib/data/auth-headers"

import { useRole } from "@/contexts/role-context"
import { hasAnyPermissionFromMap, hasPermissionFromMap } from "@/lib/rbac"

type InstallerStockItem = {
  materialName: string
  unit: string
  availableQty: number
  availableSerials: string[]
  receivedQty: number
  outQty: number
}

const COORDINATOR_CARDS = [
  {
    title: "Site Material Allocations",
    description: "View panels, inverters, and quantities mapped to your block's houses by the Section Supervisor",
    icon: Building2,
    href: "/warehouse/dispatch",
    color: "bg-indigo-600",
  },
  {
    title: "Assign Installers",
    description: "Assign your block's locations to installers under you",
    icon: Users,
    href: "/assignments/locations",
    color: "bg-emerald-600",
  },
  {
    title: "Serial Tracking",
    description: "Track any panel or inverter serial number from Store Inward through installation",
    icon: Truck,
    href: "/material-flow",
    color: "bg-primary",
  },
]

const SUPERVISOR_CARDS = [
  {
    title: "Material Inward",
    description: "Accept incoming dispatches from Store Manager and view received section stock",
    icon: Inbox,
    href: "/warehouse/inward",
    color: "bg-emerald-600",
  },
  {
    title: "Stock Report",
    description: "Combined material balance, serial numbers, and DC breakdown across all received dispatches",
    icon: ClipboardList,
    href: "/warehouse/stock-report",
    color: "bg-teal-600",
  },
  {
    title: "Upload Excel Mapping",
    description: "Map received panel & inverter serials (plus non-serial material qty) to each site via Excel",
    icon: FileSpreadsheet,
    href: "/warehouse/dispatch/excel",
    color: "bg-green-600",
  },
  {
    title: "Manual Site Mapping",
    description: "Pick one site and manually map received panel & inverter serials or non-serial quantities",
    icon: Truck,
    href: "/warehouse/dispatch/new",
    color: "bg-blue-600",
  },
  {
    title: "Mapped Site Materials",
    description: "View all sites already mapped from Excel or manual mapping",
    icon: Building2,
    href: "/warehouse/dispatch",
    color: "bg-indigo-600",
  },
  {
    title: "Serial Tracking",
    description: "Track any serial number from Store Inward through installation",
    icon: ScrollText,
    href: "/material-flow",
    color: "bg-primary",
  },
]

const NAV_CARDS = [
  {
    title: "Serial Tracking",
    description: "End-to-end audit timeline for any serial number or location (Store Inward → Section → Village → Site → Installed)",
    icon: Truck,
    href: "/material-flow",
    color: "bg-primary",
  },
  {
    title: "GRN · Material inward",
    description: "Goods receipt against PO (stock inward); capture serials (optional wedge scans in the same field)",
    icon: Inbox,
    href: "/warehouse/inward",
    color: "bg-emerald-600",
  },
  {
    title: "DC · Material dispatch",
    description: "Delivery challan / outward movement — optional source & destination warehouses",
    icon: Truck,
    href: "/warehouse/dispatch",
    color: "bg-blue-600",
  },
  {
    title: "Field returns",
    description: "Unused or damaged material from villages back to district warehouse (not supplier RMA)",
    icon: Undo2,
    href: "/warehouse/returns",
    color: "bg-rose-600",
  },
  {
    title: "Supplier RMA",
    description: "Vendor returns — defective units shipped back to supplier with PO reference",
    icon: PackageSearch,
    href: "/warehouse/supplier-returns",
    color: "bg-amber-600",
  },
  {
    title: "Stock ledger",
    description: "Chronological movement audit (GRN, DC, village issue, returns, RMA)",
    icon: ScrollText,
    href: "/warehouse/stock-ledger",
    color: "bg-sky-600",
  },
  {
    title: "Stock report",
    description: "Per-warehouse quantity balances from movements",
    icon: ClipboardList,
    href: "/warehouse/stock-report",
    color: "bg-teal-600",
  },
  {
    title: "Maintenance spares",
    description: "O&M truck / spares pool (WH-MNT-001) guidance",
    icon: Wrench,
    href: "/warehouse/maintenance",
    color: "bg-slate-600",
  },
  {
    title: "House Reallocation",
    description: "Move serial-tracked materials between households with audit trail",
    icon: Repeat2,
    href: "/warehouse/reallocation",
    color: "bg-indigo-600",
  },
  {
    title: "Material Master",
    description: "Required vs GRN vs DC vs issued vs returns — clarified pipeline columns",
    icon: BarChart3,
    href: "/warehouse/materials",
    color: "bg-violet-600",
  },
]

export default function WarehousePage() {
  const { role, permissionMap } = useRole()
  const isInstaller = role === "installer"
  const isCoordinator = role === "village_supervisor"
  const isSectionSupervisor = role === "supervisor"
  const canCreateWarehouse = hasPermissionFromMap(role, "warehouse.create", permissionMap)
  const canEditWarehouse = hasPermissionFromMap(role, "warehouse.edit", permissionMap)
  const canAssignStaff = hasPermissionFromMap(role, "assign_staff", permissionMap)
  const rawCards = isCoordinator
    ? COORDINATOR_CARDS
    : isSectionSupervisor
      ? SUPERVISOR_CARDS
      : NAV_CARDS
  const visibleCards = rawCards.filter((card) => {
    if (card.href === "/warehouse/dispatch/excel" && !canCreateWarehouse) return false
    if (card.href === "/warehouse/dispatch/new" && !canCreateWarehouse && !canEditWarehouse) return false
    if (card.href === "/assignments/locations" && !canAssignStaff) return false
    return true
  })
  const [installerStock, setInstallerStock] = useState<InstallerStockItem[]>([])
  const [installerLoading, setInstallerLoading] = useState(false)

  const loadInstallerStock = async () => {
    setInstallerLoading(true)
    try {
      const headers = await buildAuthHeaders(false)
      const res = await fetch("/api/material-flow/installer-stock", { headers, cache: "no-store" })
      if (!res.ok) return
      const json = (await res.json()) as { items?: InstallerStockItem[] }
      setInstallerStock(Array.isArray(json.items) ? json.items : [])
    } finally {
      setInstallerLoading(false)
    }
  }

  useEffect(() => {
    if (isInstaller) {
      void loadInstallerStock()
    }
  }, [isInstaller])

  if (isInstaller) {
    return (
      <div className="w-full max-w-5xl mx-auto px-4 py-6 sm:px-6 sm:py-8 lg:px-8 pb-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <div className="rounded-lg bg-gradient-dark-green p-2">
                <Package className="h-6 w-6 text-white" />
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold text-foreground">My Issued Stock</h1>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Materials and serial numbers issued to you by your Block / Village Coordinator. Tap them while raising an installation.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void loadInstallerStock()} disabled={installerLoading}>
              <RefreshCw className={`h-4 w-4 mr-1.5 ${installerLoading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button asChild size="sm" className="bg-gradient-primary-button text-white hover:opacity-90">
              <Link href="/installations">Go to Installations</Link>
            </Button>
          </div>
        </div>

        <Card className="border-border bg-card shadow-sm rounded-xl">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">Available Material Balance</CardTitle>
          </CardHeader>
          <CardContent>
            {installerLoading ? (
              <div className="space-y-3">
                <div className="h-16 animate-pulse rounded-lg bg-muted" />
                <div className="h-16 animate-pulse rounded-lg bg-muted" />
              </div>
            ) : installerStock.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <div className="mx-auto w-fit rounded-full bg-muted p-3">
                  <Package className="h-8 w-8 text-muted-foreground" />
                </div>
                <p className="text-sm font-medium text-foreground">No issued stock in hand right now</p>
                <p className="text-xs text-muted-foreground">
                  Materials assigned directly to a house still auto-appear when you open that installation.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {installerStock.map((item) => (
                  <div key={item.materialName} className="rounded-xl border border-border bg-background p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-foreground">{item.materialName}</p>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800 whitespace-nowrap">
                        {item.availableQty} {item.unit}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Issued: {item.receivedQty} · Used: {item.outQty}
                    </p>
                    {item.availableSerials.length > 0 ? (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {item.availableSerials.map((sn) => (
                          <span
                            key={sn}
                            className="rounded border border-border bg-muted/40 px-2 py-0.5 font-mono text-[11px]"
                          >
                            {sn}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="w-full px-4 py-6 sm:px-6 sm:py-8 lg:px-8 pb-10">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-1">
          <div className="rounded-lg bg-gradient-dark-green p-2">
            <Building2 className="h-6 w-6 text-white" />
          </div>
          <h1 className="text-3xl font-bold text-foreground">Warehouse &amp; Material Tracking</h1>
        </div>
        <p className="mt-1 text-muted-foreground ml-1">
          GRN inward, DC dispatch, village issues, field returns, supplier RMA, and stock reporting
        </p>
      </div>

      {!isCoordinator && !isSectionSupervisor ? (
      <Card className="mb-10 border-border bg-muted/30 shadow-sm rounded-xl">
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">Terminology</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm text-muted-foreground sm:grid-cols-2">
          <p>
            <strong className="text-foreground">GRN / inward</strong> — receipt against PO into a warehouse (goods inward).
          </p>
          <p>
            <strong className="text-foreground">DC / dispatch</strong> — outward delivery challan between warehouses or to the field.
          </p>
          <p>
            <strong className="text-foreground">Field return</strong> — material coming back from a village/site to your warehouse.
          </p>
          <p>
            <strong className="text-foreground">Supplier RMA</strong> — units returned to the vendor (credit / replacement), separate from field returns.
          </p>
          <p className="sm:col-span-2">
            <strong className="text-foreground">Maintenance stock</strong> — spare parts / O&amp;M pool (warehouse WH-MNT-001); treat like any other warehouse for inward and dispatch.
          </p>
        </CardContent>
      </Card>
      ) : null}

      {/* Nav cards */}
      <div className="mb-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {visibleCards.map((card) => {
          const Icon = card.icon
          return (
            <Link key={card.href} href={card.href}>
              <Card className="group h-full cursor-pointer rounded-xl border-border bg-card shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg">
                <CardContent className="flex h-full min-h-[200px] flex-col gap-3 p-5">
                  <div className={`w-fit rounded-lg p-2.5 ${card.color}`}>
                    <Icon className="h-6 w-6 text-white" />
                  </div>
                  <div>
                    <p className="font-semibold text-foreground transition-colors group-hover:text-green-700">
                      {card.title}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground leading-snug">
                      {card.description}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-auto w-fit px-0 text-green-700 hover:bg-transparent hover:text-green-800 font-medium"
                    tabIndex={-1}
                  >
                    Open →
                  </Button>
                </CardContent>
              </Card>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
