"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { safeRandomUUID } from "@/lib/safe-uuid"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, MapPin, Package, Plus, Trash2, Truck } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { listWarehouses } from "@/lib/supabase/warehouse"
import { DEFAULT_WAREHOUSE_ID, DEFAULT_WAREHOUSES, type Warehouse } from "@/lib/store/warehouse"

type SectionSummary = {
  id: string
  code: string
  name: string
  supervisors: Array<{ id: string; name: string; email: string }>
}

type SimpleUser = { id: string; name: string; email: string; role: string }
type SimpleLocation = { id: string; serviceNo: string; beneficiaryName: string; villageName?: string; sectionId: string }

type CustodyBalance = {
  materialName: string
  unit: string
  availableQty: number
  availableSerials: string[]
}

type DraftRow = { id: string; name: string; qty: string; unit: string; serialNos: string }
const newRow = (): DraftRow => ({
  id: safeRandomUUID(),
  name: "",
  qty: "1",
  unit: "Nos",
  serialNos: "",
})

function parseSerials(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))]
}

export type OutwardMode = "store_to_section" | "section_to_village" | "village_to_location"

/**
 * Unified Outward form used directly inside /warehouse/dispatch/new:
 * - Store Manager / Admin / Manager → Outward directly to a Section (+ auto-resolved Section Supervisor)
 * - Section Supervisor → Outward received stock directly to a Village Supervisor under them
 * - Village Supervisor → Outward / map received stock directly to a specific Location under them
 */
export function OutwardHierarchyPanel({ mode }: { mode: OutwardMode }) {
  const router = useRouter()
  const [sections, setSections] = useState<SectionSummary[]>([])
  const [villageSupervisors, setVillageSupervisors] = useState<SimpleUser[]>([])
  const [locations, setLocations] = useState<SimpleLocation[]>([])
  const [sectionBalances, setSectionBalances] = useState<
    Array<{ sectionId: string; sectionName: string; balances: CustodyBalance[] }>
  >([])
  const [villageBalances, setVillageBalances] = useState<CustodyBalance[]>([])

  const [warehouses, setWarehouses] = useState<Warehouse[]>(DEFAULT_WAREHOUSES)
  const [fromWarehouseId, setFromWarehouseId] = useState(DEFAULT_WAREHOUSE_ID)
  const [targetSectionId, setTargetSectionId] = useState("")
  const [targetVsId, setTargetVsId] = useState("")
  const [targetLocationId, setTargetLocationId] = useState("")
  const [villageOutwardMode, setVillageOutwardMode] = useState<"site" | "installer">("site")
  const [installers, setInstallers] = useState<SimpleUser[]>([])
  const [targetInstallerId, setTargetInstallerId] = useState("")
  const [vehicleNo, setVehicleNo] = useState("")
  const [notes, setNotes] = useState("")
  const [items, setItems] = useState<DraftRow[]>([newRow()])
  const [submitting, setSubmitting] = useState(false)

  const loadData = useCallback(async () => {
    try {
      const headers = await buildAuthHeaders(true)
      const [ovRes, secRes, vsRes, locRes, instRes] = await Promise.all([
        fetch("/api/material-flow/overview", { headers }),
        fetch("/api/sections", { headers }),
        mode === "section_to_village"
          ? fetch("/api/hierarchy/users?role=village_supervisor", { headers })
          : Promise.resolve(null),
        mode === "village_to_location"
          ? fetch("/api/locations?limit=500", { headers })
          : Promise.resolve(null),
        mode === "village_to_location"
          ? fetch("/api/hierarchy/users?role=installer", { headers })
          : Promise.resolve(null),
      ])
      if (ovRes.ok) {
        const ov = (await ovRes.json()) as {
          sectionBalances?: Array<{ sectionId: string; sectionName: string; balances: CustodyBalance[] }>
          villageBalances?: CustodyBalance[]
        }
        setSectionBalances(ov.sectionBalances ?? [])
        setVillageBalances(ov.villageBalances ?? [])
      }
      if (secRes.ok) {
        const sec = (await secRes.json()) as { sections?: SectionSummary[] }
        const list = sec.sections ?? []
        setSections(list)
        if (mode === "section_to_village" && list.length > 0) {
          setTargetSectionId((prev) => prev || list[0].id)
        }
      }
      if (vsRes && vsRes.ok) {
        const vs = (await vsRes.json()) as { users?: SimpleUser[] }
        setVillageSupervisors(vs.users ?? [])
      }
      if (locRes && locRes.ok) {
        const loc = (await locRes.json()) as { items?: SimpleLocation[] }
        setLocations(loc.items ?? [])
      }
      if (instRes && instRes.ok) {
        const inst = (await instRes.json()) as { users?: SimpleUser[] }
        setInstallers(inst.users ?? [])
      }
    } catch {
      // handled gracefully
    }
  }, [mode])

  useEffect(() => {
    void loadData()
    if (mode === "store_to_section") {
      void listWarehouses()
        .then((rows) => {
          if (rows?.length) setWarehouses(rows)
        })
        .catch(() => undefined)
    }
  }, [loadData, mode])

  const selectedSection = useMemo(
    () => sections.find((s) => s.id === targetSectionId) ?? null,
    [sections, targetSectionId],
  )

  const activeBalances: CustodyBalance[] = useMemo(() => {
    if (mode === "section_to_village") {
      return sectionBalances.find((s) => s.sectionId === targetSectionId)?.balances ?? []
    }
    if (mode === "village_to_location") {
      return villageBalances
    }
    return []
  }, [mode, sectionBalances, targetSectionId, villageBalances])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const valid = items
      .filter((r) => r.name.trim())
      .map((r) => {
        const serialNos = parseSerials(r.serialNos)
        return {
          name: r.name.trim(),
          qty: serialNos.length > 0 ? Math.max(Number(r.qty || 0), serialNos.length) : Number(r.qty || 0),
          unit: r.unit || "Nos",
          serialNos,
        }
      })
      .filter((r) => r.qty > 0)

    if (valid.length === 0) {
      toast({ title: "Add at least one material with quantity or serial numbers", variant: "destructive" })
      return
    }

    setSubmitting(true)
    try {
      const headers = await buildAuthHeaders(true)
      let url = "/api/material-flow/dispatch-to-section"
      let body: Record<string, unknown> = {}

      if (mode === "store_to_section") {
        if (!targetSectionId) throw new Error("Please select a target section.")
        body = {
          fromWarehouseId,
          sectionId: targetSectionId,
          vehicleNo: vehicleNo.trim() || undefined,
          notes: notes.trim() || undefined,
          items: valid,
        }
      } else if (mode === "section_to_village") {
        if (!targetSectionId || !targetVsId) {
          throw new Error("Please select your section and target Village Supervisor.")
        }
        url = "/api/material-flow/dispatch-to-village"
        body = {
          sectionId: targetSectionId,
          toVillageSupervisorId: targetVsId,
          vehicleNo: vehicleNo.trim() || undefined,
          notes: notes.trim() || undefined,
          items: valid,
        }
      } else if (villageOutwardMode === "installer") {
        if (!targetInstallerId) throw new Error("Please select an installer.")
        url = "/api/material-flow/dispatch-to-installer"
        body = {
          installerId: targetInstallerId,
          vehicleNo: vehicleNo.trim() || undefined,
          notes: notes.trim() || undefined,
          items: valid,
        }
      } else {
        if (!targetLocationId) throw new Error("Please select a target location.")
        url = "/api/material-flow/map-to-location"
        body = {
          locationId: targetLocationId,
          notes: notes.trim() || undefined,
          items: valid,
        }
      }

      const res = await fetch(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = (await res.json()) as { error?: string; dispatch?: { id?: string; dcNumber?: string } }
      if (!res.ok) throw new Error(json.error || "Outward failed")

      toast({
        title:
          mode === "store_to_section"
            ? "Outward dispatched to Section"
            : mode === "section_to_village"
              ? "Outward dispatched to Village Supervisor"
              : villageOutwardMode === "installer"
                ? "Stock issued to Installer"
                : "Material mapped to Location",
        description:
          mode === "village_to_location" && villageOutwardMode === "site"
            ? "It will auto-appear when the Installer raises the installation."
            : mode === "village_to_location" && villageOutwardMode === "installer"
              ? `Issued via ${json.dispatch?.dcNumber ?? json.dispatch?.id ?? ""}. Installer can pick these serials when raising an installation.`
              : `DC ${json.dispatch?.id ?? ""} saved successfully.`,
      })
      setItems([newRow()])
      setNotes("")
      setVehicleNo("")
      await loadData()
      router.push("/warehouse/dispatch")
    } catch (err) {
      toast({
        title: "Outward failed",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border bg-card shadow-sm rounded-xl">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            {mode === "village_to_location" ? (
              <MapPin className="h-5 w-5 text-primary" />
            ) : (
              <Truck className="h-5 w-5 text-primary" />
            )}
            {mode === "store_to_section"
              ? "Outward to Section"
              : mode === "section_to_village"
                ? "Outward to Village Supervisor"
                : "Outward / Map Material to Location"}
          </CardTitle>
          <CardDescription>
            {mode === "store_to_section"
              ? "Select the target section. The material will appear in that Section Supervisor's Inward screen."
              : mode === "section_to_village"
                ? "Only material marked as received in your section can be dispatched to a Village Supervisor under you."
                : "Only material marked as received from your Section Supervisor can be mapped to a specific location."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {mode === "store_to_section" ? (
              <>
                <div className="space-y-1.5">
                  <Label>From Warehouse</Label>
                  <Select value={fromWarehouseId} onValueChange={setFromWarehouseId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {warehouses.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name} ({w.id})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>To Section *</Label>
                  <Select value={targetSectionId} onValueChange={setTargetSectionId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select target section..." />
                    </SelectTrigger>
                    <SelectContent>
                      {sections.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {selectedSection ? (
                    <p className="text-xs text-muted-foreground">
                      Section Supervisor:{" "}
                      {selectedSection.supervisors.length > 0 ? (
                        <span className="font-medium text-foreground">
                          {selectedSection.supervisors.map((u) => u.name).join(", ")}
                        </span>
                      ) : (
                        <span className="text-amber-600">
                          Not assigned yet —{" "}
                          <Link href="/assignments/sections" className="underline">
                            assign one first
                          </Link>
                          .
                        </span>
                      )}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}

            {mode === "section_to_village" ? (
              <>
                <div className="space-y-1.5">
                  <Label>From Section *</Label>
                  <Select value={targetSectionId} onValueChange={setTargetSectionId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select your section..." />
                    </SelectTrigger>
                    <SelectContent>
                      {sections.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>To Village Supervisor *</Label>
                  <Select value={targetVsId} onValueChange={setTargetVsId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select Village Supervisor..." />
                    </SelectTrigger>
                    <SelectContent>
                      {villageSupervisors.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.name} ({u.email})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            ) : null}

            {mode === "village_to_location" ? (
              <div className="space-y-4 md:col-span-2">
                <div className="flex flex-wrap gap-2 rounded-lg border bg-muted/40 p-1 w-fit">
                  <button
                    type="button"
                    onClick={() => setVillageOutwardMode("site")}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                      villageOutwardMode === "site"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Map to Specific Site
                  </button>
                  <button
                    type="button"
                    onClick={() => setVillageOutwardMode("installer")}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                      villageOutwardMode === "installer"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Issue Stock to Installer
                  </button>
                </div>

                {villageOutwardMode === "site" ? (
                  <div className="space-y-1.5">
                    <Label>To Location / Site *</Label>
                    <Select value={targetLocationId} onValueChange={setTargetLocationId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select assigned location..." />
                      </SelectTrigger>
                      <SelectContent>
                        {locations.map((l) => (
                          <SelectItem key={l.id} value={l.id}>
                            {l.beneficiaryName} ({l.serviceNo})
                            {l.villageName ? ` — ${l.villageName}` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Pre-assign exact serials to one house — auto-loads when the installer opens that site.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label>To Installer *</Label>
                    <Select value={targetInstallerId} onValueChange={setTargetInstallerId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select installer..." />
                      </SelectTrigger>
                      <SelectContent>
                        {installers.length === 0 ? (
                          <SelectItem value="__none__" disabled>
                            No installers created yet — add one under Users
                          </SelectItem>
                        ) : (
                          installers.map((u) => (
                            <SelectItem key={u.id} value={u.id}>
                              {u.name} ({u.email})
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Issue a batch/kit of serials to this installer. They pick whichever serial they install at each house.
                    </p>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {mode !== "store_to_section" ? (
            <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Package className="h-3.5 w-3.5 text-primary" />
                Available Received Stock (Inward balance)
              </p>
              {activeBalances.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No received stock available yet. Mark incoming dispatches as received in{" "}
                  <Link href="/warehouse/inward" className="text-primary underline">
                    Warehouse → Inward
                  </Link>
                  .
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {activeBalances.map((b) => (
                    <div key={b.materialName} className="rounded border bg-background p-2 text-xs">
                      <div className="font-medium">
                        {b.materialName}:{" "}
                        <span className="text-emerald-700">
                          {b.availableQty} {b.unit}
                        </span>
                      </div>
                      {b.availableSerials.length > 0 ? (
                        <div className="text-[11px] font-mono text-muted-foreground break-all mt-0.5">
                          Serials: {b.availableSerials.join(", ")}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between">
              <Label>Materials &amp; Serial Numbers</Label>
              <Button type="button" variant="outline" size="sm" onClick={() => setItems((p) => [...p, newRow()])}>
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Item
              </Button>
            </div>
            {items.map((row) => {
              const matchedBal = activeBalances.find(
                (b) => b.materialName.trim().toLowerCase() === row.name.trim().toLowerCase(),
              )
              const selectedSerials = parseSerials(row.serialNos)
              const toggleSerial = (sn: string) => {
                const exists = selectedSerials.some((s) => s.toLowerCase() === sn.toLowerCase())
                const next = exists
                  ? selectedSerials.filter((s) => s.toLowerCase() !== sn.toLowerCase())
                  : [...selectedSerials, sn]
                setItems((p) =>
                  p.map((x) =>
                    x.id === row.id
                      ? {
                          ...x,
                          serialNos: next.join(", "),
                          qty: next.length > 0 ? String(next.length) : x.qty,
                        }
                      : x,
                  ),
                )
              }
              return (
                <div key={row.id} className="grid gap-3 sm:grid-cols-12 rounded-lg border p-3 items-start">
                  <div className="sm:col-span-4 space-y-1">
                    <Label className="text-xs">Material</Label>
                    {activeBalances.length > 0 ? (
                      <Select
                        value={row.name || "__pick__"}
                        onValueChange={(val) => {
                          if (val === "__pick__") return
                          const bal = activeBalances.find((b) => b.materialName === val)
                          setItems((p) =>
                            p.map((x) =>
                              x.id === row.id
                                ? { ...x, name: val, unit: bal?.unit ?? "Nos", serialNos: "", qty: "1" }
                                : x,
                            ),
                          )
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Choose received material..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__pick__" disabled>Choose material...</SelectItem>
                          {activeBalances.map((b) => (
                            <SelectItem key={b.materialName} value={b.materialName}>
                              {b.materialName} ({b.availableQty} {b.unit})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        list="outward-mat-opts"
                        value={row.name}
                        onChange={(e) =>
                          setItems((p) => p.map((x) => (x.id === row.id ? { ...x, name: e.target.value } : x)))
                        }
                        placeholder="Solar PV Module"
                      />
                    )}
                  </div>
                  <div className="sm:col-span-2 space-y-1">
                    <Label className="text-xs">Qty</Label>
                    <Input
                      type="number"
                      min="1"
                      value={row.qty}
                      onChange={(e) =>
                        setItems((p) => p.map((x) => (x.id === row.id ? { ...x, qty: e.target.value } : x)))
                      }
                    />
                  </div>
                  <div className="sm:col-span-5 space-y-1.5">
                    <Label className="text-xs">Serial Numbers</Label>
                    <Textarea
                      rows={2}
                      value={row.serialNos}
                      onChange={(e) =>
                        setItems((p) => p.map((x) => (x.id === row.id ? { ...x, serialNos: e.target.value } : x)))
                      }
                      placeholder="Click serials below or type comma-separated..."
                    />
                    {matchedBal && matchedBal.availableSerials.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {matchedBal.availableSerials.map((sn) => {
                          const active = selectedSerials.some((s) => s.toLowerCase() === sn.toLowerCase())
                          return (
                            <button
                              key={sn}
                              type="button"
                              onClick={() => toggleSerial(sn)}
                              className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                                active
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-background hover:bg-muted text-foreground"
                              }`}
                            >
                              {sn}
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                  </div>
                  <div className="sm:col-span-1 pt-5 flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setItems((p) => (p.length > 1 ? p.filter((x) => x.id !== row.id) : p))}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              )
            })}
            <datalist id="outward-mat-opts">
              {activeBalances.map((b) => (
                <option key={b.materialName} value={b.materialName} />
              ))}
            </datalist>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {mode !== "village_to_location" ? (
              <div className="space-y-1.5">
                <Label>Vehicle No (optional)</Label>
                <Input
                  value={vehicleNo}
                  onChange={(e) => setVehicleNo(e.target.value)}
                  placeholder="AP-21-AB-1234"
                />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label>Notes (optional)</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Outward remarks..." />
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Button type="button" variant="outline" asChild>
              <Link href="/warehouse/dispatch">
                <ArrowLeft className="h-4 w-4 mr-2" />
                Cancel
              </Link>
            </Button>
            <Button type="submit" disabled={submitting} className="bg-green-600 text-white hover:bg-green-700">
              {submitting
                ? "Saving..."
                : mode === "store_to_section"
                  ? "Outward to Section"
                  : mode === "section_to_village"
                    ? "Outward to Village Supervisor"
                    : villageOutwardMode === "installer"
                      ? "Issue Stock to Installer"
                      : "Map Material to Location"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  )
}
