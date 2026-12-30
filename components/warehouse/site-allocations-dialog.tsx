"use client"

import { useEffect, useMemo, useState } from "react"
import {
  CheckCircle2,
  Loader2,
  Lock,
  MapPin,
  Minus,
  Package,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { cn } from "@/lib/utils"

export type SiteDeliveryItem = {
  id: string
  locationId: string
  serviceNo: string | null
  beneficiaryName: string | null
  villageName: string | null
  sectionName: string | null
  materialName: string
  qty: number
  unit: string | null
  serialNos: string[]
  status: string
  installationCompleted?: boolean
  installationStatus?: string | null
  createdAt: string
}

export type SectionCustodyBalance = {
  materialName: string
  unit: string
  availableQty: number
  availableSerials: string[]
}

export type GroupedSite = {
  locationId: string
  beneficiaryName: string
  serviceNo: string
  villageName: string
  sectionName: string
  installationCompleted: boolean
  installationStatus: string | null
  items: SiteDeliveryItem[]
  totalQty: number
  serializedCount: number
  latestCreatedAt: string
}

function normMat(name: string): string {
  return name.trim().toLowerCase()
}

export function SiteAllocationsDialog({
  open,
  onOpenChange,
  site,
  balances,
  canEdit,
  onChanged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  site: GroupedSite | null
  balances: SectionCustodyBalance[]
  canEdit: boolean
  onChanged: () => Promise<void> | void
}) {
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [removeTarget, setRemoveTarget] = useState<SiteDeliveryItem | null>(null)
  const [addingSerialFor, setAddingSerialFor] = useState<string | null>(null)
  const [serialPickValue, setSerialPickValue] = useState<string>("")

  // Add new material panel state
  const [showAddForm, setShowAddForm] = useState(false)
  const [newMatName, setNewMatName] = useState("")
  const [newMatQty, setNewMatQty] = useState("1")
  const [newMatSerials, setNewMatSerials] = useState<string[]>([])
  const [addingNew, setAddingNew] = useState(false)
  const [highlightedMat, setHighlightedMat] = useState<string | null>(null)

  const itemsSignature = useMemo(
    () =>
      (site?.items ?? [])
        .map((i) => `${i.id}:${i.qty}:${(i.serialNos ?? []).join(",")}`)
        .join("|"),
    [site?.items],
  )

  // Reset form controls only when switching sites or opening/closing dialog
  useEffect(() => {
    setShowAddForm(false)
    setNewMatName("")
    setNewMatQty("1")
    setNewMatSerials([])
    setAddingSerialFor(null)
    setSerialPickValue("")
    setHighlightedMat(null)
  }, [site?.locationId, open])

  // Always re-sync qty drafts whenever any item's qty/serials change (including merged updates)
  useEffect(() => {
    if (!site) return
    const drafts: Record<string, string> = {}
    for (const item of site.items) {
      drafts[item.id] = String(item.qty)
    }
    setQtyDrafts(drafts)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site?.locationId, itemsSignature, open])

  useEffect(() => {
    if (!highlightedMat) return
    const t = setTimeout(() => setHighlightedMat(null), 2500)
    return () => clearTimeout(t)
  }, [highlightedMat])

  const balanceByMat = useMemo(() => {
    const map = new Map<string, SectionCustodyBalance>()
    for (const b of balances) {
      map.set(normMat(b.materialName), b)
    }
    return map
  }, [balances])

  const availableToAdd = useMemo(
    () => balances.filter((b) => b.availableQty > 0),
    [balances],
  )

  const selectedNewBalance = useMemo(
    () => availableToAdd.find((b) => b.materialName === newMatName) ?? null,
    [availableToAdd, newMatName],
  )

  const existingItemByMat = useMemo(() => {
    const map = new Map<string, SiteDeliveryItem>()
    for (const item of site?.items ?? []) {
      map.set(normMat(item.materialName), item)
    }
    return map
  }, [site?.items])

  const selectedExistingItem = useMemo(
    () => (selectedNewBalance ? existingItemByMat.get(normMat(selectedNewBalance.materialName)) ?? null : null),
    [existingItemByMat, selectedNewBalance],
  )

  const editable = Boolean(canEdit && site && !site.installationCompleted)

  if (!site) return null

  const updateQty = async (item: SiteDeliveryItem, nextQty: number) => {
    if (!Number.isFinite(nextQty) || nextQty <= 0) {
      toast({
        title: "Invalid quantity",
        description: "Quantity must be greater than 0. Use Remove to return all units to stock.",
        variant: "destructive",
      })
      return
    }
    const diff = nextQty - item.qty
    if (diff === 0) return

    setBusyId(item.id)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/site-allocations", {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryId: item.id, qty: nextQty }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not update quantity")
      await onChanged()
      setHighlightedMat(normMat(item.materialName))
      toast({
        title: diff > 0 ? "Allocation increased" : "Quantity reduced & returned to stock",
        description:
          diff > 0
            ? `${item.materialName} updated from ${item.qty} to ${nextQty} ${item.unit ?? "Nos"}.`
            : `${item.materialName} updated from ${item.qty} to ${nextQty}. ${Math.abs(diff)} ${item.unit ?? "Nos"} returned to available stock.`,
      })
    } catch (e) {
      setQtyDrafts((prev) => ({ ...prev, [item.id]: String(item.qty) }))
      toast({
        title: "Update failed",
        description: e instanceof Error ? e.message : "Could not update quantity.",
        variant: "destructive",
      })
    } finally {
      setBusyId(null)
    }
  }

  const updateSerials = async (
    item: SiteDeliveryItem,
    nextSerials: string[],
    actionLabel: string,
  ) => {
    if (nextSerials.length === 0) {
      setRemoveTarget(item)
      return
    }
    setBusyId(item.id)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/site-allocations", {
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryId: item.id, serialNos: nextSerials }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not update serial numbers")
      toast({
        title: actionLabel,
        description: `${item.materialName} now has ${nextSerials.length} serial(s).`,
      })
      setAddingSerialFor(null)
      setSerialPickValue("")
      await onChanged()
    } catch (e) {
      toast({
        title: "Serial update failed",
        description: e instanceof Error ? e.message : "Could not update serial numbers.",
        variant: "destructive",
      })
    } finally {
      setBusyId(null)
    }
  }

  const confirmRemoveItem = async () => {
    if (!removeTarget) return
    const target = removeTarget
    setBusyId(target.id)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch(
        `/api/material-flow/site-allocations?deliveryId=${encodeURIComponent(target.id)}`,
        { method: "DELETE", headers },
      )
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not remove material")
      toast({
        title: "Material removed & returned to stock",
        description: `${target.materialName} (${target.qty} ${target.unit ?? "Nos"}) is back in your available stock.`,
      })
      setRemoveTarget(null)
      await onChanged()
    } catch (e) {
      toast({
        title: "Remove failed",
        description: e instanceof Error ? e.message : "Could not remove material.",
        variant: "destructive",
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleAddNewMaterial = async () => {
    if (!selectedNewBalance) return
    const isSer = selectedNewBalance.availableSerials.length > 0
    const qty = isSer ? newMatSerials.length : Number(newMatQty)
    if (isSer && newMatSerials.length === 0) {
      toast({
        title: "Select at least 1 serial number",
        description: `Pick one or more available serials for ${selectedNewBalance.materialName}.`,
        variant: "destructive",
      })
      return
    }
    if (!isSer && (!Number.isFinite(qty) || qty <= 0)) {
      toast({
        title: "Enter a valid quantity",
        description: "Quantity must be greater than 0.",
        variant: "destructive",
      })
      return
    }
    if (!isSer && qty > selectedNewBalance.availableQty) {
      toast({
        title: "Exceeds available stock",
        description: `Only ${selectedNewBalance.availableQty} ${selectedNewBalance.unit} available in your section.`,
        variant: "destructive",
      })
      return
    }

    setAddingNew(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/site-allocations", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: site.locationId,
          items: [
            {
              name: selectedNewBalance.materialName,
              qty,
              unit: selectedNewBalance.unit,
              serialNos: isSer ? newMatSerials : [],
            },
          ],
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not allocate material")
      const addedName = selectedNewBalance.materialName
      const addedUnit = selectedNewBalance.unit
      const existingBefore = existingItemByMat.get(normMat(addedName))
      const nextQtyOnSite = existingBefore ? existingBefore.qty + qty : qty

      await onChanged()
      setHighlightedMat(normMat(addedName))
      toast({
        title: existingBefore ? "Site quantity increased" : "Material allocated to site",
        description: existingBefore
          ? `${addedName} updated from ${existingBefore.qty} to ${nextQtyOnSite} ${addedUnit} on ${site.beneficiaryName}.`
          : `Added ${qty} ${addedUnit} of ${addedName} to ${site.beneficiaryName}.`,
      })
      setShowAddForm(false)
      setNewMatName("")
      setNewMatQty("1")
      setNewMatSerials([])
    } catch (e) {
      toast({
        title: "Allocation failed",
        description: e instanceof Error ? e.message : "Could not allocate material.",
        variant: "destructive",
      })
    } finally {
      setAddingNew(false)
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="font-sans sm:max-w-3xl max-h-[90vh] flex flex-col gap-0 p-0 overflow-hidden">
          <DialogHeader className="border-b border-border bg-muted/25 px-5 py-4 sm:px-6">
            <div className="flex flex-wrap items-start justify-between gap-3 pr-6">
              <div className="min-w-0 space-y-1">
                <DialogTitle className="text-lg font-semibold text-foreground flex flex-wrap items-center gap-2">
                  <span>{site.beneficiaryName}</span>
                  {site.installationCompleted ? (
                    <Badge
                      variant="outline"
                      className="rounded-full border-emerald-200 bg-emerald-50 text-emerald-700 font-medium"
                    >
                      <Lock className="mr-1 h-3 w-3" />
                      Installed · Locked
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="rounded-full border-blue-200 bg-blue-50 text-blue-700 font-medium"
                    >
                      {canEdit ? "Editable" : "Allocated"}
                    </Badge>
                  )}
                </DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="font-mono font-medium text-foreground/80">
                    {site.serviceNo || site.locationId}
                  </span>
                  {site.villageName ? (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3 w-3 text-primary" />
                      {site.villageName}
                    </span>
                  ) : null}
                  {site.sectionName ? <span>Section: {site.sectionName}</span> : null}
                </DialogDescription>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                <span className="rounded-md border border-border bg-background px-2.5 py-1">
                  <strong className="text-foreground">{site.items.length}</strong>{" "}
                  {site.items.length === 1 ? "material" : "materials"}
                </span>
                <span className="rounded-md border border-border bg-background px-2.5 py-1">
                  <strong className="text-foreground">{site.totalQty}</strong> total qty
                </span>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
            {site.installationCompleted ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-semibold">Installation completed — allocations are locked</p>
                  <p className="mt-0.5 text-emerald-800/80">
                    Materials cannot be added, modified, or removed once the site&apos;s installation is successfully completed.
                  </p>
                </div>
              </div>
            ) : canEdit ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 px-4 py-2.5">
                <p className="text-xs text-muted-foreground">
                  Reducing quantity or removing a material automatically returns it to your section&apos;s available stock.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className={cn(
                    "rounded-lg shrink-0",
                    showAddForm
                      ? "bg-muted text-foreground hover:bg-muted/80"
                      : "bg-gradient-primary-button text-white hover:opacity-90",
                  )}
                  onClick={() => setShowAddForm((prev) => !prev)}
                >
                  {showAddForm ? <X className="mr-1.5 h-3.5 w-3.5" /> : <Plus className="mr-1.5 h-3.5 w-3.5" />}
                  {showAddForm ? "Close" : "Allocate More Material"}
                </Button>
              </div>
            ) : null}

            {/* Add More Material Inline Panel */}
            {editable && showAddForm ? (
              <div className="rounded-xl border border-primary/30 bg-primary/[0.03] p-4 space-y-3">
                <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Package className="h-4 w-4 text-primary" />
                  Add Material from Available Section Stock
                </div>
                {availableToAdd.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No available stock remaining in your section. Accept more dispatches in Material Inward first.
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Material</Label>
                        <Select
                          value={newMatName}
                          onValueChange={(v) => {
                            setNewMatName(v)
                            setNewMatQty("1")
                            setNewMatSerials([])
                          }}
                        >
                          <SelectTrigger className="h-9 bg-background text-sm">
                            <SelectValue placeholder="Choose available material..." />
                          </SelectTrigger>
                          <SelectContent>
                            {availableToAdd.map((b) => {
                              const already = existingItemByMat.get(normMat(b.materialName))
                              return (
                                <SelectItem key={b.materialName} value={b.materialName}>
                                  {b.materialName} ({b.availableQty} {b.unit} left
                                  {already ? ` · on site: ${already.qty}` : ""})
                                </SelectItem>
                              )
                            })}
                          </SelectContent>
                        </Select>
                      </div>

                      {selectedNewBalance && selectedNewBalance.availableSerials.length === 0 ? (
                        <div className="space-y-1.5">
                          <Label className="text-xs">
                            Quantity (max {selectedNewBalance.availableQty} {selectedNewBalance.unit})
                          </Label>
                          <Input
                            type="number"
                            min={1}
                            max={selectedNewBalance.availableQty}
                            value={newMatQty}
                            onChange={(e) => setNewMatQty(e.target.value)}
                            className="h-9 bg-background text-sm"
                          />
                        </div>
                      ) : null}
                    </div>

                    {selectedNewBalance && selectedNewBalance.availableSerials.length > 0 ? (
                      <div className="space-y-1.5">
                        <Label className="text-xs">
                          Select Serial Numbers ({newMatSerials.length} selected of{" "}
                          {selectedNewBalance.availableSerials.length} available)
                        </Label>
                        <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto rounded-lg border bg-background p-2.5">
                          {selectedNewBalance.availableSerials.map((sn) => {
                            const selected = newMatSerials.includes(sn)
                            return (
                              <button
                                key={sn}
                                type="button"
                                onClick={() =>
                                  setNewMatSerials((prev) =>
                                    prev.includes(sn) ? prev.filter((x) => x !== sn) : [...prev, sn],
                                  )
                                }
                                className={cn(
                                  "rounded border px-2 py-1 font-mono text-[11px] transition-colors",
                                  selected
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-muted/40 text-foreground hover:bg-muted",
                                )}
                              >
                                {sn}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}

                    {selectedNewBalance && selectedExistingItem ? (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
                        {selectedNewBalance.availableSerials.length > 0 ? (
                          <>
                            Already on this site: <strong>{selectedExistingItem.qty}</strong> serial(s). Selected serials will be{" "}
                            <strong>added to the existing {selectedNewBalance.materialName} row</strong> (no duplicate row created).
                          </>
                        ) : (
                          <>
                            Already on this site: <strong>{selectedExistingItem.qty} {selectedNewBalance.unit}</strong>. Adding{" "}
                            <strong>{Math.max(0, Number(newMatQty) || 0)}</strong> will update it to{" "}
                            <strong>{selectedExistingItem.qty + Math.max(0, Number(newMatQty) || 0)} {selectedNewBalance.unit}</strong>{" "}
                            ({Math.max(0, selectedNewBalance.availableQty - Math.max(0, Number(newMatQty) || 0))} {selectedNewBalance.unit} left in stock).
                          </>
                        )}
                      </div>
                    ) : null}

                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowAddForm(false)}
                        disabled={addingNew}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="bg-gradient-primary-button text-white hover:opacity-90"
                        disabled={!selectedNewBalance || addingNew}
                        onClick={() => void handleAddNewMaterial()}
                      >
                        {addingNew ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        Add to Site
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {/* Allocated Material Lines */}
            <div className="space-y-2.5">
              {site.items.map((item) => {
                const isSerialized = (item.serialNos?.length ?? 0) > 0
                const bal = balanceByMat.get(normMat(item.materialName))
                const availQty = bal?.availableQty ?? 0
                const availSerials = bal?.availableSerials ?? []
                const unit = item.unit ?? bal?.unit ?? "Nos"
                const isBusy = busyId === item.id
                const draftVal = qtyDrafts[item.id] ?? String(item.qty)
                const parsedDraft = Number(draftVal)
                const qtyDirty = !isSerialized && Number.isFinite(parsedDraft) && parsedDraft !== item.qty

                return (
                  <div
                    key={item.id}
                    className={cn(
                      "rounded-xl border bg-card p-3.5 transition-all",
                      highlightedMat === normMat(item.materialName)
                        ? "border-emerald-500 ring-2 ring-emerald-200 bg-emerald-50/40"
                        : isSerialized
                          ? "border-primary/25"
                          : "border-border",
                      isBusy && "opacity-70",
                    )}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">{item.materialName}</span>
                          <Badge variant="secondary" className="rounded-md text-[11px] font-medium tabular-nums">
                            {item.qty} {unit}
                          </Badge>
                          {editable ? (
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                              {isSerialized
                                ? `${availSerials.length} more serial${availSerials.length === 1 ? "" : "s"} available`
                                : `${availQty} ${unit} in stock`}
                            </span>
                          ) : null}
                        </div>

                        {isSerialized ? (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {item.serialNos.map((sn) => (
                              <span
                                key={sn}
                                className="inline-flex items-center gap-1 rounded border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground"
                              >
                                {sn}
                                {editable ? (
                                  <button
                                    type="button"
                                    title={`Remove ${sn} and return to available stock`}
                                    disabled={isBusy}
                                    onClick={() =>
                                      void updateSerials(
                                        item,
                                        item.serialNos.filter((s) => s !== sn),
                                        "Serial removed & returned to stock",
                                      )
                                    }
                                    className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive transition-colors"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                ) : null}
                              </span>
                            ))}

                            {editable && availSerials.length > 0 ? (
                              addingSerialFor === item.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <Select value={serialPickValue} onValueChange={setSerialPickValue}>
                                    <SelectTrigger className="h-7 w-40 text-xs font-mono">
                                      <SelectValue placeholder="Pick serial..." />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {availSerials.map((sn) => (
                                        <SelectItem key={sn} value={sn} className="font-mono text-xs">
                                          {sn}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  <Button
                                    type="button"
                                    size="sm"
                                    className="h-7 px-2 text-xs bg-gradient-primary-button text-white"
                                    disabled={!serialPickValue || isBusy}
                                    onClick={() =>
                                      void updateSerials(
                                        item,
                                        [...item.serialNos, serialPickValue],
                                        "Serial added to site",
                                      )
                                    }
                                  >
                                    Add
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-1.5"
                                    onClick={() => {
                                      setAddingSerialFor(null)
                                      setSerialPickValue("")
                                    }}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setAddingSerialFor(item.id)
                                    setSerialPickValue("")
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-dashed border-primary/50 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10 transition-colors"
                                >
                                  <Plus className="h-3 w-3" />
                                  Add Serial
                                </button>
                              )
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {/* Controls for editable lines */}
                      {editable ? (
                        <div className="flex shrink-0 items-center gap-2">
                          {!isSerialized ? (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-8 w-8 rounded-lg"
                                disabled={isBusy || (Number(draftVal) || item.qty) <= 1}
                                onClick={() => {
                                  const next = Math.max(1, (Number(draftVal) || item.qty) - 1)
                                  setQtyDrafts((prev) => ({ ...prev, [item.id]: String(next) }))
                                }}
                                title="Decrease qty"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </Button>
                              <Input
                                type="number"
                                min={1}
                                max={item.qty + availQty}
                                value={draftVal}
                                disabled={isBusy}
                                onChange={(e) =>
                                  setQtyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                                }
                                className="h-8 w-16 text-center text-sm tabular-nums"
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-8 w-8 rounded-lg"
                                disabled={isBusy || (Number(draftVal) || item.qty) >= item.qty + availQty}
                                onClick={() => {
                                  const next = (Number(draftVal) || item.qty) + 1
                                  setQtyDrafts((prev) => ({ ...prev, [item.id]: String(next) }))
                                }}
                                title="Increase qty"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </Button>
                              {qtyDirty ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-8 rounded-lg bg-gradient-primary-button px-2.5 text-xs text-white hover:opacity-90"
                                  disabled={isBusy}
                                  onClick={() => void updateQty(item, parsedDraft)}
                                >
                                  {isBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <>
                                      <Save className="mr-1 h-3.5 w-3.5" />
                                      Save
                                    </>
                                  )}
                                </Button>
                              ) : null}
                            </div>
                          ) : null}

                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
                            disabled={isBusy}
                            title="Remove material & return to available stock"
                            onClick={() => setRemoveTarget(item)}
                          >
                            {isBusy ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Trash2 className="h-4 w-4" />
                            )}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(removeTarget)} onOpenChange={(o) => !o && setRemoveTarget(null)}>
        <AlertDialogContent className="font-sans">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove material &amp; return to stock?</AlertDialogTitle>
            <AlertDialogDescription>
              {removeTarget ? (
                <>
                  Remove <strong>{removeTarget.materialName}</strong> ({removeTarget.qty}{" "}
                  {removeTarget.unit ?? "Nos"}
                  {removeTarget.serialNos.length > 0
                    ? ` · ${removeTarget.serialNos.join(", ")}`
                    : ""}
                  ) from <strong>{site.beneficiaryName}</strong>? It will immediately be added back to your
                  section&apos;s available stock.
                </>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(busyId)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void confirmRemoveItem()}
              disabled={Boolean(busyId)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remove &amp; Return to Stock
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
