"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { CheckCircle2, Package, RefreshCw, Truck, ArrowRight } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"

type CustodyBalance = {
  materialName: string
  unit: string
  availableQty: number
  availableSerials: string[]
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
  items: Array<{ name: string; qty: number; unit?: string; serialNos?: string[] }>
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

  if (!shouldShow || migrationRequired) return null

  const incoming = dispatches.filter((d) => {
    if (isSupervisor) return d.dispatchTier === "store_to_section"
    if (isVillageSupervisor) return d.dispatchTier === "section_to_village"
    return true
  })

  if (!loading && !loadError && incoming.length === 0 && sectionBalances.length === 0 && villageBalances.length === 0) {
    return null
  }

  const handleReceive = async (dispatchId: string) => {
    setReceivingId(dispatchId)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/receive", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ dispatchId }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not mark received")
      toast({
        title: "Material received into Inward stock",
        description: `Dispatch ${dispatchId} is now available for outward dispatch.`,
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

  return (
    <div className="space-y-4 mb-6">
      <Card className="border-primary/30 bg-card shadow-sm rounded-xl">
        <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <Truck className="h-5 w-5 text-primary" />
              {title}
            </CardTitle>
            <CardDescription>
              Mark dispatched material as received here — once received, you can outward it from{" "}
              <Link href="/warehouse/dispatch/new" className="text-primary underline">
                Warehouse → Dispatch (Outward)
              </Link>
              .
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button asChild size="sm">
              <Link href="/warehouse/dispatch/new">
                Go to Outward
                <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Link>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>DC</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead>Section / Recipient</TableHead>
                <TableHead>Materials &amp; Serial Numbers</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">
                    Loading incoming dispatches...
                  </TableCell>
                </TableRow>
              ) : loadError ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-6 text-destructive text-sm">
                    {loadError}
                  </TableCell>
                </TableRow>
              ) : incoming.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-6 text-muted-foreground">
                    No incoming dispatches waiting.
                  </TableCell>
                </TableRow>
              ) : (
                incoming.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-mono text-xs">{d.dcNumber}</TableCell>
                    <TableCell className="text-xs">
                      {d.dispatchTier === "store_to_section" ? "Store → Section" : "Section → Village"}
                    </TableCell>
                    <TableCell className="text-sm">
                      <div>{d.sectionName ?? "—"}</div>
                      {d.toUserName ? (
                        <div className="text-xs text-muted-foreground">{d.toUserName}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-xs">
                      {(d.items ?? []).map((it, idx) => (
                        <div key={idx}>
                          <strong>{it.name}</strong> × {it.qty}
                          {it.serialNos?.length ? (
                            <span className="text-muted-foreground"> [{it.serialNos.join(", ")}]</span>
                          ) : null}
                        </div>
                      ))}
                    </TableCell>
                    <TableCell>
                      <Badge variant={d.status === "received" ? "default" : "secondary"}>
                        {d.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {d.status !== "received" ? (
                        <Button
                          size="sm"
                          disabled={receivingId === d.id}
                          onClick={() => void handleReceive(d.id)}
                        >
                          <CheckCircle2 className="h-4 w-4 mr-1" />
                          Mark Received
                        </Button>
                      ) : (
                        <span className="text-xs text-emerald-700 font-medium">In Stock</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {isSupervisor && sectionBalances.some((s) => s.balances.length > 0) ? (
        <Card className="border-border bg-muted/20 rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Package className="h-4 w-4 text-primary" />
              My Received Section Stock (Available for Outward)
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {sectionBalances.flatMap((sec) =>
              sec.balances.map((b) => (
                <div key={`${sec.sectionId}-${b.materialName}`} className="rounded-lg border bg-background p-3 text-xs">
                  <div className="font-semibold text-sm">{b.materialName}</div>
                  <div className="text-muted-foreground">Section: {sec.sectionName}</div>
                  <div className="mt-1 font-medium text-emerald-700">
                    Available: {b.availableQty} {b.unit}
                  </div>
                  {b.availableSerials.length > 0 ? (
                    <div className="mt-1 font-mono text-[11px] text-muted-foreground break-all">
                      {b.availableSerials.join(", ")}
                    </div>
                  ) : null}
                </div>
              )),
            )}
          </CardContent>
        </Card>
      ) : null}

      {isVillageSupervisor && villageBalances.length > 0 ? (
        <Card className="border-border bg-muted/20 rounded-xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Package className="h-4 w-4 text-primary" />
              My Received Stock (Available to Map to Locations)
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {villageBalances.map((b) => (
              <div key={b.materialName} className="rounded-lg border bg-background p-3 text-xs">
                <div className="font-semibold text-sm">{b.materialName}</div>
                <div className="mt-1 font-medium text-emerald-700">
                  Available: {b.availableQty} {b.unit}
                </div>
                {b.availableSerials.length > 0 ? (
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground break-all">
                    {b.availableSerials.join(", ")}
                  </div>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
