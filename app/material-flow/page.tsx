"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { safeRandomUUID } from "@/lib/safe-uuid"
import {
  Truck,
  CheckCircle2,
  Package,
  MapPin,
  Search,
  RefreshCw,
  Plus,
  Trash2,
  AlertTriangle,
  ArrowRight,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"
import {
  listDispatches,
  listInwards,
  listMaterialDefinitions,
  listReturns,
  listSupplierReturns,
  listWarehouses,
} from "@/lib/supabase/warehouse"
import { buildAvailableSerialsAtWarehouse, normalizeMaterial } from "@/lib/inventory/stock-validation"
import { DEFAULT_WAREHOUSES, DEFAULT_WAREHOUSE_ID, type Warehouse } from "@/lib/store/warehouse"

type SectionSummary = {
  id: string
  code: string
  name: string
  supervisors: Array<{ id: string; name: string; email: string }>
}

type CustodyBalance = {
  materialName: string
  unit: string
  receivedQty: number
  outQty: number
  availableQty: number
  availableSerials: string[]
}

type DispatchRecord = {
  id: string
  dcNumber: string
  dispatchTier: "store_to_section" | "section_to_village"
  dispatchDate: string
  status: string
  fromWarehouseId?: string | null
  sectionId?: string | null
  sectionName?: string | null
  toUserId?: string | null
  toUserName?: string | null
  dispatchedByName?: string | null
  receivedByName?: string | null
  receivedAt?: string | null
  items: Array<{ name: string; qty: number; unit?: string; serialNos?: string[] }>
  notes?: string | null
}

type DeliveryRecord = {
  id: string
  locationId: string
  serviceNo: string | null
  beneficiaryName: string | null
  villageName: string | null
  sectionName: string | null
  villageSupervisorName: string | null
  materialName: string
  qty: number
  unit: string | null
  serialNos: string[]
  status: string
  installedRefId: string | null
  createdAt: string
}

type TrackingEvent = {
  id: string
  eventType: string
  materialName: string
  qty: number
  unit: string
  serialNos: string[]
  dispatchId: string | null
  deliveryId: string | null
  installationId: string | null
  sectionName: string | null
  locationLabel: string | null
  actorName: string | null
  actorRole: string | null
  notes: string | null
  createdAt: string
}

type SimpleUser = { id: string; name: string; email: string; role: string }
type SimpleLocation = { id: string; serviceNo: string; beneficiaryName: string; villageName?: string; sectionId: string }

type DraftItem = { id: string; name: string; qty: string; unit: string; serialNos: string }
const newDraftItem = (): DraftItem => ({
  id: safeRandomUUID(),
  name: "",
  qty: "1",
  unit: "Nos",
  serialNos: "",
})

function parseSerials(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))]
}

const EVENT_LABELS: Record<string, string> = {
  inward: "GRN Inward",
  dispatch_to_section: "Store → Section Dispatch",
  received_by_section: "Received by Section Supervisor",
  dispatch_to_village: "Section → Village Dispatch",
  received_by_village: "Received by Village Supervisor",
  mapped_to_location: "Mapped to Location",
  installed: "Installed at Site",
  returned: "Returned",
}

export default function MaterialFlowPage() {
  const { role } = useRole()
  const isStoreSide = ["admin", "manager", "store_manager", "state_store_officer", "district_store_incharge"].includes(role)
  const isSectionSupervisor = role === "supervisor"
  const isVillageSupervisor = role === "village_supervisor"

  const defaultTab = isVillageSupervisor ? "village" : isSectionSupervisor ? "section" : "store"
  const [activeTab, setActiveTab] = useState(defaultTab)

  useEffect(() => {
    setActiveTab(isVillageSupervisor ? "village" : isSectionSupervisor ? "section" : "store")
  }, [isVillageSupervisor, isSectionSupervisor])

  const [loading, setLoading] = useState(true)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [sections, setSections] = useState<SectionSummary[]>([])
  const [villageSupervisors, setVillageSupervisors] = useState<SimpleUser[]>([])
  const [locations, setLocations] = useState<SimpleLocation[]>([])
  const [dispatches, setDispatches] = useState<DispatchRecord[]>([])
  const [deliveries, setDeliveries] = useState<DeliveryRecord[]>([])
  const [sectionBalances, setSectionBalances] = useState<Array<{ sectionId: string; sectionName: string; balances: CustodyBalance[] }>>([])
  const [villageBalances, setVillageBalances] = useState<CustodyBalance[]>([])

  // Store dispatch state
  const [warehouses, setWarehouses] = useState<Warehouse[]>(DEFAULT_WAREHOUSES)
  const [fromWarehouseId, setFromWarehouseId] = useState(DEFAULT_WAREHOUSE_ID)
  const [materialOptions, setMaterialOptions] = useState<string[]>([])
  const [warehouseAvailSerials, setWarehouseAvailSerials] = useState<Record<string, string[]>>({})
  const [targetSectionId, setTargetSectionId] = useState("")
  const [storeItems, setStoreItems] = useState<DraftItem[]>([newDraftItem()])
  const [storeVehicleNo, setStoreVehicleNo] = useState("")
  const [storeNotes, setStoreNotes] = useState("")
  const [submittingStore, setSubmittingStore] = useState(false)

  // Section -> Village dispatch state
  const [secDispSectionId, setSecDispSectionId] = useState("")
  const [targetVsId, setTargetVsId] = useState("")
  const [secItems, setSecItems] = useState<DraftItem[]>([newDraftItem()])
  const [secNotes, setSecNotes] = useState("")
  const [submittingSec, setSubmittingSec] = useState(false)

  // Village -> Location mapping state
  const [mapLocationId, setMapLocationId] = useState("")
  const [mapItems, setMapItems] = useState<DraftItem[]>([newDraftItem()])
  const [mapNotes, setMapNotes] = useState("")
  const [submittingMap, setSubmittingMap] = useState(false)

  // Receive button state
  const [receivingId, setReceivingId] = useState<string | null>(null)

  // Tracking tab state
  const [trackSerial, setTrackSerial] = useState("")
  const [trackServiceNo, setTrackServiceNo] = useState("")
  const [trackEvents, setTrackEvents] = useState<TrackingEvent[]>([])
  const [trackingLoading, setTrackingLoading] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const headers = await buildAuthHeaders(true)
      const [ovRes, secRes, vsRes, locRes] = await Promise.all([
        fetch("/api/material-flow/overview", { headers }),
        fetch("/api/sections", { headers }),
        fetch("/api/hierarchy/users?role=village_supervisor", { headers }),
        fetch("/api/locations?limit=500", { headers }),
      ])
      const ov = (await ovRes.json()) as {
        dispatches?: DispatchRecord[]
        deliveries?: DeliveryRecord[]
        sectionBalances?: Array<{ sectionId: string; sectionName: string; balances: CustodyBalance[] }>
        villageBalances?: CustodyBalance[]
        migrationRequired?: boolean
      }
      const sec = (await secRes.json()) as { sections?: SectionSummary[]; migrationRequired?: boolean }
      const vs = (await vsRes.json()) as { users?: SimpleUser[] }
      const loc = (await locRes.json()) as { items?: SimpleLocation[] }

      setMigrationRequired(Boolean(ov.migrationRequired || sec.migrationRequired))
      setDispatches(ov.dispatches ?? [])
      setDeliveries(ov.deliveries ?? [])
      setSectionBalances(ov.sectionBalances ?? [])
      setVillageBalances(ov.villageBalances ?? [])
      setSections(sec.sections ?? [])
      setVillageSupervisors(vs.users ?? [])
      setLocations(loc.items ?? [])

      if ((sec.sections ?? []).length > 0) {
        setSecDispSectionId((prev) => prev || sec.sections![0].id)
      }
    } catch (e) {
      toast({
        title: "Failed to load material flow",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // Load central warehouse serial availability for Store Manager tab
  useEffect(() => {
    if (!isStoreSide) return
    void Promise.all([
      listWarehouses().catch(() => DEFAULT_WAREHOUSES),
      listMaterialDefinitions().catch(() => []),
      listInwards().catch(() => []),
      listDispatches().catch(() => []),
      listReturns().catch(() => []),
      listSupplierReturns().catch(() => []),
    ]).then(([whs, defs, inwards, disps, rets, supRets]) => {
      if (whs.length > 0) setWarehouses(whs)
      setMaterialOptions(defs.map((d) => d.name))
      const avail = buildAvailableSerialsAtWarehouse(
        fromWarehouseId,
        inwards,
        disps,
        rets,
        supRets.map((r) => ({ fromWarehouseId: r.fromWarehouseId, items: r.items })),
      )
      const map: Record<string, string[]> = {}
      for (const [k, set] of avail.entries()) {
        map[k] = [...set].sort((a, b) => a.localeCompare(b))
      }
      setWarehouseAvailSerials(map)
    })
  }, [isStoreSide, fromWarehouseId])

  const selectedStoreSection = useMemo(
    () => sections.find((s) => s.id === targetSectionId) ?? null,
    [sections, targetSectionId],
  )

  const handleMarkReceived = async (dispatchId: string) => {
    setReceivingId(dispatchId)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/receive", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ dispatchId }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not confirm receipt")
      toast({ title: "Receipt confirmed", description: `Dispatch ${dispatchId} is now in your received stock.` })
      await loadAll()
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

  const submitStoreDispatch = async () => {
    const valid = storeItems
      .filter((i) => i.name.trim())
      .map((i) => {
        const serialNos = parseSerials(i.serialNos)
        return {
          name: i.name.trim(),
          qty: serialNos.length > 0 ? Math.max(Number(i.qty || 0), serialNos.length) : Number(i.qty || 0),
          unit: i.unit || "Nos",
          serialNos,
        }
      })
      .filter((i) => i.qty > 0)
    if (!targetSectionId || valid.length === 0) {
      toast({ title: "Select a section and at least one material", variant: "destructive" })
      return
    }
    setSubmittingStore(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/dispatch-to-section", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          fromWarehouseId,
          sectionId: targetSectionId,
          vehicleNo: storeVehicleNo || undefined,
          notes: storeNotes || undefined,
          items: valid,
        }),
      })
      const json = (await res.json()) as { error?: string; dispatch?: { id: string } }
      if (!res.ok) throw new Error(json.error || "Dispatch failed")
      toast({
        title: "Dispatched to section",
        description: `Created ${json.dispatch?.id ?? "DC"} for ${selectedStoreSection?.name ?? "section"}.`,
      })
      setStoreItems([newDraftItem()])
      setStoreVehicleNo("")
      setStoreNotes("")
      await loadAll()
    } catch (e) {
      toast({
        title: "Dispatch failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setSubmittingStore(false)
    }
  }

  const submitSectionToVillage = async () => {
    const valid = secItems
      .filter((i) => i.name.trim())
      .map((i) => {
        const serialNos = parseSerials(i.serialNos)
        return {
          name: i.name.trim(),
          qty: serialNos.length > 0 ? Math.max(Number(i.qty || 0), serialNos.length) : Number(i.qty || 0),
          unit: i.unit || "Nos",
          serialNos,
        }
      })
      .filter((i) => i.qty > 0)
    if (!secDispSectionId || !targetVsId || valid.length === 0) {
      toast({ title: "Select section, village supervisor, and material", variant: "destructive" })
      return
    }
    setSubmittingSec(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/dispatch-to-village", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          sectionId: secDispSectionId,
          toVillageSupervisorId: targetVsId,
          notes: secNotes || undefined,
          items: valid,
        }),
      })
      const json = (await res.json()) as { error?: string; dispatch?: { id: string } }
      if (!res.ok) throw new Error(json.error || "Dispatch failed")
      toast({ title: "Dispatched to Village Supervisor", description: `Created ${json.dispatch?.id ?? "DC"}.` })
      setSecItems([newDraftItem()])
      setSecNotes("")
      await loadAll()
    } catch (e) {
      toast({
        title: "Dispatch failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setSubmittingSec(false)
    }
  }

  const submitMapToLocation = async () => {
    const valid = mapItems
      .filter((i) => i.name.trim())
      .map((i) => {
        const serialNos = parseSerials(i.serialNos)
        return {
          name: i.name.trim(),
          qty: serialNos.length > 0 ? Math.max(Number(i.qty || 0), serialNos.length) : Number(i.qty || 0),
          unit: i.unit || "Nos",
          serialNos,
        }
      })
      .filter((i) => i.qty > 0)
    if (!mapLocationId || valid.length === 0) {
      toast({ title: "Select location and at least one material", variant: "destructive" })
      return
    }
    setSubmittingMap(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/map-to-location", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: mapLocationId,
          notes: mapNotes || undefined,
          items: valid,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Mapping failed")
      toast({ title: "Material mapped to site", description: "It will auto-appear when the installer raises the installation." })
      setMapItems([newDraftItem()])
      setMapNotes("")
      await loadAll()
    } catch (e) {
      toast({
        title: "Mapping failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setSubmittingMap(false)
    }
  }

  const runTracking = async () => {
    setTrackingLoading(true)
    try {
      const headers = await buildAuthHeaders(true)
      const params = new URLSearchParams()
      if (trackSerial.trim()) params.set("serial", trackSerial.trim())
      if (trackServiceNo.trim()) params.set("serviceNo", trackServiceNo.trim())
      const res = await fetch(`/api/material-flow/tracking?${params.toString()}`, { headers })
      const json = (await res.json()) as { events?: TrackingEvent[]; error?: string }
      if (!res.ok) throw new Error(json.error || "Tracking search failed")
      setTrackEvents(json.events ?? [])
    } catch (e) {
      toast({
        title: "Tracking failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setTrackingLoading(false)
    }
  }

  const storeDispatches = dispatches.filter((d) => d.dispatchTier === "store_to_section")
  const villageDispatches = dispatches.filter((d) => d.dispatchTier === "section_to_village")
  const activeSectionBal =
    sectionBalances.find((s) => s.sectionId === secDispSectionId)?.balances ?? []

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Truck className="h-6 w-6 text-primary" />
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground">Material Flow &amp; Serial Tracking</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground flex flex-wrap items-center gap-1">
            <span>Store Manager (GRN)</span>
            <ArrowRight className="h-3.5 w-3.5" />
            <span>Section Supervisor</span>
            <ArrowRight className="h-3.5 w-3.5" />
            <span>Village Supervisor</span>
            <ArrowRight className="h-3.5 w-3.5" />
            <span>Location</span>
            <ArrowRight className="h-3.5 w-3.5" />
            <span>Installer</span>
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {migrationRequired ? (
        <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/30">
          <CardContent className="pt-4 flex items-start gap-3 text-sm">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <p className="text-amber-900 dark:text-amber-200">
              Apply <code className="font-mono">db/migrations/00033_section_hierarchy_and_material_flow.sql</code> in Supabase to activate the full section → village → location material custody flow.
            </p>
          </CardContent>
        </Card>
      ) : null}

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex-wrap h-auto">
          {isStoreSide ? <TabsTrigger value="store">1. Store → Section</TabsTrigger> : null}
          {isStoreSide || isSectionSupervisor ? <TabsTrigger value="section">2. Section → Village</TabsTrigger> : null}
          {isStoreSide || isVillageSupervisor ? <TabsTrigger value="village">3. Village → Location</TabsTrigger> : null}
          <TabsTrigger value="tracking">4. Serial Tracking</TabsTrigger>
        </TabsList>

        {/* ── TAB 1: STORE MANAGER → SECTION ── */}
        {isStoreSide ? (
          <TabsContent value="store" className="space-y-6 mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Dispatch Material to Section</CardTitle>
                <CardDescription>
                  Select source warehouse and target section. The assigned Section Supervisor receives it and can only dispatch what they mark as received.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>From Warehouse</Label>
                    <Select value={fromWarehouseId} onValueChange={setFromWarehouseId}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {warehouses.map((w) => (
                          <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Target Section</Label>
                    <Select value={targetSectionId} onValueChange={setTargetSectionId}>
                      <SelectTrigger><SelectValue placeholder="Choose section..." /></SelectTrigger>
                      <SelectContent>
                        {sections.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name} ({s.code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedStoreSection ? (
                      <p className="text-xs text-muted-foreground">
                        Supervisor:{" "}
                        {selectedStoreSection.supervisors.length > 0
                          ? selectedStoreSection.supervisors.map((u) => u.name).join(", ")
                          : <span className="text-amber-600">Not assigned yet!</span>}
                      </p>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    <Label>Vehicle No (optional)</Label>
                    <Input value={storeVehicleNo} onChange={(e) => setStoreVehicleNo(e.target.value)} placeholder="AP-21-AB-1234" />
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Materials &amp; Serial Numbers (from GRN stock)</Label>
                    <Button type="button" variant="outline" size="sm" onClick={() => setStoreItems((p) => [...p, newDraftItem()])}>
                      <Plus className="h-3.5 w-3.5 mr-1" /> Add Item
                    </Button>
                  </div>
                  {storeItems.map((row) => {
                    const availSerials = warehouseAvailSerials[normalizeMaterial(row.name)] ?? []
                    return (
                      <div key={row.id} className="grid gap-3 sm:grid-cols-12 rounded-lg border p-3 items-start">
                        <div className="sm:col-span-4 space-y-1">
                          <Label className="text-xs">Material</Label>
                          <Input
                            list="mat-opts"
                            value={row.name}
                            onChange={(e) => setStoreItems((p) => p.map((x) => x.id === row.id ? { ...x, name: e.target.value } : x))}
                            placeholder="Solar PV Module"
                          />
                          {availSerials.length > 0 ? (
                            <p className="text-[11px] text-emerald-700">{availSerials.length} serial(s) available in warehouse</p>
                          ) : null}
                        </div>
                        <div className="sm:col-span-2 space-y-1">
                          <Label className="text-xs">Qty</Label>
                          <Input
                            type="number"
                            min="1"
                            value={row.qty}
                            onChange={(e) => setStoreItems((p) => p.map((x) => x.id === row.id ? { ...x, qty: e.target.value } : x))}
                          />
                        </div>
                        <div className="sm:col-span-5 space-y-1">
                          <Label className="text-xs">Serial Numbers (comma or newline separated)</Label>
                          <Textarea
                            rows={2}
                            value={row.serialNos}
                            onChange={(e) => setStoreItems((p) => p.map((x) => x.id === row.id ? { ...x, serialNos: e.target.value } : x))}
                            placeholder={availSerials.slice(0, 3).join(", ") || "SN001, SN002..."}
                          />
                        </div>
                        <div className="sm:col-span-1 pt-5 flex justify-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setStoreItems((p) => p.length > 1 ? p.filter((x) => x.id !== row.id) : p)}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                  <datalist id="mat-opts">
                    {materialOptions.map((m) => <option key={m} value={m} />)}
                  </datalist>
                </div>

                <div className="space-y-1.5">
                  <Label>Notes (optional)</Label>
                  <Input value={storeNotes} onChange={(e) => setStoreNotes(e.target.value)} placeholder="DC remarks..." />
                </div>

                <Button onClick={() => void submitStoreDispatch()} disabled={submittingStore}>
                  <Truck className="h-4 w-4 mr-2" />
                  {submittingStore ? "Dispatching..." : "Dispatch to Section"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Recent Store → Section Dispatches</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>DC</TableHead>
                      <TableHead>Section</TableHead>
                      <TableHead>Supervisor</TableHead>
                      <TableHead>Items / Serials</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {storeDispatches.length === 0 ? (
                      <TableRow><TableCell colSpan={5} className="text-center py-6 text-muted-foreground">No section dispatches yet.</TableCell></TableRow>
                    ) : storeDispatches.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-mono text-xs">{d.dcNumber}</TableCell>
                        <TableCell>{d.sectionName ?? "—"}</TableCell>
                        <TableCell>{d.toUserName ?? "—"}</TableCell>
                        <TableCell className="text-xs">
                          {(d.items ?? []).map((it, idx) => (
                            <div key={idx}>
                              <strong>{it.name}</strong> × {it.qty}
                              {it.serialNos?.length ? ` (${it.serialNos.slice(0, 3).join(", ")}${it.serialNos.length > 3 ? "…" : ""})` : ""}
                            </div>
                          ))}
                        </TableCell>
                        <TableCell>
                          <Badge variant={d.status === "received" ? "default" : "secondary"}>{d.status}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        ) : null}

        {/* ── TAB 2: SECTION SUPERVISOR → VILLAGE SUPERVISOR ── */}
        {isStoreSide || isSectionSupervisor ? (
          <TabsContent value="section" className="space-y-6 mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Incoming Dispatches from Store Manager</CardTitle>
                <CardDescription>Confirm receipt before dispatching materials onward to Village Supervisors.</CardDescription>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>DC</TableHead>
                      <TableHead>Section</TableHead>
                      <TableHead>Items / Serials</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {storeDispatches.length === 0 ? (
                      <TableRow><TableCell colSpan={5} className="text-center py-6 text-muted-foreground">No incoming dispatches.</TableCell></TableRow>
                    ) : storeDispatches.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-mono text-xs">{d.dcNumber}</TableCell>
                        <TableCell>{d.sectionName ?? "—"}</TableCell>
                        <TableCell className="text-xs">
                          {(d.items ?? []).map((it, idx) => (
                            <div key={idx}>
                              <strong>{it.name}</strong> × {it.qty}
                              {it.serialNos?.length ? ` [${it.serialNos.join(", ")}]` : ""}
                            </div>
                          ))}
                        </TableCell>
                        <TableCell>
                          <Badge variant={d.status === "received" ? "default" : "secondary"}>{d.status}</Badge>
                        </TableCell>
                        <TableCell>
                          {d.status !== "received" ? (
                            <Button
                              size="sm"
                              disabled={receivingId === d.id}
                              onClick={() => void handleMarkReceived(d.id)}
                            >
                              <CheckCircle2 className="h-4 w-4 mr-1" />
                              Mark Received
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">Received</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Dispatch Received Material to Village Supervisor</CardTitle>
                <CardDescription>Only quantities and serial numbers received in your section can be dispatched.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Section</Label>
                    <Select value={secDispSectionId} onValueChange={setSecDispSectionId}>
                      <SelectTrigger><SelectValue placeholder="Choose section..." /></SelectTrigger>
                      <SelectContent>
                        {sections.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Village Supervisor</Label>
                    <Select value={targetVsId} onValueChange={setTargetVsId}>
                      <SelectTrigger><SelectValue placeholder="Select Village Supervisor..." /></SelectTrigger>
                      <SelectContent>
                        {villageSupervisors.map((u) => (
                          <SelectItem key={u.id} value={u.id}>{u.name} ({u.email})</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {activeSectionBal.length > 0 ? (
                  <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
                    <p className="text-xs font-semibold flex items-center gap-1.5">
                      <Package className="h-3.5 w-3.5" /> Available Received Stock in Section
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {activeSectionBal.map((b) => (
                        <div key={b.materialName} className="text-xs bg-background rounded border p-2">
                          <div className="font-medium">{b.materialName}: <span className="text-emerald-700">{b.availableQty} {b.unit}</span></div>
                          {b.availableSerials.length > 0 ? (
                            <div className="text-[11px] text-muted-foreground break-all mt-0.5">
                              Serials: {b.availableSerials.join(", ")}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {secItems.map((row) => (
                  <div key={row.id} className="grid gap-3 sm:grid-cols-12 rounded-lg border p-3 items-start">
                    <div className="sm:col-span-4 space-y-1">
                      <Label className="text-xs">Material</Label>
                      <Input
                        list="sec-mat-opts"
                        value={row.name}
                        onChange={(e) => setSecItems((p) => p.map((x) => x.id === row.id ? { ...x, name: e.target.value } : x))}
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-xs">Qty</Label>
                      <Input
                        type="number"
                        min="1"
                        value={row.qty}
                        onChange={(e) => setSecItems((p) => p.map((x) => x.id === row.id ? { ...x, qty: e.target.value } : x))}
                      />
                    </div>
                    <div className="sm:col-span-5 space-y-1">
                      <Label className="text-xs">Serial Numbers</Label>
                      <Textarea
                        rows={2}
                        value={row.serialNos}
                        onChange={(e) => setSecItems((p) => p.map((x) => x.id === row.id ? { ...x, serialNos: e.target.value } : x))}
                      />
                    </div>
                    <div className="sm:col-span-1 pt-5 flex justify-end">
                      <Button type="button" variant="ghost" size="icon" onClick={() => setSecItems((p) => p.length > 1 ? p.filter((x) => x.id !== row.id) : p)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                ))}
                <datalist id="sec-mat-opts">
                  {activeSectionBal.map((b) => <option key={b.materialName} value={b.materialName} />)}
                </datalist>

                <Input value={secNotes} onChange={(e) => setSecNotes(e.target.value)} placeholder="Notes (optional)" />

                <Button onClick={() => void submitSectionToVillage()} disabled={submittingSec}>
                  <Truck className="h-4 w-4 mr-2" />
                  {submittingSec ? "Dispatching..." : "Dispatch to Village Supervisor"}
                </Button>
              </CardContent>
            </Card>
          </TabsContent>
        ) : null}

        {/* ── TAB 3: VILLAGE SUPERVISOR → LOCATION MAPPING ── */}
        {isStoreSide || isVillageSupervisor ? (
          <TabsContent value="village" className="space-y-6 mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Incoming Dispatches from Section Supervisor</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>DC</TableHead>
                      <TableHead>Village Supervisor</TableHead>
                      <TableHead>Items / Serials</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {villageDispatches.length === 0 ? (
                      <TableRow><TableCell colSpan={5} className="text-center py-6 text-muted-foreground">No incoming village dispatches.</TableCell></TableRow>
                    ) : villageDispatches.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-mono text-xs">{d.dcNumber}</TableCell>
                        <TableCell>{d.toUserName ?? "—"}</TableCell>
                        <TableCell className="text-xs">
                          {(d.items ?? []).map((it, idx) => (
                            <div key={idx}>
                              <strong>{it.name}</strong> × {it.qty}
                              {it.serialNos?.length ? ` [${it.serialNos.join(", ")}]` : ""}
                            </div>
                          ))}
                        </TableCell>
                        <TableCell><Badge variant={d.status === "received" ? "default" : "secondary"}>{d.status}</Badge></TableCell>
                        <TableCell>
                          {d.status !== "received" ? (
                            <Button size="sm" disabled={receivingId === d.id} onClick={() => void handleMarkReceived(d.id)}>
                              <CheckCircle2 className="h-4 w-4 mr-1" /> Mark Received
                            </Button>
                          ) : <span className="text-xs text-muted-foreground">Received</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Map Received Material to Specific Location</CardTitle>
                <CardDescription>
                  Assign exact serial numbers from your received stock to a house/location. They will automatically appear when the Installer raises the installation.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {villageBalances.length > 0 ? (
                  <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
                    <p className="text-xs font-semibold">My Available Stock</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {villageBalances.map((b) => (
                        <div key={b.materialName} className="text-xs bg-background rounded border p-2">
                          <div className="font-medium">{b.materialName}: <span className="text-emerald-700">{b.availableQty} {b.unit}</span></div>
                          {b.availableSerials.length > 0 ? (
                            <div className="text-[11px] text-muted-foreground break-all mt-0.5">
                              Serials: {b.availableSerials.join(", ")}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="space-y-1.5 max-w-md">
                  <Label>Target Location / Site</Label>
                  <Select value={mapLocationId} onValueChange={setMapLocationId}>
                    <SelectTrigger><SelectValue placeholder="Select location..." /></SelectTrigger>
                    <SelectContent>
                      {locations.map((l) => (
                        <SelectItem key={l.id} value={l.id}>
                          {l.beneficiaryName} ({l.serviceNo}){l.villageName ? ` — ${l.villageName}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {mapItems.map((row) => (
                  <div key={row.id} className="grid gap-3 sm:grid-cols-12 rounded-lg border p-3 items-start">
                    <div className="sm:col-span-4 space-y-1">
                      <Label className="text-xs">Material</Label>
                      <Input
                        list="vs-mat-opts"
                        value={row.name}
                        onChange={(e) => setMapItems((p) => p.map((x) => x.id === row.id ? { ...x, name: e.target.value } : x))}
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-xs">Qty</Label>
                      <Input
                        type="number"
                        min="1"
                        value={row.qty}
                        onChange={(e) => setMapItems((p) => p.map((x) => x.id === row.id ? { ...x, qty: e.target.value } : x))}
                      />
                    </div>
                    <div className="sm:col-span-5 space-y-1">
                      <Label className="text-xs">Serial Numbers</Label>
                      <Textarea
                        rows={2}
                        value={row.serialNos}
                        onChange={(e) => setMapItems((p) => p.map((x) => x.id === row.id ? { ...x, serialNos: e.target.value } : x))}
                      />
                    </div>
                    <div className="sm:col-span-1 pt-5 flex justify-end">
                      <Button type="button" variant="ghost" size="icon" onClick={() => setMapItems((p) => p.length > 1 ? p.filter((x) => x.id !== row.id) : p)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                ))}
                <datalist id="vs-mat-opts">
                  {villageBalances.map((b) => <option key={b.materialName} value={b.materialName} />)}
                </datalist>

                <Input value={mapNotes} onChange={(e) => setMapNotes(e.target.value)} placeholder="Notes (optional)" />

                <Button onClick={() => void submitMapToLocation()} disabled={submittingMap}>
                  <MapPin className="h-4 w-4 mr-2" />
                  {submittingMap ? "Mapping..." : "Map Material to Location"}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Mapped Site Deliveries</CardTitle></CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Location / Service No</TableHead>
                      <TableHead>Material</TableHead>
                      <TableHead>Qty</TableHead>
                      <TableHead>Serials</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {deliveries.length === 0 ? (
                      <TableRow><TableCell colSpan={5} className="text-center py-6 text-muted-foreground">No mapped site deliveries yet.</TableCell></TableRow>
                    ) : deliveries.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell>
                          <div className="font-medium text-sm">{d.beneficiaryName ?? d.locationId}</div>
                          <div className="text-xs font-mono text-muted-foreground">{d.serviceNo ?? ""}</div>
                        </TableCell>
                        <TableCell>{d.materialName}</TableCell>
                        <TableCell>{d.qty} {d.unit ?? "Nos"}</TableCell>
                        <TableCell className="text-xs font-mono">{(d.serialNos ?? []).join(", ") || "—"}</TableCell>
                        <TableCell>
                          <Badge variant={d.status === "installed" ? "default" : "secondary"}>{d.status}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        ) : null}

        {/* ── TAB 4: END-TO-END SERIAL TRACKING ── */}
        <TabsContent value="tracking" className="space-y-6 mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Track Serial Number or Location</CardTitle>
              <CardDescription>Full chain from Store Manager GRN dispatch through Section Supervisor, Village Supervisor, Location, and Installation.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-3">
                <Input
                  placeholder="Serial number (e.g. SN12345)"
                  value={trackSerial}
                  onChange={(e) => setTrackSerial(e.target.value)}
                  className="max-w-xs"
                />
                <Input
                  placeholder="Service No"
                  value={trackServiceNo}
                  onChange={(e) => setTrackServiceNo(e.target.value)}
                  className="max-w-xs"
                />
                <Button onClick={() => void runTracking()} disabled={trackingLoading}>
                  <Search className="h-4 w-4 mr-2" />
                  {trackingLoading ? "Searching..." : "Track"}
                </Button>
              </div>

              <div className="space-y-3 pt-2">
                {trackEvents.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Enter a serial number or service no (or leave blank to show recent events).</p>
                ) : trackEvents.map((ev) => (
                  <div key={ev.id} className="rounded-lg border p-3 text-sm space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge>{EVENT_LABELS[ev.eventType] ?? ev.eventType}</Badge>
                      <span className="text-xs text-muted-foreground">{new Date(ev.createdAt).toLocaleString()}</span>
                    </div>
                    <div>
                      <strong>{ev.materialName}</strong> × {ev.qty} {ev.unit}
                      {ev.serialNos?.length ? ` · Serials: ${ev.serialNos.join(", ")}` : ""}
                    </div>
                    <div className="text-xs text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                      {ev.sectionName ? <span>Section: {ev.sectionName}</span> : null}
                      {ev.locationLabel ? <span>Site: {ev.locationLabel}</span> : null}
                      {ev.dispatchId ? <span>DC: {ev.dispatchId}</span> : null}
                      {ev.installationId ? <span>Installation: {ev.installationId}</span> : null}
                      {ev.actorName ? <span>By: {ev.actorName} ({ev.actorRole})</span> : null}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
