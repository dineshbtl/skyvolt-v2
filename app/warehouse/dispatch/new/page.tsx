"use client"

import type React from "react"
import { safeRandomUUID } from "@/lib/safe-uuid"
import { useEffect, useMemo, useRef, useState } from "react"
import { useFormDraft } from "@/lib/store/use-form-draft"
import { DraftBanner } from "@/components/draft-banner"
import { OutwardHierarchyPanel } from "@/components/warehouse/outward-hierarchy-panel"
import { SectionManualMapPanel } from "@/components/warehouse/section-manual-map-panel"
import { isSerializedMaterialName } from "@/lib/hierarchy/material-mapping-parser"
import { useRole } from "@/contexts/role-context"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { INWARD_TEMPLATE_HEADERS, parseInwardExcelRows } from "@/lib/hierarchy/inward-excel-parser"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ArrowLeft, Download, FileSpreadsheet, Plus, Trash2, Loader2 } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "@/hooks/use-toast"
import {
  createDispatch,
  getWarehouseStockBalances,
  listDispatches,
  listInwards,
  listMaterialDefinitions,
  listReturns,
  listSupplierReturns,
  listWarehouses,
} from "@/lib/supabase/warehouse"
import { buildAvailableSerialsAtWarehouse, normalizeMaterial } from "@/lib/inventory/stock-validation"
import {
  DEFAULT_WAREHOUSE_ID,
  DEFAULT_WAREHOUSES,
  type MaterialDispatch,
  type MaterialInward,
  type MaterialReturn,
  type SupplierMaterialReturn,
  type Warehouse,
  type WarehouseItem,
} from "@/lib/store/warehouse"
import type { MaterialDefinition } from "@/lib/supabase/warehouse"

type StockFlowSnapshot = {
  inwards: MaterialInward[]
  dispatches: MaterialDispatch[]
  returns: MaterialReturn[]
  supplierRmas: SupplierMaterialReturn[]
}

const VEHICLE_TYPES = ["Tempo", "Pickup", "Truck", "Auto"]

const today = new Date().toISOString().split("T")[0]

interface ItemRow {
  id: string
  materialName: string
  quantity: string
  unit: string
  serialNos: string
}

function newItemRow(): ItemRow {
  return { id: safeRandomUUID(), materialName: "", quantity: "", unit: "Nos", serialNos: "" }
}

function parseSerialInput(input: string): string[] {
  return [...new Set(input.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))]
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeDriverMobileInput(value: string): string {
  return value.replace(/\D/g, "").slice(0, 10)
}

function getNextDcNumberFromList(dcNumbers: string[]): string {
  let max = 0
  for (const dc of dcNumbers) {
    const m = /^DC-(\d+)$/.exec(dc.trim())
    if (m) max = Math.max(max, Number.parseInt(m[1], 10))
  }
  return `DC-${(max + 1).toString().padStart(3, "0")}`
}

export default function NewDispatchPage() {
  const router = useRouter()
  const { role } = useRole()
  const isSupervisor = role === "supervisor"
  const isVillageSupervisor = role === "village_supervisor"
  const [selectedSection, setSelectedSection] = useState("")
  const [sectionOptions, setSectionOptions] = useState<
    Array<{ id: string; name: string; code: string; supervisors: Array<{ id: string; name: string }> }>
  >([])
  const [sourceSectionName, setSourceSectionName] = useState("")
  const [selectedVillageBlock, setSelectedVillageBlock] = useState("")
  const [villageBlockOptions, setVillageBlockOptions] = useState<
    Array<{ name: string; count: number; supervisors: string[] }>
  >([])
  const [isSubmitting, setIsSubmitting] = useState(false)

  // Section 1 — DC Details
  const [dcNumber, setDcNumber] = useState("")
  const [dispatchDate, setDispatchDate] = useState(today)

  // Section 2 — Vehicle Details
  const [vehicleNo, setVehicleNo] = useState("")
  const [driverName, setDriverName] = useState("")
  const [driverMobile, setDriverMobile] = useState("")
  const [vehicleType, setVehicleType] = useState("Tempo")
  const [fromLocation, setFromLocation] = useState("Kurnool Central Warehouse")
  const [toLocation, setToLocation] = useState("")

  // Section 3 — Items
  const [items, setItems] = useState<ItemRow[]>([newItemRow()])
  const [materialOptions, setMaterialOptions] = useState<MaterialDefinition[]>([])
  const [availableSerialsByMaterial, setAvailableSerialsByMaterial] = useState<Record<string, string[]>>({})
  const [availableQtyByMaterial, setAvailableQtyByMaterial] = useState<Record<string, number>>({})
  const [serialSearchByRow, setSerialSearchByRow] = useState<Record<string, string>>({})
  const [stockFlow, setStockFlow] = useState<StockFlowSnapshot | null>(null)
  const [dispatchExcelImporting, setDispatchExcelImporting] = useState(false)
  const [dispatchTemplateDialogOpen, setDispatchTemplateDialogOpen] = useState(false)
  const [autoFillDispatchSerials, setAutoFillDispatchSerials] = useState(false)
  const [dispatchExcelSummary, setDispatchExcelSummary] = useState<{
    fileName: string
    itemCount: number
    serialCount: number
    errors: string[]
    warnings: string[]
  } | null>(null)

  // Section 4 — Notes
  const [notes, setNotes] = useState("")
  // Render the dropdown immediately with seeded options; we refresh from DB in the background.
  const [warehouseOptions, setWarehouseOptions] = useState<Warehouse[]>(DEFAULT_WAREHOUSES)
  /** Dispatch source warehouse — serial validation uses this location (default: Kurnool). */
  const [warehouseId, setWarehouseId] = useState<string>(DEFAULT_WAREHOUSE_ID)

  // Persist text fields so a hung save / refresh doesn't drop a long DC entry.
  const draftPayload = useMemo(
    () => ({
      dcNumber,
      dispatchDate,
      vehicleNo,
      driverName,
      driverMobile,
      vehicleType,
      fromLocation,
      toLocation,
      items,
      notes,
      warehouseId,
    }),
    [
      dcNumber,
      dispatchDate,
      vehicleNo,
      driverName,
      driverMobile,
      vehicleType,
      fromLocation,
      toLocation,
      items,
      notes,
      warehouseId,
    ],
  )
  const dispatchDraft = useFormDraft<typeof draftPayload>("warehouse.dispatch.new", draftPayload)
  const [draftBannerOpen, setDraftBannerOpen] = useState(false)
  const [draftBannerSavedAt, setDraftBannerSavedAt] = useState<string | null>(null)
  const draftCheckedRef = useRef(false)

  useEffect(() => {
    if (draftCheckedRef.current) return
    draftCheckedRef.current = true
    if (dispatchDraft.hasDraft()) {
      setDraftBannerSavedAt(dispatchDraft.peekSavedAt())
      setDraftBannerOpen(true)
    }
  }, [dispatchDraft])

  const handleRestoreDraft = () => {
    const d = dispatchDraft.restore()
    if (d) {
      setDcNumber(d.dcNumber ?? "")
      setDispatchDate(d.dispatchDate ?? today)
      setVehicleNo(d.vehicleNo ?? "")
      setDriverName(d.driverName ?? "")
      setDriverMobile(d.driverMobile ?? "")
      setVehicleType(d.vehicleType ?? "Tempo")
      setFromLocation(d.fromLocation ?? "Kurnool Central Warehouse")
      setToLocation(d.toLocation ?? "")
      if (Array.isArray(d.items) && d.items.length > 0) setItems(d.items)
      setNotes(d.notes ?? "")
      setWarehouseId(d.warehouseId ?? DEFAULT_WAREHOUSE_ID)
    }
    setDraftBannerOpen(false)
    toast({ title: "Draft restored" })
  }

  const handleDiscardDraft = () => {
    dispatchDraft.clear()
    setDraftBannerOpen(false)
  }

  useEffect(() => {
    let cancelled = false
    void listWarehouses()
      .then((rows) => {
        if (cancelled || !rows?.length) return
        setWarehouseOptions(rows)
      })
      .catch(() => {
        /* keep seeded fallback list */
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (isVillageSupervisor) return
    let cancelled = false
    void (async () => {
      try {
        const headers = await buildAuthHeaders(false)
        const res = await fetch("/api/sections", { headers })
        if (!res.ok) return
        const json = (await res.json()) as {
          sections?: Array<{ id: string; name: string; code: string; supervisors: Array<{ id: string; name: string }> }>
        }
        if (cancelled) return
        const list = json.sections ?? []
        setSectionOptions(list)
        if (isSupervisor && list.length > 0) {
          setSourceSectionName((prev) => prev || list[0].name)
          setFromLocation((prev) =>
            !prev || prev === "Kurnool Central Warehouse" ? `Section: ${list[0].name}` : prev,
          )
        }
      } catch {
        // non-blocking
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isSupervisor, isVillageSupervisor])

  // For Section Supervisor: load received section stock (serials & qty) + village blocks inside their section
  useEffect(() => {
    if (!isSupervisor) return
    let cancelled = false
    void (async () => {
      try {
        const headers = await buildAuthHeaders(true)
        const secParam = sourceSectionName ? `?sectionId=${encodeURIComponent(sourceSectionName)}` : ""
        const [ovRes, blkRes] = await Promise.all([
          fetch(`/api/material-flow/overview${secParam}`, { headers }),
          fetch(`/api/blocks${secParam}`, { headers }),
        ])
        if (cancelled) return
        if (ovRes.ok) {
          const ov = (await ovRes.json()) as {
            sectionBalances?: Array<{
              sectionName: string
              balances: Array<{
                materialName: string
                availableQty: number
                availableSerials: string[]
              }>
            }>
          }
          const active =
            ov.sectionBalances?.find((s) => s.sectionName === sourceSectionName)?.balances ??
            ov.sectionBalances?.[0]?.balances ??
            []
          const sMap: Record<string, string[]> = {}
          const qMap: Record<string, number> = {}
          for (const b of active) {
            const k = normalizeKey(b.materialName)
            sMap[k] = [...(b.availableSerials ?? [])].sort((a, b2) => a.localeCompare(b2))
            qMap[k] = b.availableQty
          }
          setAvailableSerialsByMaterial(sMap)
          setAvailableQtyByMaterial(qMap)
        }
        if (blkRes.ok) {
          const blk = (await blkRes.json()) as {
            blocks?: Array<{ name: string; count: number; supervisors: Array<{ name: string }> }>
          }
          // Only list created blocks — never individual ungrouped villages
          const namedBlocks = (blk.blocks ?? []).map((b) => ({
            name: b.name,
            count: b.count,
            supervisors: b.supervisors.map((s) => s.name),
          }))
          setVillageBlockOptions(namedBlocks)
        }
      } catch {
        // non-blocking
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isSupervisor, sourceSectionName])

  useEffect(() => {
    if (warehouseOptions.length === 0) return
    setWarehouseId((current) =>
      warehouseOptions.some((w) => w.id === current)
        ? current
        : warehouseOptions.find((w) => w.id === DEFAULT_WAREHOUSE_ID)?.id ?? warehouseOptions[0].id
    )
  }, [warehouseOptions])

  useEffect(() => {
    void Promise.all([
      listMaterialDefinitions(),
      listInwards(),
      listDispatches(),
      listReturns(),
      listSupplierReturns(),
    ])
      .then(([materials, inwards, dispatches, returnsData, supplierRmas]) => {
        setMaterialOptions(materials)
        setDcNumber(getNextDcNumberFromList(dispatches.map((d) => d.dcNumber)))
        setStockFlow({ inwards, dispatches, returns: returnsData, supplierRmas })
      })
      .catch(() => {
        toast({
          title: "Material master unavailable",
          description: "Could not load material/serial availability. Please try again.",
          variant: "destructive",
        })
      })
  }, [])

  useEffect(() => {
    if (isSupervisor) return
    if (!stockFlow) return
    const { inwards, dispatches, returns, supplierRmas } = stockFlow
    const avail = buildAvailableSerialsAtWarehouse(
      warehouseId,
      inwards,
      dispatches,
      returns,
      supplierRmas.map((r) => ({ fromWarehouseId: r.fromWarehouseId, items: r.items }))
    )
    const availableMap: Record<string, string[]> = {}
    for (const m of materialOptions) {
      const k = normalizeKey(m.name)
      const set = avail.get(normalizeMaterial(m.name))
      availableMap[k] = set ? [...set].sort((a, b) => a.localeCompare(b)) : []
    }
    for (const [matNorm, set] of avail.entries()) {
      if (availableMap[matNorm] === undefined) {
        availableMap[matNorm] = [...set].sort((a, b) => a.localeCompare(b))
      }
    }
    setAvailableSerialsByMaterial(availableMap)

    void getWarehouseStockBalances(warehouseId)
      .then((rows) => {
        const qtyMap: Record<string, number> = {}
        for (const row of rows) {
          qtyMap[normalizeKey(row.material)] = row.qty
        }
        setAvailableQtyByMaterial(qtyMap)
      })
      .catch(() => {
        setAvailableQtyByMaterial({})
      })
  }, [stockFlow, warehouseId, materialOptions])

  const addItem = () => setItems((prev) => [...prev, newItemRow()])

  const updateItem = (id: string, field: keyof ItemRow, value: string) => {
    setItems((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)))
  }

  const removeItem = (id: string) => {
    setSerialSearchByRow((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setItems((prev) => {
      if (prev.length > 1) return prev.filter((r) => r.id !== id)
      return prev.map((r) =>
        r.id === id ? { id: r.id, materialName: "", quantity: "", unit: "Nos", serialNos: "" } : r
      )
    })
  }

  const setRowSerials = (rowId: string, serials: string[]) => {
    const uniqueSerials = [...new Set(serials.map((s) => s.trim()).filter(Boolean))]
    setItems((prev) => prev.map((r) => (r.id === rowId ? { ...r, serialNos: uniqueSerials.join("\n"), quantity: uniqueSerials.length > 0 ? String(uniqueSerials.length) : r.quantity } : r)))
  }

  const toggleRowSerial = (rowId: string, serial: string) => {
    const row = items.find((x) => x.id === rowId)
    if (!row) return
    const current = parseSerialInput(row.serialNos)
    const hasSerial = current.some((s) => normalizeKey(s) === normalizeKey(serial))
    const next = hasSerial ? current.filter((s) => normalizeKey(s) !== normalizeKey(serial)) : [...current, serial]
    setRowSerials(rowId, next)
    setSerialSearchByRow((prev) => ({ ...prev, [rowId]: "" }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!dispatchDate) {
      toast({ title: "Dispatch date is required", variant: "destructive" })
      return
    }
    if (driverMobile && !/^\d{10}$/.test(driverMobile)) {
      toast({
        title: "Invalid driver mobile number",
        description: "Enter exactly 10 digits.",
        variant: "destructive",
      })
      return
    }

    const validItems = items.filter(
      (r) => r.materialName.trim() && Number(r.quantity) > 0
    )
    if (validItems.length === 0) {
      toast({
        title: "At least one item required",
        description: "Add a material with name and quantity > 0.",
        variant: "destructive",
      })
      return
    }

    const payload: WarehouseItem[] = validItems.map((r) => {
      const serials = parseSerialInput(r.serialNos)
      const qty = serials.length > 0 ? Math.max(Number(r.quantity), serials.length) : Number(r.quantity)
      return {
        name: r.materialName.trim(),
        qty,
        unit: r.unit || "Nos",
        serialNos: serials.length > 0 ? serials : undefined,
      }
    })

    if (isSupervisor) {
      if (!sourceSectionName) {
        toast({ title: "Select your source section", variant: "destructive" })
        return
      }
      if (!selectedVillageBlock.trim()) {
        toast({ title: "Select the target Village / Block", variant: "destructive" })
        return
      }
      setIsSubmitting(true)
      try {
        const headers = await buildAuthHeaders(true)
        const res = await fetch("/api/material-flow/dispatch-to-village", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            sectionId: sourceSectionName,
            toVillageBlock: selectedVillageBlock.trim(),
            dcNumber: dcNumber.trim() || undefined,
            dispatchDate,
            vehicleNo: vehicleNo.trim() || undefined,
            driverName: driverName.trim() || undefined,
            driverMobile: driverMobile.trim() || undefined,
            vehicleType,
            notes: notes.trim() || undefined,
            items: payload,
          }),
        })
        const json = (await res.json()) as { error?: string; dispatch?: { id?: string } }
        if (!res.ok) throw new Error(json.error || "Could not create dispatch")
        dispatchDraft.clear()
        toast({
          title: "Dispatched to Village Block",
          description: `DC ${json.dispatch?.id ?? dcNumber.trim()} sent to ${selectedVillageBlock.trim()}.`,
        })
        router.push("/warehouse/dispatch")
      } catch (err) {
        toast({
          title: "Could not create dispatch",
          description: err instanceof Error ? err.message : "Please try again.",
          variant: "destructive",
        })
      } finally {
        setIsSubmitting(false)
      }
      return
    }

    const finalToLocation = selectedSection.trim()
      ? `SECTION:${selectedSection.trim()}`
      : toLocation.trim()

    setIsSubmitting(true)
    try {
      await createDispatch({
        dcNumber: dcNumber.trim(),
        dispatchDate,
        vehicleNo: vehicleNo.trim(),
        driverName: driverName.trim(),
        driverMobile: driverMobile.trim(),
        vehicleType,
        fromLocation: fromLocation.trim(),
        toLocation: finalToLocation,
        fromWarehouseId: warehouseId.trim() || undefined,
        toWarehouseId: undefined,
        notes: notes.trim() || undefined,
        status: "dispatched",
        items: payload,
      })
      dispatchDraft.clear()
      toast({ title: "Dispatch created", description: `DC ${dcNumber.trim()} saved successfully.` })
      router.push("/warehouse/dispatch")
    } catch (err) {
      toast({
        title: "Could not create dispatch",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDownloadDispatchTemplate = async () => {
    try {
      const XLSX = await import("xlsx")
      const wb = XLSX.utils.book_new()
      const headers = [...INWARD_TEMPLATE_HEADERS, "Available Stock / Format"]
      const sheetRows: unknown[][] = [headers]

      for (const m of materialOptions) {
        const key = normalizeKey(m.name)
        const availQty = availableQtyByMaterial[key] ?? 0
        const availSerials = availableSerialsByMaterial[key] ?? []
        const needsSerial = isSerializedMaterialName(m.name)
        const prefillSerials =
          needsSerial && autoFillDispatchSerials && availSerials.length > 0
            ? availSerials.join(", ")
            : ""
        const prefillQty =
          needsSerial && autoFillDispatchSerials && availSerials.length > 0
            ? availSerials.length
            : ""
        const note = needsSerial
          ? `Avail: ${availQty} ${m.unit || "Nos"} — Yes, comma-separated (Panels / Inverter / Structure)`
          : `Avail: ${availQty} ${m.unit || "Nos"} — No serial needed (Qty only)`
        sheetRows.push([m.name, prefillQty, m.unit || "Nos", prefillSerials, note])
      }

      const ws = XLSX.utils.aoa_to_sheet(sheetRows)
      ws["!cols"] = [{ wch: 34 }, { wch: 10 }, { wch: 10 }, { wch: 52 }, { wch: 58 }]
      XLSX.utils.book_append_sheet(wb, ws, "Dispatch Items")

      const availRows: unknown[][] = [["Material", "Unit", "Available Qty", "Available Serial Number"]]
      for (const m of materialOptions) {
        const key = normalizeKey(m.name)
        const availQty = availableQtyByMaterial[key] ?? 0
        const availSerials = availableSerialsByMaterial[key] ?? []
        if (isSerializedMaterialName(m.name) && availSerials.length > 0) {
          for (const sn of availSerials) {
            availRows.push([m.name, m.unit || "Nos", availQty, sn])
          }
        } else if (availQty > 0) {
          availRows.push([
            m.name,
            m.unit || "Nos",
            availQty,
            isSerializedMaterialName(m.name) ? "(no serials available)" : "(no serial needed)",
          ])
        }
      }
      const wsAvail = XLSX.utils.aoa_to_sheet(availRows)
      wsAvail["!cols"] = [{ wch: 34 }, { wch: 10 }, { wch: 14 }, { wch: 36 }]
      XLSX.utils.book_append_sheet(wb, wsAvail, "Available Stock")

      const sampleRows: unknown[][] = [
        INWARD_TEMPLATE_HEADERS,
        ["Solar PV Module", 4, "Nos", "PNL-001, PNL-002, PNL-003, PNL-004"],
        ["Inverter", 1, "Nos", "INV-001"],
        ["Structure", 1, "Nos", "STR-001"],
        ["PVC PIPE", 20, "Nos", ""],
      ]
      const wsSample = XLSX.utils.aoa_to_sheet(sampleRows)
      wsSample["!cols"] = [{ wch: 34 }, { wch: 10 }, { wch: 10 }, { wch: 48 }]
      XLSX.utils.book_append_sheet(wb, wsSample, "Sample Example")

      const slug = (selectedSection || warehouseId || "dispatch").replace(/[^a-z0-9]+/gi, "_")
      XLSX.writeFile(wb, `${slug}_dispatch_template.xlsx`)
      setDispatchTemplateDialogOpen(false)
      toast({
        title: "Dispatch template downloaded",
        description: autoFillDispatchSerials
          ? "Pre-filled available serials for Panels, Inverter & Structure from the selected warehouse."
          : "Included all materials + Available Stock & Sample Example sheets.",
      })
    } catch (err) {
      toast({
        title: "Template download failed",
        description: err instanceof Error ? err.message : "Could not generate Excel file.",
        variant: "destructive",
      })
    }
  }

  const handleUploadDispatchExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

    setDispatchExcelImporting(true)
    setDispatchExcelSummary(null)
    try {
      const XLSX = await import("xlsx")
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: "array" })
      const sheet = wb.Sheets[wb.SheetNames[0]]
      if (!sheet) throw new Error("Excel file has no sheets.")
      const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" })
      const parsed = parseInwardExcelRows(
        grid,
        materialOptions.map((m) => ({ name: m.name, unit: m.unit })),
      )

      const stockErrors = [...parsed.errors]
      for (const it of parsed.items) {
        const key = normalizeKey(it.materialName)
        const availQty = availableQtyByMaterial[key] ?? 0
        if (it.qty > availQty) {
          stockErrors.push(
            `${it.materialName}: requested ${it.qty} ${it.unit}, only ${availQty} ${it.unit} available in warehouse.`,
          )
        }
        if (it.requiresSerial && it.serialNos.length > 0) {
          const availSet = new Set((availableSerialsByMaterial[key] ?? []).map(normalizeKey))
          const missing = it.serialNos.filter((sn) => !availSet.has(normalizeKey(sn)))
          if (missing.length > 0) {
            stockErrors.push(
              `${it.materialName}: serial(s) not available in warehouse — ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ` (+${missing.length - 8} more)` : ""}.`,
            )
          }
        }
      }

      const totalSerials = parsed.items.reduce((sum, it) => sum + it.serialNos.length, 0)
      setDispatchExcelSummary({
        fileName: file.name,
        itemCount: parsed.items.length,
        serialCount: totalSerials,
        errors: stockErrors,
        warnings: parsed.warnings,
      })

      if (parsed.items.length === 0) {
        toast({
          title: "No valid dispatch items found",
          description: stockErrors[0] || "Check Sheet 1 columns and try again.",
          variant: "destructive",
        })
        return
      }

      const importedRows: ItemRow[] = parsed.items.map((it) => ({
        id: safeRandomUUID(),
        materialName: it.materialName,
        quantity: String(it.qty),
        unit: it.unit || "Nos",
        serialNos: it.requiresSerial ? it.serialNos.join("\n") : "",
      }))

      setItems((prev) => {
        const hasExisting = prev.some(
          (r) => r.materialName.trim() || Number(r.quantity) > 0 || r.serialNos.trim(),
        )
        if (!hasExisting) return importedRows
        return [...prev, ...importedRows]
      })

      toast({
        title: "Excel imported into dispatch",
        description:
          stockErrors.length > 0
            ? `Loaded ${parsed.items.length} item(s) — fix ${stockErrors.length} stock/serial warning(s) above before creating DC.`
            : `Loaded ${parsed.items.length} item(s)${totalSerials > 0 ? ` (${totalSerials} serials)` : ""}. Review and click Create Dispatch.`,
        variant: stockErrors.length > 0 ? "destructive" : undefined,
      })
    } catch (err) {
      toast({
        title: "Could not read Excel",
        description: err instanceof Error ? err.message : "Invalid file format.",
        variant: "destructive",
      })
    } finally {
      setDispatchExcelImporting(false)
    }
  }

  return (
    <div className="w-full px-3 py-4 pb-28 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <main className="mx-auto max-w-6xl">
        {/* Top nav bar */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-muted/40 px-4 py-3">
          <Link href="/warehouse/dispatch">
            <Button variant="ghost" className="text-foreground hover:bg-accent">
              <ArrowLeft className="mr-2 h-4 w-4" />
              {isSupervisor ? "Back to Site Mapping" : "Back to Dispatch"}
            </Button>
          </Link>
          <div className="flex gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => router.push("/warehouse/dispatch")}
              className="border-border text-foreground"
            >
              Cancel
            </Button>
            {!isVillageSupervisor && !isSupervisor ? (
              <Button
                type="submit"
                form="dispatch-new-form"
                disabled={isSubmitting}
                className="hidden min-w-[160px] bg-green-600 text-white hover:bg-green-700 sm:inline-flex"
              >
                {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isSubmitting ? "Saving..." : "Create Dispatch"}
              </Button>
            ) : null}
          </div>
        </div>

        <h1 className="mb-5 text-xl font-bold text-foreground sm:mb-6 sm:text-2xl">
          {isSupervisor
            ? "Manual Site Material Mapping"
            : isVillageSupervisor
              ? "Outward / Map Material to Location"
              : "New Material Dispatch"}
        </h1>

        {isSupervisor ? (
          <SectionManualMapPanel />
        ) : isVillageSupervisor ? (
          <OutwardHierarchyPanel mode="village_to_location" />
        ) : (
          <>
        {draftBannerOpen ? (
          <div className="mb-4">
            <DraftBanner
              savedAt={draftBannerSavedAt}
              onRestore={handleRestoreDraft}
              onDiscard={handleDiscardDraft}
              hint=""
            />
          </div>
        ) : null}

        <form id="dispatch-new-form" onSubmit={handleSubmit} className="space-y-6">
          {/* Section 1 — DC Details */}
          <Card className="border-border bg-card shadow-sm rounded-xl">
            <CardHeader>
              <CardTitle className="text-lg">DC Details</CardTitle>
              <p className="text-sm text-muted-foreground">Delivery challan number and date</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <Label htmlFor="dcNumber" className="text-foreground">DC Number (Auto)</Label>
                  <Input
                    id="dcNumber"
                    value={dcNumber}
                    readOnly
                    className="mt-2 border-border bg-muted text-muted-foreground"
                  />
                </div>
                <div>
                  <Label htmlFor="dispatchDate" className="text-foreground">Dispatch Date *</Label>
                  <Input
                    id="dispatchDate"
                    type="date"
                    value={dispatchDate}
                    onChange={(e) => setDispatchDate(e.target.value)}
                    className="mt-2 border-border bg-background"
                    required
                  />
                </div>
                {isSupervisor ? (
                  <div>
                    <Label htmlFor="sourceSection">From Section</Label>
                    <Select
                      value={sourceSectionName}
                      onValueChange={(val) => {
                        setSourceSectionName(val)
                        setFromLocation(`Section: ${val}`)
                        setSelectedVillageBlock("")
                      }}
                    >
                      <SelectTrigger id="sourceSection" className="mt-2">
                        <SelectValue placeholder="Select your section" />
                      </SelectTrigger>
                      <SelectContent>
                        {sectionOptions.map((s) => (
                          <SelectItem key={s.id} value={s.name}>
                            {s.name} ({s.code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Serial picker shows only received stock in this section.
                    </p>
                  </div>
                ) : (
                <div>
                  <Label htmlFor="dispatchWarehouse">Warehouse</Label>
                  <Select value={warehouseId} onValueChange={setWarehouseId}>
                    <SelectTrigger id="dispatchWarehouse" className="mt-2">
                      <SelectValue placeholder="Select warehouse" />
                    </SelectTrigger>
                    <SelectContent>
                      {warehouseOptions.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name} ({w.id})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Stock and serial checks use this warehouse as the dispatch source.
                  </p>
                </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Section 2 — Vehicle Details */}
          <Card className="border-border bg-card shadow-sm rounded-xl">
            <CardHeader>
              <CardTitle className="text-lg">Vehicle Details</CardTitle>
              <p className="text-sm text-muted-foreground">Transport and route information</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <Label htmlFor="vehicleNo" className="text-foreground">Vehicle No</Label>
                  <Input
                    id="vehicleNo"
                    value={vehicleNo}
                    onChange={(e) => setVehicleNo(e.target.value)}
                    placeholder="e.g. AP28AB1234"
                    className="mt-2 border-border bg-background"
                  />
                </div>
                <div>
                  <Label htmlFor="driverName" className="text-foreground">Driver Name</Label>
                  <Input
                    id="driverName"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="e.g. Ravi Kumar"
                    className="mt-2 border-border bg-background"
                  />
                </div>
                <div>
                  <Label htmlFor="driverMobile" className="text-foreground">Driver Mobile</Label>
                  <Input
                    id="driverMobile"
                    value={driverMobile}
                    onChange={(e) => setDriverMobile(normalizeDriverMobileInput(e.target.value))}
                    placeholder="e.g. 9876543210"
                    className="mt-2 border-border bg-background"
                    inputMode="numeric"
                    pattern="[0-9]{10}"
                    maxLength={10}
                  />
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <Label className="text-foreground">Vehicle Type</Label>
                  <Select value={vehicleType} onValueChange={setVehicleType}>
                    <SelectTrigger className="mt-2 border-border bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {VEHICLE_TYPES.map((v) => (
                        <SelectItem key={v} value={v}>{v}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="fromLocation" className="text-foreground">From Location</Label>
                  <Input
                    id="fromLocation"
                    value={fromLocation}
                    onChange={(e) => setFromLocation(e.target.value)}
                    className="mt-2 border-border bg-background"
                  />
                </div>
                {isSupervisor ? (
                  <div>
                    <Label htmlFor="toVillageBlock" className="text-foreground">To Block (Block / Village Supervisor) *</Label>
                    <Select
                      value={selectedVillageBlock || "__none__"}
                      onValueChange={(val) => {
                        if (val === "__none__") {
                          setSelectedVillageBlock("")
                        } else {
                          setSelectedVillageBlock(val)
                          setToLocation(val)
                        }
                      }}
                    >
                      <SelectTrigger id="toVillageBlock" className="mt-2 border-border bg-background">
                        <SelectValue placeholder="Select created block..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">— Select Created Block —</SelectItem>
                        {villageBlockOptions.length === 0 ? (
                          <SelectItem value="__empty" disabled>
                            No blocks created yet
                          </SelectItem>
                        ) : (
                          villageBlockOptions.map((v) => (
                            <SelectItem key={v.name} value={v.name}>
                              {v.name} ({v.count} site{v.count === 1 ? "" : "s"})
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    {selectedVillageBlock ? (() => {
                      const matched = villageBlockOptions.find((v) => v.name === selectedVillageBlock)
                      const sups = matched?.supervisors ?? []
                      return (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Block stock stays with <strong>{selectedVillageBlock}</strong>.{" "}
                          {sups.length > 0 ? (
                            <>Block / Village Supervisor: <span className="font-medium text-foreground">{sups.join(", ")}</span></>
                          ) : (
                            <span className="text-amber-600">No Block / Village Supervisor assigned yet (still safe to dispatch).</span>
                          )}
                        </p>
                      )
                    })() : (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Only created blocks appear here.{" "}
                        <Link href="/assignments/blocks" className="text-primary underline">
                          Create / manage blocks
                        </Link>
                      </p>
                    )}
                  </div>
                ) : (
                <div>
                  <Label htmlFor="toSection" className="text-foreground">To Section (Section Supervisor)</Label>
                  <Select
                    value={selectedSection || "__none__"}
                    onValueChange={(val) => {
                      if (val === "__none__") {
                        setSelectedSection("")
                      } else {
                        setSelectedSection(val)
                        setToLocation(val)
                      }
                    }}
                  >
                    <SelectTrigger id="toSection" className="mt-2 border-border bg-background">
                      <SelectValue placeholder="Select section (optional)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">— Manual / None —</SelectItem>
                      {sectionOptions.map((s) => (
                        <SelectItem key={s.id} value={s.name}>
                          {s.name} ({s.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {selectedSection ? (() => {
                    const matched = sectionOptions.find((s) => s.name === selectedSection)
                    const sups = matched?.supervisors ?? []
                    return (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Section Supervisor:{" "}
                        {sups.length > 0 ? (
                          <span className="font-medium text-foreground">{sups.map((u) => u.name).join(", ")}</span>
                        ) : (
                          <span className="text-amber-600">
                            Not assigned yet —{" "}
                            <Link href="/assignments/sections" className="underline">assign here</Link>
                          </span>
                        )}
                      </p>
                    )
                  })() : (
                    <p className="mt-1 text-xs text-muted-foreground">
                      When selected, only that section&apos;s supervisor receives this dispatch in Inward.
                    </p>
                  )}
                </div>
                )}
                <div>
                  <Label htmlFor="toLocation" className="text-foreground">To Location</Label>
                  <Input
                    id="toLocation"
                    value={toLocation}
                    onChange={(e) => {
                      setToLocation(e.target.value)
                      if (selectedSection && e.target.value !== selectedSection) {
                        setSelectedSection("")
                      }
                    }}
                    placeholder="e.g. village name"
                    className="mt-2 border-border bg-background"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Section 3 — Items */}
          <Card className="border-border bg-card shadow-sm rounded-xl">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-lg">Items</CardTitle>
                  <p className="text-sm text-muted-foreground">
                    Add materials manually or bulk-upload via Excel (serials needed only for Panels, Inverter &amp; Structure)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setAutoFillDispatchSerials(false)
                      setDispatchTemplateDialogOpen(true)
                    }}
                  >
                    <Download className="mr-1.5 h-4 w-4" />
                    Template
                  </Button>
                  <label
                    className={`inline-flex items-center justify-center rounded-md border border-input bg-background px-3 h-9 text-sm font-medium shadow-sm transition hover:bg-accent hover:text-accent-foreground ${dispatchExcelImporting ? "opacity-50 pointer-events-none" : "cursor-pointer"}`}
                  >
                    {dispatchExcelImporting ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="mr-1.5 h-4 w-4 text-emerald-700" />
                    )}
                    {dispatchExcelImporting ? "Reading..." : "Upload Excel"}
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      disabled={dispatchExcelImporting}
                      onChange={(e) => void handleUploadDispatchExcel(e)}
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    onClick={addItem}
                    className="bg-green-600 text-white hover:bg-green-700"
                  >
                    <Plus className="mr-1.5 h-4 w-4" />
                    Add Item
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {dispatchExcelSummary ? (
                <div className="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      Imported from <span className="font-mono">{dispatchExcelSummary.fileName}</span>:{" "}
                      {dispatchExcelSummary.itemCount} material(s)
                      {dispatchExcelSummary.serialCount > 0
                        ? `, ${dispatchExcelSummary.serialCount} serial(s)`
                        : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDispatchExcelSummary(null)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      Dismiss
                    </button>
                  </div>
                  {dispatchExcelSummary.errors.length > 0 ? (
                    <ul className="list-disc pl-4 text-red-700 space-y-0.5">
                      {dispatchExcelSummary.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  ) : null}
                  {dispatchExcelSummary.warnings.length > 0 ? (
                    <ul className="list-disc pl-4 text-amber-700 space-y-0.5">
                      {dispatchExcelSummary.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              <div className="w-full overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="py-2 pr-3 text-left font-medium text-muted-foreground w-[34%]">Material Name</th>
                      <th className="py-2 pr-3 text-left font-medium text-muted-foreground w-[12%]">Qty</th>
                      <th className="py-2 pr-3 text-left font-medium text-muted-foreground w-[10%]">Unit</th>
                      <th className="py-2 pr-3 text-left font-medium text-muted-foreground">Serial Nos</th>
                      <th className="py-2 text-left font-medium text-muted-foreground w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {items.map((row) => {
                      const needsSerial = row.materialName.trim() ? isSerializedMaterialName(row.materialName) : false
                      return (
                      <tr key={row.id}>
                        <td className="align-top py-2 pr-3">
                          <Select
                            value={row.materialName}
                            onValueChange={(v) => {
                              updateItem(row.id, "materialName", v)
                              const selected = materialOptions.find((m) => m.name === v)
                              if (selected?.unit) updateItem(row.id, "unit", selected.unit)
                              if (!isSerializedMaterialName(v)) updateItem(row.id, "serialNos", "")
                              setSerialSearchByRow((prev) => ({ ...prev, [row.id]: "" }))
                            }}
                          >
                            <SelectTrigger className="h-10 border-border bg-background text-sm">
                              <SelectValue placeholder="Select material" />
                            </SelectTrigger>
                            <SelectContent>
                              {materialOptions.map((m) => (
                                <SelectItem key={m.id} value={m.name}>{m.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="align-top py-2 pr-3">
                          <Input
                            type="number"
                            min="0"
                            value={row.quantity}
                            onChange={(e) => updateItem(row.id, "quantity", e.target.value)}
                            className="h-10 border-border bg-background"
                            placeholder="0"
                          />
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            {row.materialName
                              ? `${availableQtyByMaterial[normalizeKey(row.materialName)] ?? 0} Qty available`
                              : "Select material to see available qty"}
                          </p>
                        </td>
                        <td className="align-top py-2 pr-3">
                          <Input
                            value={row.unit}
                            onChange={(e) => updateItem(row.id, "unit", e.target.value)}
                            className="h-10 border-border bg-background"
                          />
                        </td>
                        <td className="align-top py-2 pr-3">
                          {needsSerial ? (
                          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
                            <p className="text-[11px] font-medium text-muted-foreground">Serial Nos (one per line)</p>
                            <Textarea
                              value={row.serialNos}
                              onChange={(e) => {
                                const value = e.target.value
                                const serials = parseSerialInput(value)
                                updateItem(row.id, "serialNos", value)
                                if (serials.length > 0) updateItem(row.id, "quantity", String(serials.length))
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.stopPropagation()
                              }}
                              placeholder="Enter serial nos here (one per line)"
                              className="h-28 min-h-0 max-h-28 resize-none overflow-y-auto border-border bg-background text-xs"
                            />
                            {row.materialName ? (
                              <div className="space-y-2">
                                <Input
                                  value={serialSearchByRow[row.id] ?? ""}
                                  onChange={(e) => setSerialSearchByRow((prev) => ({ ...prev, [row.id]: e.target.value }))}
                                  placeholder="Search serial no..."
                                  className="h-8 border-border bg-background text-xs"
                                />
                                <div className="h-44 min-h-0 space-y-1 overflow-y-auto rounded border border-border bg-background p-2">
                                  {(availableSerialsByMaterial[normalizeKey(row.materialName)] ?? [])
                                    .filter((serial) => {
                                      const q = (serialSearchByRow[row.id] ?? "").trim().toLowerCase()
                                      return q.length === 0 ? true : serial.toLowerCase().includes(q)
                                    })
                                    .slice(0, 300)
                                    .map((serial) => {
                                      const selected = parseSerialInput(row.serialNos).some((s) => normalizeKey(s) === normalizeKey(serial))
                                      return (
                                        <label key={serial} className="flex cursor-pointer items-center gap-2 text-xs">
                                          <input
                                            type="checkbox"
                                            checked={selected}
                                            onChange={() => toggleRowSerial(row.id, serial)}
                                          />
                                          <span>{serial}</span>
                                        </label>
                                      )
                                    })}
                                </div>
                              </div>
                            ) : (
                              <p className="text-xs text-muted-foreground">Select material to load available serials and search.</p>
                            )}
                          </div>
                          ) : (
                            <div className="rounded-md border border-dashed border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                              {row.materialName.trim()
                                ? "Quantity only — no serial numbers needed (serials are required only for Panels, Inverter & Structure)."
                                : "Select a material."}
                            </div>
                          )}
                        </td>
                        <td className="align-top py-2 pl-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeItem(row.id)}
                            className="h-9 w-9 text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* Section 4 — Notes */}
          <Card className="border-border bg-card shadow-sm rounded-xl">
            <CardHeader>
              <CardTitle className="text-lg">Notes</CardTitle>
              <p className="text-sm text-muted-foreground">Optional remarks for this dispatch</p>
            </CardHeader>
            <CardContent>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Any additional notes or instructions…"
                rows={3}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-green-500 resize-none"
              />
            </CardContent>
          </Card>

          <div className="hidden justify-end gap-3 sm:flex">
            <Button type="button" variant="outline" onClick={() => router.push("/warehouse/dispatch")} className="border-border text-foreground">
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} className="min-w-[200px] bg-green-600 text-white hover:bg-green-700">
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isSubmitting ? "Saving..." : "Create Dispatch"}
            </Button>
          </div>
        </form>
          </>
        )}
      </main>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 p-3 backdrop-blur sm:hidden">
        <div className="mx-auto flex max-w-6xl gap-2">
          <Button type="button" variant="outline" onClick={() => router.push("/warehouse/dispatch")} className="flex-1">
            Cancel
          </Button>
          <Button type="submit" form="dispatch-new-form" disabled={isSubmitting} className="flex-1 bg-green-600 text-white hover:bg-green-700">
            {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isSubmitting ? "Saving..." : "Create"}
          </Button>
        </div>
      </div>
      <Dialog open={dispatchTemplateDialogOpen} onOpenChange={setDispatchTemplateDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-primary" />
              Download Dispatch Excel Template
            </DialogTitle>
            <DialogDescription>
              All materials and available stock from the selected warehouse are included, plus an{" "}
              <strong>Available Stock</strong> tab and a <strong>Sample Example</strong> tab.
            </DialogDescription>
          </DialogHeader>
          <label className="flex items-start gap-3 rounded-lg border p-3 cursor-pointer hover:bg-muted/40">
            <Checkbox
              checked={autoFillDispatchSerials}
              onCheckedChange={(v) => setAutoFillDispatchSerials(Boolean(v))}
              className="mt-0.5"
            />
            <div className="space-y-0.5 text-sm">
              <div className="font-medium text-foreground">
                Auto-fill available serials (Panels, Inverter &amp; Structure)
              </div>
              <p className="text-xs text-muted-foreground">
                Leave unchecked to download blank serial cells and fill according to your choice (Sheet 2 lists all available serials).
              </p>
            </div>
          </label>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDispatchTemplateDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleDownloadDispatchTemplate()}
              className="bg-green-600 text-white hover:bg-green-700"
            >
              <Download className="h-4 w-4 mr-1.5" />
              Download Excel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
