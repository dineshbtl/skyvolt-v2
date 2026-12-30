"use client"

import type React from "react"
import { safeRandomUUID } from "@/lib/safe-uuid"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Download, FileSpreadsheet, Loader2, Plus, Trash2, Upload } from "lucide-react"
import { useFormDraft } from "@/lib/store/use-form-draft"
import { DraftBanner } from "@/components/draft-banner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/hooks/use-toast"
import { createInward, listDispatches, listInwards, listMaterialDefinitions } from "@/lib/supabase/warehouse"
import { definitionsByMaterialKey, validateBarcodeCoverage } from "@/lib/inventory/stock-validation"
import { isSerializedMaterialName } from "@/lib/hierarchy/material-mapping-parser"
import { INWARD_TEMPLATE_HEADERS, parseInwardExcelRows } from "@/lib/hierarchy/inward-excel-parser"
import { getSupabaseBrowserClient } from "@/lib/supabase/client"
import { preparePhotoWithGpsStamp } from "@/lib/photo-gps-stamp"
import type { MaterialDefinition } from "@/lib/supabase/warehouse"
import type { WarehouseItem } from "@/lib/store/warehouse"

const today = new Date().toISOString().split("T")[0]
const PHOTO_BUCKET = "solar_bucket"
/** Radix Select must not use value="" — use a sentinel for "no material chosen yet". */
const MATERIAL_SELECT_NONE = "__material_none__"

interface InwardItemRow {
  id: string
  materialName: string
  quantity: string
  unit: string
  serialNos: string[]
  serialText: string
  importFileName?: string
  importInputKey: string
}

function newItemRow(): InwardItemRow {
  const id = safeRandomUUID()
  return {
    id,
    materialName: "",
    quantity: "",
    unit: "Nos",
    serialNos: [],
    serialText: "",
    importInputKey: `${id}-input-0`,
  }
}

function parseSerialText(input: string): string[] {
  return [...new Set(input.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))]
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase()
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120)
}

async function parseSerialsFromExcel(file: File): Promise<string[]> {
  const XLSX = await import("xlsx")
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: "array" })
  const sheet = wb.Sheets[wb.SheetNames[0]]
  if (!sheet) return []
  const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, { header: 1, raw: false })
  const values = rows
    .flatMap((r) => r)
    .map((v) => (v ?? "").toString().trim())
    .filter(Boolean)
  return [...new Set(values)]
}

export default function NewInwardPage() {
  const router = useRouter()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [materials, setMaterials] = useState<MaterialDefinition[]>([])
  const [materialsLoading, setMaterialsLoading] = useState(true)

  const [inwardDate, setInwardDate] = useState(today)
  const [warehouseId, setWarehouseId] = useState("WH-002")
  const [poNumber, setPoNumber] = useState("")
  const [refNo, setRefNo] = useState("")
  const [supplierName, setSupplierName] = useState("")
  const [notes, setNotes] = useState("")
  const [items, setItems] = useState<InwardItemRow[]>([newItemRow()])
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [existingSerialMap, setExistingSerialMap] = useState<Record<string, Record<string, { inwardId: string; serial: string }>>>({})
  const [inwardTotalsByKey, setInwardTotalsByKey] = useState<Record<string, number>>({})
  const [dispatchedTotalsByKey, setDispatchedTotalsByKey] = useState<Record<string, number>>({})
  const [excelImporting, setExcelImporting] = useState(false)
  const [excelSummary, setExcelSummary] = useState<{
    fileName: string
    itemCount: number
    serialCount: number
    errors: string[]
    warnings: string[]
  } | null>(null)

  // Persist text fields only (photoFile is intentionally excluded — File objects can't be serialised
  // and re-attach is cheap).
  const draftPayload = useMemo(
    () => ({ inwardDate, warehouseId, poNumber, refNo, supplierName, notes, items }),
    [inwardDate, warehouseId, poNumber, refNo, supplierName, notes, items],
  )
  const inwardDraft = useFormDraft<typeof draftPayload>("warehouse.inward.new", draftPayload)
  const [draftBannerOpen, setDraftBannerOpen] = useState(false)
  const [draftBannerSavedAt, setDraftBannerSavedAt] = useState<string | null>(null)
  const draftCheckedRef = useRef(false)

  useEffect(() => {
    if (draftCheckedRef.current) return
    draftCheckedRef.current = true
    if (inwardDraft.hasDraft()) {
      setDraftBannerSavedAt(inwardDraft.peekSavedAt())
      setDraftBannerOpen(true)
    }
  }, [inwardDraft])

  const handleRestoreDraft = () => {
    const d = inwardDraft.restore()
    if (d) {
      setInwardDate(d.inwardDate ?? today)
      setWarehouseId(d.warehouseId ?? "WH-002")
      setPoNumber(d.poNumber ?? "")
      setRefNo(d.refNo ?? "")
      setSupplierName(d.supplierName ?? "")
      setNotes(d.notes ?? "")
      if (Array.isArray(d.items) && d.items.length > 0) setItems(d.items)
    }
    setDraftBannerOpen(false)
    toast({ title: "Draft restored", description: "Re-attach the photo before saving if needed." })
  }

  const handleDiscardDraft = () => {
    inwardDraft.clear()
    setDraftBannerOpen(false)
  }

  useEffect(() => {
    let cancelled = false
    setMaterialsLoading(true)
    void listMaterialDefinitions()
      .then((defs) => {
        if (!cancelled) setMaterials(defs)
      })
      .catch((err) => {
        if (!cancelled) {
          toast({
            title: "Could not load materials",
            description: err instanceof Error ? err.message : "Please refresh the page.",
            variant: "destructive",
          })
        }
      })
      .finally(() => {
        if (!cancelled) setMaterialsLoading(false)
      })

    void Promise.all([listInwards(), listDispatches()])
      .then(([inwards, dispatches]) => {
        if (cancelled) return
        const nextMap: Record<string, Record<string, { inwardId: string; serial: string }>> = {}
        const inTotals: Record<string, number> = {}
        const outTotals: Record<string, number> = {}
        for (const inward of inwards) {
          for (const item of inward.items ?? []) {
            const materialKey = normalizeKey(item.name ?? "")
            if (!materialKey) continue
            inTotals[materialKey] = (inTotals[materialKey] ?? 0) + Number(item.qty ?? 0)
            if (!nextMap[materialKey]) nextMap[materialKey] = {}
            for (const serial of item.serialNos ?? []) {
              const serialKey = normalizeKey(serial)
              if (!serialKey) continue
              if (!nextMap[materialKey][serialKey]) {
                nextMap[materialKey][serialKey] = { inwardId: inward.id, serial: serial.trim() }
              }
            }
          }
        }
        // Only count central store outward dispatches (not section->village duplicates)
        for (const d of dispatches) {
          const fromLoc = String(d.fromLocation ?? "").trim().toUpperCase()
          if (fromLoc.startsWith("SECTION:") || fromLoc.startsWith("VILLAGE:")) continue
          for (const item of d.items ?? []) {
            const materialKey = normalizeKey(item.name ?? "")
            if (!materialKey) continue
            outTotals[materialKey] = (outTotals[materialKey] ?? 0) + Number(item.qty ?? 0)
          }
        }
        setExistingSerialMap(nextMap)
        setInwardTotalsByKey(inTotals)
        setDispatchedTotalsByKey(outTotals)
      })
      .catch((err) => {
        toast({
          title: "Could not load existing stock counts",
          description: err instanceof Error ? err.message : "Stock counts and duplicate-serial hints may be incomplete until you refresh.",
          variant: "destructive",
        })
      })

    return () => {
      cancelled = true
    }
  }, [])

  const addRow = () => setItems((prev) => [...prev, newItemRow()])
  const removeRow = (id: string) => {
    setItems((prev) => {
      if (prev.length > 1) return prev.filter((r) => r.id !== id)
      return prev.map((r) =>
        r.id === id
          ? {
              id: r.id,
              materialName: "",
              quantity: "",
              unit: "Nos",
              serialNos: [],
              serialText: "",
              importFileName: undefined,
              importInputKey: `${r.id}-input-${Date.now()}`,
            }
          : r
      )
    })
  }

  const updateRow = (id: string, patch: Partial<InwardItemRow>) => {
    setItems((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  const handleImportSerials = async (id: string, file: File) => {
    try {
      const serials = await parseSerialsFromExcel(file)
      if (serials.length === 0) {
        toast({ title: "No serials found", description: "Excel file appears empty.", variant: "destructive" })
        return
      }
      updateRow(id, { serialNos: serials, serialText: serials.join("\n"), quantity: String(serials.length), importFileName: file.name })
      toast({ title: "Serials imported", description: `${serials.length} serial numbers loaded.` })
    } catch (err) {
      toast({
        title: "Import failed",
        description: err instanceof Error ? err.message : "Could not parse Excel file.",
        variant: "destructive",
      })
    }
  }

  const clearImportAttachment = (id: string) => {
    setItems((prev) =>
      prev.map((row) =>
        row.id === id
          ? { ...row, importFileName: undefined, importInputKey: `${row.id}-input-${Date.now()}` }
          : row
      )
    )
  }

  const handleDownloadInwardTemplate = async () => {
    try {
      const XLSX = await import("xlsx")
      const wb = XLSX.utils.book_new()
      const headers = [...INWARD_TEMPLATE_HEADERS, "Serial Format / Note"]
      const sheetRows: unknown[][] = [headers]

      if (materials.length > 0) {
        for (const m of materials) {
          const n = m.name.trim().toLowerCase()
          const sampleHint =
            n.includes("solar pv module") || n.includes("panel")
              ? "Yes — comma-separated (e.g. PNL-001, PNL-002, PNL-003, PNL-004)"
              : n.includes("inverter")
                ? "Yes — comma-separated (e.g. INV-001, INV-002)"
                : n.includes("structure")
                  ? "Yes — comma-separated (e.g. STR-001, STR-002)"
                  : "No — leave blank (Qty only)"
          sheetRows.push([m.name, "", m.unit || "Nos", "", sampleHint])
        }
      } else {
        sheetRows.push(
          ["Solar PV Module", "", "Nos", "", "Yes — comma-separated (e.g. PNL-001, PNL-002, PNL-003, PNL-004)"],
          ["Inverter", "", "Nos", "", "Yes — comma-separated (e.g. INV-001, INV-002)"],
          ["Structure", "", "Nos", "", "Yes — comma-separated (e.g. STR-001, STR-002)"],
        )
      }

      const ws = XLSX.utils.aoa_to_sheet(sheetRows)
      ws["!cols"] = [{ wch: 34 }, { wch: 10 }, { wch: 10 }, { wch: 44 }, { wch: 56 }]
      XLSX.utils.book_append_sheet(wb, ws, "Inward Items")

      const catalogRows: unknown[][] = [["Material Name", "Unit", "Serial Numbers Required?"]]
      for (const m of materials) {
        catalogRows.push([
          m.name,
          m.unit || "Nos",
          isSerializedMaterialName(m.name)
            ? "Yes — comma-separated in one cell"
            : "No (Quantity only)",
        ])
      }
      const wsCat = XLSX.utils.aoa_to_sheet(catalogRows)
      wsCat["!cols"] = [{ wch: 34 }, { wch: 10 }, { wch: 36 }]
      XLSX.utils.book_append_sheet(wb, wsCat, "Material List")

      const sampleRows: unknown[][] = [
        INWARD_TEMPLATE_HEADERS,
        ["Structure", 5, "Nos", "STR-001, STR-002, STR-003, STR-004, STR-005"],
        ["Bolts Set", 5, "Nos", ""],
        ["4.0 Sqmm DC Cable BLACK", 50, "Mtr", ""],
        ["4.0 SQMM DC CABLE RED & BLACK", 50, "Mtr", ""],
        ["16SQMM GREEN WIRE", 25, "Mtr", ""],
        ["ACDB BOX& DCDB BOX", 5, "Nos", ""],
        ["MC4 CONNECTERS PACK", 5, "Nos", ""],
        ["45*45 PVC CHANNEL", 10, "Nos", ""],
        ["PVC PIPE", 20, "Nos", ""],
        ["1' FLEXIBLE PIPE", 15, "Nos", ""],
        ["AC CABLE RED", 40, "Mtr", ""],
        ["AC CABLE RED &BLACK", 40, "Mtr", ""],
        ["EARTHING KIT", 5, "Nos", ""],
        ["CONDUIT KIT", 5, "Nos", ""],
        [
          "Solar PV Module",
          20,
          "Nos",
          "PNL-001, PNL-002, PNL-003, PNL-004, PNL-005, PNL-006, PNL-007, PNL-008, PNL-009, PNL-010, PNL-011, PNL-012, PNL-013, PNL-014, PNL-015, PNL-016, PNL-017, PNL-018, PNL-019, PNL-020",
        ],
        ["Inverter", 5, "Nos", "INV-001, INV-002, INV-003, INV-004, INV-005"],
      ]
      const wsSample = XLSX.utils.aoa_to_sheet(sampleRows)
      wsSample["!cols"] = [{ wch: 34 }, { wch: 10 }, { wch: 10 }, { wch: 64 }]
      XLSX.utils.book_append_sheet(wb, wsSample, "Sample Example")

      XLSX.writeFile(wb, "material_inward_template.xlsx")
      toast({
        title: "Template downloaded",
        description: `Included all ${materials.length} material(s) + Sample Example tab. Enter serials comma-separated in one cell — blank rows are skipped automatically.`,
      })
    } catch (err) {
      toast({
        title: "Template download failed",
        description: err instanceof Error ? err.message : "Could not generate Excel file.",
        variant: "destructive",
      })
    }
  }

  const handleUploadInwardExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

    setExcelImporting(true)
    setExcelSummary(null)
    try {
      const XLSX = await import("xlsx")
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: "array" })
      const sheet = wb.Sheets[wb.SheetNames[0]]
      if (!sheet) throw new Error("Excel file has no sheets.")
      const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" })
      const parsed = parseInwardExcelRows(
        grid,
        materials.map((m) => ({ name: m.name, unit: m.unit })),
      )

      const totalSerials = parsed.items.reduce((sum, it) => sum + it.serialNos.length, 0)
      setExcelSummary({
        fileName: file.name,
        itemCount: parsed.items.length,
        serialCount: totalSerials,
        errors: parsed.errors,
        warnings: parsed.warnings,
      })

      if (parsed.items.length === 0) {
        toast({
          title: "No valid inward items found",
          description: parsed.errors[0] || "Check Sheet 1 columns and try again.",
          variant: "destructive",
        })
        return
      }

      const importedRows: InwardItemRow[] = parsed.items.map((it) => {
        const id = safeRandomUUID()
        return {
          id,
          materialName: it.materialName,
          quantity: String(it.qty),
          unit: it.unit || "Nos",
          serialNos: it.serialNos,
          serialText: it.serialNos.join("\n"),
          importFileName: it.serialNos.length > 0 ? file.name : undefined,
          importInputKey: `${id}-input`,
        }
      })

      setItems((prev) => {
        const hasExisting = prev.some(
          (r) => r.materialName.trim() || Number(r.quantity) > 0 || r.serialNos.length > 0,
        )
        if (!hasExisting) return importedRows
        return [...prev, ...importedRows]
      })

      toast({
        title: "Excel imported into inward form",
        description: `Loaded ${parsed.items.length} material line(s)${totalSerials > 0 ? ` (${totalSerials} serials)` : ""}. Review and click Save Inward.`,
      })
    } catch (err) {
      toast({
        title: "Could not read Excel",
        description: err instanceof Error ? err.message : "Invalid file format.",
        variant: "destructive",
      })
    } finally {
      setExcelImporting(false)
    }
  }

  const uploadPhotoIfAny = async (): Promise<{ photoUrl?: string; photoGps?: { latitude: number; longitude: number; source?: "exif" } }> => {
    if (!photoFile) return {}
    const sb = getSupabaseBrowserClient()
    const prepared = await preparePhotoWithGpsStamp(photoFile, { exifGpsOnly: true })
    const fileToUpload = prepared.file
    const key = `warehouse-inward/${Date.now()}_${sanitizeFileName(photoFile.name)}`
    const contentType = fileToUpload.type && fileToUpload.type.startsWith("image/") ? fileToUpload.type : "image/jpeg"
    const { error } = await sb.storage.from(PHOTO_BUCKET).upload(key, fileToUpload, {
      cacheControl: "3600",
      upsert: true,
      contentType,
    })
    if (error) throw new Error(`Photo upload failed: ${error.message}`)
    const { data } = sb.storage.from(PHOTO_BUCKET).getPublicUrl(key)
    return {
      photoUrl: data.publicUrl,
      photoGps: prepared.gps
        ? {
            latitude: prepared.gps.latitude,
            longitude: prepared.gps.longitude,
            source: prepared.gps.source === "exif" ? "exif" : undefined,
          }
        : undefined,
    }
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!poNumber.trim()) {
      toast({ title: "PO number is required", variant: "destructive" })
      return
    }

    const validRows = items.filter((r) => r.materialName.trim() && Number(r.quantity) > 0)
    const duplicateSerialCount = validRows.reduce((count, row) => {
      const materialKey = normalizeKey(row.materialName)
      const serialLookup = existingSerialMap[materialKey] ?? {}
      return count + row.serialNos.filter((s) => !!serialLookup[normalizeKey(s)]).length
    }, 0)
    if (duplicateSerialCount > 0) {
      toast({
        title: "Duplicate serial numbers found",
        description: "Remove duplicate serials highlighted in red before saving.",
        variant: "destructive",
      })
      return
    }

    if (validRows.length === 0) {
      toast({ title: "Add at least one valid item", variant: "destructive" })
      return
    }

    const payloadItems: WarehouseItem[] = validRows.map((r) => {
      const serials = isSerializedMaterialName(r.materialName) ? r.serialNos : []
      const item: WarehouseItem = {
        name: r.materialName.trim(),
        qty: Number(r.quantity),
        unit: r.unit || "Nos",
        serialNos: serials.length > 0 ? serials : undefined,
      }
      return item
    })

    try {
      validateBarcodeCoverage(payloadItems, definitionsByMaterialKey(materials))
    } catch (err) {
      toast({
        title: "Barcode validation",
        description: err instanceof Error ? err.message : "Fix barcode lines and retry.",
        variant: "destructive",
      })
      return
    }

    setIsSubmitting(true)
    try {
      const media = await uploadPhotoIfAny()
      await createInward({
        warehouseId,
        inwardDate,
        poNumber: poNumber.trim(),
        refNo: refNo.trim() || undefined,
        supplierName: supplierName.trim() || undefined,
        items: payloadItems,
        notes: notes.trim() || undefined,
        photoUrl: media.photoUrl,
        photoGps: media.photoGps,
      })
      inwardDraft.clear()
      toast({ title: "Inward created", description: "Stock received entry saved." })
      router.push("/warehouse/inward")
    } catch (err) {
      toast({
        title: "Could not create inward",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="w-full px-3 py-4 pb-28 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <main className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-3 py-3 sm:px-4">
          <Link href="/warehouse/inward">
            <Button variant="ghost" className="text-foreground hover:bg-accent">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Inward
            </Button>
          </Link>
          <Button type="submit" form="inward-form" disabled={isSubmitting} className="hidden min-w-[170px] bg-green-600 text-white hover:bg-green-700 sm:inline-flex">
            <Loader2 className={`h-4 w-4 animate-spin ${isSubmitting ? "mr-2 inline-flex" : "hidden"}`} />
            <span>{isSubmitting ? "Saving..." : "Save Inward"}</span>
          </Button>
        </div>

        <h1 className="mb-5 text-xl font-bold text-foreground sm:mb-6 sm:text-2xl">New Material Inward</h1>

        {draftBannerOpen ? (
          <div className="mb-4">
            <DraftBanner
              savedAt={draftBannerSavedAt}
              onRestore={handleRestoreDraft}
              onDiscard={handleDiscardDraft}
              hint="Re-attach the photo after restoring if you had one selected."
            />
          </div>
        ) : null}

        <form id="inward-form" onSubmit={onSubmit} className="space-y-6">
          <Card className="border-border bg-card shadow-sm rounded-xl">
            <CardHeader>
              <CardTitle className="text-lg">Inward Details</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-3">
              <div>
                <Label>Inward Date *</Label>
                <Input type="date" value={inwardDate} onChange={(e) => setInwardDate(e.target.value)} className="mt-2" required />
              </div>
              <div>
                <Label>Warehouse</Label>
                <Select value={warehouseId} onValueChange={setWarehouseId}>
                  <SelectTrigger className="mt-2">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="WH-001">Hyderabad Central Store</SelectItem>
                    <SelectItem value="WH-002">Kurnool Central Warehouse</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>PO Number *</Label>
                <Input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} placeholder="e.g. PO-2026-032" className="mt-2" required />
              </div>
              <div>
                <Label>Reference No</Label>
                <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="Supplier challan / GRN ref" className="mt-2" />
              </div>
              <div className="md:col-span-2">
                <Label>Supplier Name</Label>
                <Input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Supplier name (optional)" className="mt-2" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-sm rounded-xl">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">Items</CardTitle>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Add items manually or bulk-upload via Excel (serials needed only for Panels, Inverter &amp; Structure).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={materialsLoading}
                  onClick={() => void handleDownloadInwardTemplate()}
                >
                  <Download className="mr-1.5 h-4 w-4" />
                  Template
                </Button>
                <label className={`inline-flex items-center justify-center rounded-md border border-input bg-background px-3 h-9 text-sm font-medium shadow-sm transition hover:bg-accent hover:text-accent-foreground ${excelImporting || materialsLoading ? "opacity-50 pointer-events-none" : "cursor-pointer"}`}>
                  {excelImporting ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="mr-1.5 h-4 w-4 text-emerald-700" />
                  )}
                  {excelImporting ? "Reading..." : "Upload Excel"}
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    disabled={excelImporting || materialsLoading}
                    onChange={(e) => void handleUploadInwardExcel(e)}
                  />
                </label>
                <Button type="button" variant="outline" size="sm" onClick={addRow}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Add Item
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {excelSummary ? (
                <div className="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      Imported from <span className="font-mono">{excelSummary.fileName}</span>:{" "}
                      {excelSummary.itemCount} material(s)
                      {excelSummary.serialCount > 0 ? `, ${excelSummary.serialCount} serial(s)` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExcelSummary(null)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      Dismiss
                    </button>
                  </div>
                  {excelSummary.errors.length > 0 ? (
                    <ul className="list-disc pl-4 text-red-700 space-y-0.5">
                      {excelSummary.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  ) : null}
                  {excelSummary.warnings.length > 0 ? (
                    <ul className="list-disc pl-4 text-amber-700 space-y-0.5">
                      {excelSummary.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              {items.map((row) => (
                (() => {
                  const matKey = normalizeKey(row.materialName)
                  const needsSerial = row.materialName.trim() ? isSerializedMaterialName(row.materialName) : false
                  const inwardQty = matKey ? (inwardTotalsByKey[matKey] ?? 0) : 0
                  const dispatchedQty = matKey ? (dispatchedTotalsByKey[matKey] ?? 0) : 0
                  const availableQty = Math.max(0, inwardQty - dispatchedQty)
                  const serialLookup = existingSerialMap[matKey] ?? {}
                  const duplicateSerials = needsSerial
                    ? (row.serialNos
                        .map((serial) => ({ serial, match: serialLookup[normalizeKey(serial)] }))
                        .filter((x) => !!x.match) as Array<{ serial: string; match: { inwardId: string; serial: string } }>)
                    : []
                  return (
                <div key={row.id} className="grid gap-3 rounded-lg border border-border p-3 sm:p-4 md:grid-cols-12">
                  <div className="md:col-span-4">
                    <Label>Material</Label>
                    <Select
                      disabled={materialsLoading}
                      value={row.materialName.trim() ? row.materialName : MATERIAL_SELECT_NONE}
                      onValueChange={(v) => {
                        const name = v === MATERIAL_SELECT_NONE ? "" : v
                        const selected = materials.find((m) => m.name === name)
                        const keepSerials = name ? isSerializedMaterialName(name) : false
                        updateRow(row.id, {
                          materialName: name,
                          unit: selected?.unit || "Nos",
                          ...(keepSerials
                            ? {}
                            : { serialNos: [], serialText: "", importFileName: undefined }),
                        })
                      }}
                    >
                      <SelectTrigger className="mt-2">
                        <SelectValue placeholder={materialsLoading ? "Loading materials…" : "Select material"} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={MATERIAL_SELECT_NONE}>
                          {materialsLoading ? "Loading…" : "Select material"}
                        </SelectItem>
                        {materials.map((m) => {
                          const mk = normalizeKey(m.name)
                          const inQ = inwardTotalsByKey[mk] ?? 0
                          const outQ = dispatchedTotalsByKey[mk] ?? 0
                          const avail = Math.max(0, inQ - outQ)
                          return (
                            <SelectItem key={m.id} value={m.name}>
                              {inQ > 0 ? `${m.name} (${avail} ${m.unit || "Nos"} avail)` : m.name}
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                    {row.materialName.trim() ? (
                      <p className="mt-1.5 text-xs">
                        <span className={availableQty > 0 ? "font-semibold text-emerald-700" : "font-medium text-muted-foreground"}>
                          Available: {availableQty} {row.unit || "Nos"}
                        </span>
                        <span className="ml-2 text-muted-foreground">
                          (Inward: {inwardQty} · Dispatched: {dispatchedQty})
                        </span>
                      </p>
                    ) : null}
                  </div>
                  <div className="md:col-span-2">
                    <Label>Qty</Label>
                    <Input type="number" min="0" value={row.quantity} onChange={(e) => updateRow(row.id, { quantity: e.target.value })} className="mt-2" />
                  </div>
                  <div className="md:col-span-2">
                    <Label>Unit</Label>
                    <Input value={row.unit} onChange={(e) => updateRow(row.id, { unit: e.target.value })} className="mt-2" />
                  </div>
                  <div className="md:col-span-3">
                    {needsSerial ? (
                      <>
                        <Label>Serial numbers</Label>
                        <Input
                          key={row.importInputKey}
                          className="mt-2"
                          type="file"
                          accept=".xlsx,.xls,.csv"
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            if (file) void handleImportSerials(row.id, file)
                          }}
                        />
                        {row.importFileName && (
                          <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                            <span className="truncate text-muted-foreground">{row.importFileName}</span>
                            <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-red-600" onClick={() => clearImportAttachment(row.id)}>
                              Remove file
                            </Button>
                          </div>
                        )}
                        <p className="mt-1 text-xs text-muted-foreground">
                          {row.serialNos.length > 0 ? `${row.serialNos.length} serials imported` : "Excel/CSV: one serial per cell or row"}
                        </p>
                        <Textarea
                          className="mt-2 min-h-[100px] max-h-40 resize-y overflow-y-auto font-mono text-sm"
                          placeholder="Serial numbers — one per line (paste, import, or wedge scanner). Barcodes optional; use this same box if you scan labels."
                          value={row.serialText}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.stopPropagation()
                          }}
                          onChange={(e) => {
                            const nextText = e.target.value
                            const serials = parseSerialText(nextText)
                            updateRow(row.id, { serialText: nextText, serialNos: serials, quantity: serials.length > 0 ? String(serials.length) : row.quantity })
                          }}
                        />
                        {duplicateSerials.length > 0 && (
                          <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                            <p className="font-medium">Serial already exists for this material:</p>
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                              {duplicateSerials.map(({ serial, match }) => (
                                <Link key={`${row.id}-${serial}`} href={`/warehouse/inward/${match.inwardId}`} className="underline underline-offset-2">
                                  {serial} ({match.inwardId})
                                </Link>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="mt-7 rounded-md border border-dashed border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                        {row.materialName.trim()
                          ? "Quantity only — no serial numbers needed (serials are required only for Panels, Inverter & Structure)."
                          : "Select a material."}
                      </div>
                    )}
                  </div>
                  <div className="md:col-span-1 flex items-end justify-end md:justify-start">
                    <Button type="button" variant="ghost" size="icon" onClick={() => removeRow(row.id)} className="text-red-600">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                  )
                })()
              ))}
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-sm rounded-xl">
            <CardHeader>
              <CardTitle className="text-lg">Photo (optional)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label>Upload photo (optional)</Label>
                <Input
                  id="inward-photo-input"
                  className="sr-only"
                  type="file"
                  accept="image/*"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={() => document.getElementById("inward-photo-input")?.click()}>
                    Camera / Gallery
                  </Button>
                </div>
                {photoFile && (
                  <div className="mt-2 flex items-center justify-between rounded-md border border-border px-3 py-2 text-xs">
                    <span className="truncate">{photoFile.name}</span>
                    <Button type="button" variant="ghost" size="sm" className="text-red-600" onClick={() => setPhotoFile(null)}>
                      Remove
                    </Button>
                  </div>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  Optional: not required to save. GPS is taken from the photo file (EXIF) when present; we do not wait on
                  device location so saving stays fast.
                </p>
              </div>
              <div>
                <Label>Notes</Label>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-2" placeholder="Any inward notes..." />
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Upload className="h-3.5 w-3.5" />
                Serial-based items and quantity-based kit items can be entered together.
              </div>
            </CardContent>
          </Card>

          <div className="hidden justify-end gap-3 sm:flex">
            <Link href="/warehouse/inward">
              <Button type="button" variant="outline">Cancel</Button>
            </Link>
            <Button type="submit" disabled={isSubmitting} className="min-w-[170px] bg-green-600 text-white hover:bg-green-700">
              <Loader2 className={`h-4 w-4 animate-spin ${isSubmitting ? "mr-2 inline-flex" : "hidden"}`} />
              <span>{isSubmitting ? "Saving..." : "Save Inward"}</span>
            </Button>
          </div>
        </form>
      </main>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 p-3 backdrop-blur sm:hidden">
        <div className="mx-auto flex max-w-6xl gap-2">
          <Link href="/warehouse/inward" className="flex-1">
            <Button type="button" variant="outline" className="w-full">Cancel</Button>
          </Link>
          <Button type="submit" form="inward-form" disabled={isSubmitting} className="flex-1 bg-green-600 text-white hover:bg-green-700">
            <Loader2 className={`h-4 w-4 animate-spin ${isSubmitting ? "mr-2 inline-flex" : "hidden"}`} />
            <span>{isSubmitting ? "Saving..." : "Save"}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
