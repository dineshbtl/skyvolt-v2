"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { safeRandomUUID } from "@/lib/safe-uuid"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  MapPin,
  Package,
  Plus,
  Search,
  Trash2,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { isSerializedMaterialName } from "@/lib/hierarchy/material-mapping-parser"

type CustodyBalance = {
  materialName: string
  unit: string
  availableQty: number
  availableSerials: string[]
}

type SiteRow = {
  id: string
  serviceNo: string
  beneficiaryName: string
  village: string
  villageBlock: string
  mappedSummary: string[]
}

type DraftRow = {
  id: string
  name: string
  qty: string
  unit: string
  serialNos: string
}

function newRow(): DraftRow {
  return {
    id: safeRandomUUID(),
    name: "",
    qty: "1",
    unit: "Nos",
    serialNos: "",
  }
}

function parseSerials(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))]
}

export function SectionManualMapPanel() {
  const router = useRouter()
  const [sections, setSections] = useState<string[]>([])
  const [sectionName, setSectionName] = useState("")
  const [sites, setSites] = useState<SiteRow[]>([])
  const [balances, setBalances] = useState<CustodyBalance[]>([])
  const [loading, setLoading] = useState(true)

  const [siteSearch, setSiteSearch] = useState("")
  const [selectedSiteId, setSelectedSiteId] = useState("")
  const [items, setItems] = useState<DraftRow[]>([newRow()])
  const [notes, setNotes] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const loadSectionData = useCallback(async (targetSection?: string) => {
    setLoading(true)
    try {
      const headers = await buildAuthHeaders(true)
      const qs = targetSection ? `?sectionName=${encodeURIComponent(targetSection)}` : ""
      const res = await fetch(`/api/material-flow/excel-map${qs}`, { headers, cache: "no-store" })
      const json = (await res.json()) as {
        sections?: string[]
        sectionName?: string
        sites?: SiteRow[]
        balances?: CustodyBalance[]
        error?: string
      }
      if (!res.ok) throw new Error(json.error || "Could not load section data")
      setSections(json.sections ?? [])
      setSectionName(json.sectionName ?? "")
      setSites(json.sites ?? [])
      setBalances(json.balances ?? [])
    } catch (err) {
      toast({
        title: "Load failed",
        description: err instanceof Error ? err.message : "Could not load section stock & sites.",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadSectionData()
  }, [loadSectionData])

  const filteredSites = useMemo(() => {
    const q = siteSearch.trim().toLowerCase()
    const list = q
      ? sites.filter(
          (s) =>
            s.beneficiaryName.toLowerCase().includes(q) ||
            s.serviceNo.toLowerCase().includes(q) ||
            s.village.toLowerCase().includes(q) ||
            s.villageBlock.toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q),
        )
      : sites
    return list
  }, [sites, siteSearch])

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? null,
    [sites, selectedSiteId],
  )

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sectionName) {
      toast({ title: "No section assigned", variant: "destructive" })
      return
    }
    if (!selectedSiteId) {
      toast({ title: "Select a site / location first", variant: "destructive" })
      return
    }

    const valid = items
      .filter((r) => r.name.trim())
      .map((r) => {
        const serialNos = parseSerials(r.serialNos)
        const needsSerial = isSerializedMaterialName(r.name)
        return {
          name: r.name.trim(),
          qty: serialNos.length > 0 ? Math.max(Number(r.qty || 0), serialNos.length) : Number(r.qty || 0),
          unit: r.unit || "Nos",
          serialNos: needsSerial ? serialNos : [],
          needsSerial,
        }
      })
      .filter((r) => r.qty > 0)

    if (valid.length === 0) {
      toast({
        title: "Add at least one material with quantity or serial numbers",
        variant: "destructive",
      })
      return
    }

    for (const row of valid) {
      const bal = balances.find(
        (b) => b.materialName.trim().toLowerCase() === row.name.toLowerCase(),
      )
      if (row.needsSerial && (bal?.availableSerials.length ?? 0) > 0 && row.serialNos.length === 0) {
        toast({
          title: `Select serial number(s) for ${row.name}`,
          description: "Panels, inverter, and structure require serial numbers.",
          variant: "destructive",
        })
        return
      }
    }

    setSubmitting(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/map-to-location", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          sectionName,
          locationId: selectedSiteId,
          notes: notes.trim() || undefined,
          items: valid.map((r) => ({
            name: r.name,
            qty: r.qty,
            unit: r.unit,
            serialNos: r.serialNos,
          })),
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not map material")

      toast({
        title: "Material mapped to site",
        description: `Assigned to ${selectedSite?.beneficiaryName ?? selectedSiteId}. It will auto-appear when the installer raises the installation.`,
      })
      router.push("/warehouse/dispatch")
    } catch (err) {
      toast({
        title: "Mapping failed",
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
        <CardHeader className="pb-3 flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <MapPin className="h-5 w-5 text-primary" />
              Map Received Stock to a Site
            </CardTitle>
            <CardDescription>
              Select a house in your section and assign received materials. Serial numbers are needed only for{" "}
              <strong>Panels</strong>, <strong>Inverter</strong> &amp; <strong>Structure</strong>; other materials are quantity only.
            </CardDescription>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/warehouse/dispatch/excel">
              <FileSpreadsheet className="h-4 w-4 mr-1.5" />
              Bulk Upload via Excel
            </Link>
          </Button>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Section */}
          {sections.length > 1 ? (
            <div className="space-y-1.5 max-w-sm">
              <Label>Section</Label>
              <Select
                value={sectionName}
                onValueChange={(v) => {
                  setSelectedSiteId("")
                  setItems([newRow()])
                  void loadSectionData(v)
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose section..." />
                </SelectTrigger>
                <SelectContent>
                  {sections.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="text-sm">
              <span className="text-muted-foreground">Section: </span>
              <span className="font-semibold text-foreground">{sectionName || "Loading..."}</span>
            </div>
          )}

          {/* Available Received Stock */}
          <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
            <p className="text-xs font-semibold flex items-center gap-1.5">
              <Package className="h-3.5 w-3.5 text-primary" />
              Available Received Stock in {sectionName || "Section"} (Inward balance)
            </p>
            {loading ? (
              <p className="text-xs text-muted-foreground">Loading received stock...</p>
            ) : balances.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No received stock available yet. Accept incoming Store Manager dispatches in{" "}
                <Link href="/warehouse/inward" className="text-primary underline">
                  Warehouse → Inward
                </Link>
                .
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {balances.map((b) => (
                  <div key={b.materialName} className="rounded border bg-background p-2.5 text-xs">
                    <div className="font-semibold text-foreground flex items-center justify-between gap-2">
                      <span className="truncate">{b.materialName}</span>
                      <span className="text-emerald-700 whitespace-nowrap">
                        {b.availableQty} {b.unit}
                      </span>
                    </div>
                    {isSerializedMaterialName(b.materialName) && b.availableSerials.length > 0 ? (
                      <p className="mt-1 font-mono text-[10px] text-muted-foreground break-all line-clamp-2">
                        {b.availableSerials.join(", ")}
                      </p>
                    ) : (
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        Quantity only (no serial needed)
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Site Picker */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Target Site / Location *</Label>
              {selectedSite ? (
                <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                  <CheckCircle2 className="h-3 w-3 mr-1" />
                  {selectedSite.beneficiaryName} ({selectedSite.serviceNo || selectedSite.id})
                </Badge>
              ) : null}
            </div>
            <div className="relative">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={siteSearch}
                onChange={(e) => setSiteSearch(e.target.value)}
                placeholder="Search beneficiary, service no, village, or block..."
                className="pl-9"
              />
            </div>
            <div className="max-h-56 overflow-y-auto rounded-lg border divide-y bg-background">
              {loading ? (
                <p className="p-4 text-xs text-muted-foreground text-center">Loading section sites...</p>
              ) : filteredSites.length === 0 ? (
                <p className="p-4 text-xs text-muted-foreground text-center">No matching sites found.</p>
              ) : (
                filteredSites.slice(0, 60).map((s) => {
                  const active = s.id === selectedSiteId
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedSiteId(s.id)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-3 transition ${
                        active ? "bg-primary/10 text-foreground" : "hover:bg-muted/50"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-sm truncate">{s.beneficiaryName}</div>
                        <div className="text-muted-foreground font-mono">
                          {s.serviceNo || s.id}
                          {s.village ? ` · ${s.village}` : ""}
                          {s.villageBlock ? ` · ${s.villageBlock}` : ""}
                        </div>
                      </div>
                      {s.mappedSummary.length > 0 ? (
                        <Badge variant="secondary" className="shrink-0">
                          Mapped ({s.mappedSummary.length})
                        </Badge>
                      ) : active ? (
                        <Badge className="shrink-0 bg-primary text-primary-foreground">Selected</Badge>
                      ) : null}
                    </button>
                  )
                })
              )}
            </div>
            {filteredSites.length > 60 ? (
              <p className="text-[11px] text-muted-foreground">
                Showing first 60 of {filteredSites.length} sites. Type to narrow results.
              </p>
            ) : null}
          </div>

          {/* Materials */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <Label>Materials to Map</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setItems((p) => [...p, newRow()])}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Item
              </Button>
            </div>

            {items.map((row) => {
              const matchedBal = balances.find(
                (b) => b.materialName.trim().toLowerCase() === row.name.trim().toLowerCase(),
              )
              const needsSerial = row.name ? isSerializedMaterialName(row.name) : false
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
                          qty: next.length > 0 ? String(next.length) : "1",
                        }
                      : x,
                  ),
                )
              }

              return (
                <div
                  key={row.id}
                  className="grid gap-3 sm:grid-cols-12 rounded-lg border p-3 items-start"
                >
                  <div className={`${needsSerial ? "sm:col-span-4" : "sm:col-span-8"} space-y-1`}>
                    <Label className="text-xs">Material</Label>
                    <Select
                      value={row.name || "__pick__"}
                      onValueChange={(val) => {
                        if (val === "__pick__") return
                        const bal = balances.find((b) => b.materialName === val)
                        setItems((p) =>
                          p.map((x) =>
                            x.id === row.id
                              ? {
                                  ...x,
                                  name: val,
                                  unit: bal?.unit ?? "Nos",
                                  serialNos: "",
                                  qty: "1",
                                }
                              : x,
                          ),
                        )
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Choose received material..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__pick__" disabled>
                          {balances.length === 0 ? "No received stock yet" : "Choose material..."}
                        </SelectItem>
                        {balances.map((b) => (
                          <SelectItem key={b.materialName} value={b.materialName}>
                            {b.materialName} ({b.availableQty} {b.unit})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {matchedBal && !needsSerial ? (
                      <p className="text-[11px] text-muted-foreground">
                        Available: {matchedBal.availableQty} {matchedBal.unit} · No serial number required
                      </p>
                    ) : null}
                  </div>

                  <div className={`${needsSerial ? "sm:col-span-2" : "sm:col-span-3"} space-y-1`}>
                    <Label className="text-xs">Qty {matchedBal ? `(${matchedBal.unit})` : ""}</Label>
                    <Input
                      type="number"
                      min="1"
                      max={matchedBal ? matchedBal.availableQty : undefined}
                      value={row.qty}
                      onChange={(e) =>
                        setItems((p) =>
                          p.map((x) => (x.id === row.id ? { ...x, qty: e.target.value } : x)),
                        )
                      }
                    />
                  </div>

                  {needsSerial ? (
                    <div className="sm:col-span-5 space-y-1.5">
                      <Label className="text-xs">Serial Numbers *</Label>
                      <Textarea
                        rows={2}
                        value={row.serialNos}
                        onChange={(e) =>
                          setItems((p) =>
                            p.map((x) =>
                              x.id === row.id ? { ...x, serialNos: e.target.value } : x,
                            ),
                          )
                        }
                        placeholder="Click serials below or enter comma-separated..."
                      />
                      {matchedBal && matchedBal.availableSerials.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 pt-0.5 max-h-32 overflow-y-auto">
                          {matchedBal.availableSerials.map((sn) => {
                            const active = selectedSerials.some(
                              (s) => s.toLowerCase() === sn.toLowerCase(),
                            )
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
                  ) : null}

                  <div className="sm:col-span-1 pt-5 flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() =>
                        setItems((p) => (p.length > 1 ? p.filter((x) => x.id !== row.id) : p))
                      }
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Notes */}
          <div className="space-y-1.5 max-w-xl">
            <Label>Notes (optional)</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional remarks for this site mapping..."
            />
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Button type="button" variant="outline" asChild>
              <Link href="/warehouse/dispatch">
                <ArrowLeft className="h-4 w-4 mr-2" />
                Cancel
              </Link>
            </Button>
            <Button
              type="submit"
              disabled={submitting || !selectedSiteId || balances.length === 0}
              className="bg-green-600 text-white hover:bg-green-700"
            >
              {submitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              {submitting ? "Saving..." : "Map Material to Site"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  )
}
