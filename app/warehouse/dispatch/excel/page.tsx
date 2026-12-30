"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Package,
  RefreshCw,
  Upload,
  XCircle,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import {
  DEFAULT_NON_SERIAL_COLUMNS,
  MAPPING_TEMPLATE_HEADERS,
  isSerializedMaterialName,
  parseMaterialMappingRows,
  type ParsedMappingRow,
} from "@/lib/hierarchy/material-mapping-parser"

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

type ValidatedRow = {
  rowNumber: number
  surveyId: string | null
  serviceNo: string
  beneficiaryName: string
  village: string
  panelSerials: string[]
  inverterSerial: string
  structureSerial: string
  otherItems: Array<{ materialName: string; qty: number; unit: string }>
  errors: string[]
}

export default function ExcelMaterialMappingPage() {
  const [sections, setSections] = useState<string[]>([])
  const [sectionName, setSectionName] = useState("")
  const [sites, setSites] = useState<SiteRow[]>([])
  const [balances, setBalances] = useState<CustodyBalance[]>([])
  const [loading, setLoading] = useState(true)

  const [fileName, setFileName] = useState("")
  const [parsedRows, setParsedRows] = useState<ParsedMappingRow[]>([])
  const [validatedRows, setValidatedRows] = useState<ValidatedRow[]>([])
  const [validating, setValidating] = useState(false)
  const [validatingStage, setValidatingStage] = useState("")
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<{ mappedSites: number; createdDeliveries: number } | null>(null)
  const validationAbortRef = useRef<AbortController | null>(null)

  const [templateDialogOpen, setTemplateDialogOpen] = useState(false)
  const [includeSectionSites, setIncludeSectionSites] = useState(true)
  const [autoMergeSerials, setAutoMergeSerials] = useState(true)
  const [panelsPerSite, setPanelsPerSite] = useState(4)

  const panelBalance = balances.find((b) => {
    const n = b.materialName.trim().toLowerCase()
    return n.includes("solar pv module") || n.includes("panel")
  })
  const inverterBalance = balances.find((b) =>
    b.materialName.trim().toLowerCase().includes("inverter"),
  )
  const structureBalance = balances.find((b) =>
    b.materialName.trim().toLowerCase().includes("structure"),
  )
  const availablePanelSerials = panelBalance?.availableSerials ?? []
  const availableInverterSerials = inverterBalance?.availableSerials ?? []
  const availableStructureSerials = structureBalance?.availableSerials ?? []
  const hasAnySerialStock =
    availablePanelSerials.length > 0 ||
    availableInverterSerials.length > 0 ||
    availableStructureSerials.length > 0

  const unmappedSites = sites.filter((s) => s.mappedSummary.length === 0)
  const targetTemplateSites = unmappedSites.length > 0 ? unmappedSites : sites
  const safePanelsPerSite = Math.min(4, Math.max(1, Math.floor(panelsPerSite) || 4))
  const caps = [targetTemplateSites.length]
  if (availablePanelSerials.length > 0) caps.push(Math.floor(availablePanelSerials.length / safePanelsPerSite))
  if (availableInverterSerials.length > 0) caps.push(availableInverterSerials.length)
  if (availableStructureSerials.length > 0) caps.push(availableStructureSerials.length)
  const completeAutoFillCount = hasAnySerialStock ? Math.min(...caps) : 0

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

  const handleOpenTemplateDialog = () => {
    setIncludeSectionSites(true)
    setAutoMergeSerials(hasAnySerialStock)
    setPanelsPerSite(4)
    setTemplateDialogOpen(true)
  }

  const handleDownloadTemplate = async () => {
    try {
      const XLSX = await import("xlsx")
      const wb = XLSX.utils.book_new()
      const knownNonSerialLower = new Set(
        DEFAULT_NON_SERIAL_COLUMNS.map((c) => c.materialName.trim().toLowerCase()),
      )
      const extraHeaders: string[] = []
      for (const b of balances) {
        const cleanName = b.materialName.trim()
        if (!cleanName || isSerializedMaterialName(cleanName)) continue
        if (knownNonSerialLower.has(cleanName.toLowerCase())) continue
        knownNonSerialLower.add(cleanName.toLowerCase())
        extraHeaders.push(`${cleanName} (${b.unit || "Nos"})`)
      }
      const templateHeaders = [...MAPPING_TEMPLATE_HEADERS, ...extraHeaders]

      const dataRows: unknown[][] = [templateHeaders]

      const shouldMerge = includeSectionSites && autoMergeSerials && hasAnySerialStock

      if (includeSectionSites) {
        const panelCount = safePanelsPerSite
        targetTemplateSites.forEach((s, idx) => {
          const panelCells: string[] = ["", "", "", ""]
          let inverterCell = ""
          let structureCell = ""

          if (shouldMerge && idx < completeAutoFillCount) {
            if (availablePanelSerials.length > 0) {
              for (let p = 0; p < panelCount; p++) {
                panelCells[p] = availablePanelSerials[idx * panelCount + p] ?? ""
              }
            }
            if (availableInverterSerials.length > 0) {
              inverterCell = availableInverterSerials[idx] ?? ""
            }
            if (availableStructureSerials.length > 0) {
              structureCell = availableStructureSerials[idx] ?? ""
            }
          }

          dataRows.push([
            s.id,
            s.serviceNo,
            s.beneficiaryName,
            s.village,
            ...panelCells,
            inverterCell,
            structureCell,
          ])
        })
      } else {
        dataRows.push([
          "SRV-EXAMPLE",
          "353310000001",
          "Sample Beneficiary",
          "Sample Village",
          "PNL-001",
          "PNL-002",
          "PNL-003",
          "PNL-004",
          "INV-001",
          "STR-001",
          1,
          1,
        ])
      }

      const ws = XLSX.utils.aoa_to_sheet(dataRows)
      ws["!cols"] = templateHeaders.map((h) => ({ wch: Math.max(h.length + 4, 16) }))
      XLSX.utils.book_append_sheet(wb, ws, "Material Mapping")

      // Sheet 2: Available received serial numbers in this section for easy copy-paste
      const stockRows: unknown[][] = [["Material", "Unit", "Available Qty", "Available Serial Numbers (Copy to Sheet 1)"]]
      for (const b of balances) {
        if (b.availableSerials.length > 0) {
          for (const sn of b.availableSerials) {
            stockRows.push([b.materialName, b.unit, b.availableQty, sn])
          }
        } else {
          stockRows.push([b.materialName, b.unit, b.availableQty, "(no serial needed)"])
        }
      }
      const wsStock = XLSX.utils.aoa_to_sheet(stockRows)
      wsStock["!cols"] = [{ wch: 28 }, { wch: 8 }, { wch: 14 }, { wch: 36 }]
      XLSX.utils.book_append_sheet(wb, wsStock, "Available Stock")

      const slug = (sectionName || "section").replace(/[^a-z0-9]+/gi, "_")
      const suffix = shouldMerge ? "_auto_merged" : includeSectionSites ? "_template" : "_blank_template"
      XLSX.writeFile(wb, `${slug}_material_mapping${suffix}.xlsx`)
      setTemplateDialogOpen(false)
      toast({
        title: "Template downloaded",
        description: shouldMerge
          ? `Pre-filled ${completeAutoFillCount} site(s) with Panel, Inverter & Structure serials from inward stock.`
          : includeSectionSites
            ? "Downloaded site list with blank serial columns for manual entry."
            : "Downloaded blank sample template.",
      })
    } catch (err) {
      toast({
        title: "Template download failed",
        description: err instanceof Error ? err.message : "Could not generate Excel file.",
        variant: "destructive",
      })
    }
  }

  const handleCancelValidation = () => {
    validationAbortRef.current?.abort()
    validationAbortRef.current = null
    setValidating(false)
    setValidatingStage("")
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file || !sectionName) return

    validationAbortRef.current?.abort()
    const controller = new AbortController()
    validationAbortRef.current = controller
    const timeoutId = setTimeout(() => controller.abort("timeout"), 30_000)

    setImportResult(null)
    setFileName(file.name)
    setValidating(true)
    setValidatingStage("Reading Excel file...")
    try {
      const XLSX = await import("xlsx")
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: "array" })
      const sheet = wb.Sheets[wb.SheetNames[0]]
      if (!sheet) throw new Error("Excel file has no sheets.")
      const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", blankrows: false })
      const { rows } = parseMaterialMappingRows(grid)

      if (rows.length === 0) {
        setParsedRows([])
        setValidatedRows([])
        toast({
          title: "No mapped rows found",
          description: "Fill at least one Panel/Inverter serial or material qty row in Sheet 1.",
          variant: "destructive",
        })
        return
      }

      setParsedRows(rows)

      // Dry-run server validation against received inward stock & section sites
      setValidatingStage("Checking session...")
      const headers = await buildAuthHeaders(true)
      if (controller.signal.aborted) return

      setValidatingStage("Validating serials against section inward stock...")
      const res = await fetch("/api/material-flow/excel-map", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          sectionName,
          dryRun: true,
          rows: rows.map((r) => ({
            rowNumber: r.rowNumber,
            surveyId: r.surveyId,
            serviceNo: r.serviceNo,
            panelSerials: r.panelSerials,
            inverterSerial: r.inverterSerial,
            structureSerial: r.structureSerial,
            otherItems: r.otherItems.map((it) => ({
              materialName: it.materialName,
              qty: it.qty,
              unit: it.unit,
            })),
          })),
        }),
      })
      const json = (await res.json()) as { rows?: ValidatedRow[]; error?: string }
      if (!res.ok) throw new Error(json.error || "Validation failed")
      setValidatedRows(json.rows ?? [])
    } catch (err) {
      if (controller.signal.aborted) {
        if (controller.signal.reason === "timeout") {
          toast({
            title: "Validation timed out",
            description: "The server took too long to respond. Please check your connection and try uploading again.",
            variant: "destructive",
          })
        }
        setParsedRows([])
        setValidatedRows([])
        return
      }
      toast({
        title: "Could not read Excel",
        description: err instanceof Error ? err.message : "Invalid file format.",
        variant: "destructive",
      })
      setParsedRows([])
      setValidatedRows([])
    } finally {
      clearTimeout(timeoutId)
      if (validationAbortRef.current === controller) {
        validationAbortRef.current = null
        setValidating(false)
        setValidatingStage("")
      }
    }
  }

  const handleConfirmImport = async () => {
    if (!sectionName || validatedRows.length === 0) return
    const invalidCount = validatedRows.filter((r) => r.errors.length > 0).length
    if (invalidCount > 0) {
      toast({
        title: "Fix validation errors first",
        description: `${invalidCount} row(s) have errors. Update your Excel and re-upload.`,
        variant: "destructive",
      })
      return
    }
    setImporting(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/material-flow/excel-map", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          sectionName,
          dryRun: false,
          rows: parsedRows.map((r) => ({
            rowNumber: r.rowNumber,
            surveyId: r.surveyId,
            serviceNo: r.serviceNo,
            panelSerials: r.panelSerials,
            inverterSerial: r.inverterSerial,
            structureSerial: r.structureSerial,
            otherItems: r.otherItems.map((it) => ({
              materialName: it.materialName,
              qty: it.qty,
              unit: it.unit,
            })),
          })),
        }),
      })
      const json = (await res.json()) as {
        mappedSites?: number
        createdDeliveries?: number
        error?: string
      }
      if (!res.ok) throw new Error(json.error || "Import failed")
      setImportResult({
        mappedSites: json.mappedSites ?? validatedRows.length,
        createdDeliveries: json.createdDeliveries ?? 0,
      })
      toast({
        title: "Material mapping saved",
        description: `Mapped ${json.mappedSites ?? validatedRows.length} site(s). Installers will see these serials automatically.`,
      })
      setParsedRows([])
      setValidatedRows([])
      setFileName("")
      await loadSectionData(sectionName)
    } catch (err) {
      toast({
        title: "Import failed",
        description: err instanceof Error ? err.message : "Could not save material mapping.",
        variant: "destructive",
      })
    } finally {
      setImporting(false)
    }
  }

  const errorCount = validatedRows.filter((r) => r.errors.length > 0).length
  const validCount = validatedRows.length - errorCount

  return (
    <div className="w-full max-w-6xl mx-auto px-4 py-6 sm:px-6 lg:px-8 space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
            <Link href="/warehouse/dispatch">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Outward
            </Link>
          </Button>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-6 w-6 text-primary" />
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground">
              Upload Outward Material Mapping (Excel)
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Map <strong>Panel</strong>, <strong>Inverter</strong> &amp; <strong>Structure</strong> serial numbers from your received inward stock to each site in one upload. Other materials need quantity only (no serial numbers).
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadSectionData(sectionName)} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Section + Received Inward Stock Summary */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5 min-w-[240px]">
              <Label>Section</Label>
              {sections.length <= 1 ? (
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm font-medium">
                  {sectionName || "No section assigned"}
                </div>
              ) : (
                <Select
                  value={sectionName}
                  onValueChange={(v) => {
                    setValidatedRows([])
                    setParsedRows([])
                    setFileName("")
                    setImportResult(null)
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
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!sectionName || loading}
                onClick={handleOpenTemplateDialog}
              >
                <Download className="h-4 w-4 mr-1.5" />
                Download Template
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
            <p className="text-xs font-semibold flex items-center gap-1.5">
              <Package className="h-3.5 w-3.5 text-primary" />
              Available Received Stock in {sectionName || "Section"} (Inward balance)
            </p>
            {loading ? (
              <p className="text-xs text-muted-foreground">Loading stock...</p>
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
                    {b.availableSerials.length > 0 ? (
                      <p className="mt-1 font-mono text-[10px] text-muted-foreground break-all line-clamp-2">
                        {b.availableSerials.join(", ")}
                      </p>
                    ) : (
                      <p className="mt-1 text-[10px] text-muted-foreground">Quantity only (no serial needed)</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Upload Box */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Upload Filled Excel / CSV</CardTitle>
          <CardDescription>
            Sheet 1 must contain <strong>Survey ID</strong> or <strong>Service No</strong>,{" "}
            <strong>Panel 1–4 Serial</strong>, <strong>Inverter Serial</strong>, and{" "}
            <strong>Structure Serial</strong>. Other material columns are quantity-only (optional). Sheet 2 in the downloaded template lists your available serials for easy copy-paste.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-muted/20 px-6 py-8 text-center cursor-pointer hover:bg-muted/40 transition">
            {validating ? (
              <Loader2 className="h-8 w-8 animate-spin text-primary mb-2" />
            ) : (
              <Upload className="h-8 w-8 text-primary mb-2" />
            )}
            <span className="text-sm font-medium text-foreground">
              {validating
                ? (validatingStage || "Validating serials against section inward stock...")
                : fileName
                  ? `Selected: ${fileName} (click to replace)`
                  : "Click to choose Excel (.xlsx, .xls) or CSV file"}
            </span>
            {validating ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={(ev) => {
                  ev.preventDefault()
                  ev.stopPropagation()
                  handleCancelValidation()
                }}
              >
                Cancel
              </Button>
            ) : null}
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              disabled={validating || importing || !sectionName}
              onChange={(e) => void handleFileChange(e)}
            />
          </label>

          {importResult ? (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <span>
                  Mapped <strong>{importResult.mappedSites}</strong> site(s) ({importResult.createdDeliveries} material lines). Installers will see their assigned panels, inverter, and materials automatically when raising installations.
                </span>
              </span>
              <Button asChild size="sm" variant="outline" className="bg-white">
                <Link href="/warehouse/dispatch">View Mapped Sites</Link>
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Preview & Validation Table */}
      {validatedRows.length > 0 ? (
        <Card>
          <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">
                Preview &amp; Validation ({validCount} valid / {errorCount} errors)
              </CardTitle>
              <CardDescription>
                Every panel, inverter &amp; structure serial is verified against {sectionName}&apos;s received inward stock.
              </CardDescription>
            </div>
            <Button
              type="button"
              disabled={importing || errorCount > 0 || validCount === 0}
              onClick={() => void handleConfirmImport()}
              className="bg-green-600 text-white hover:bg-green-700"
            >
              {importing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
              {importing ? "Saving..." : `Confirm & Map (${validCount} site${validCount === 1 ? "" : "s"})`}
            </Button>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Row</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Panel Serials</TableHead>
                  <TableHead>Inverter Serial</TableHead>
                  <TableHead>Structure Serial</TableHead>
                  <TableHead>Other Materials (Qty)</TableHead>
                  <TableHead>Validation</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {validatedRows.map((r) => {
                  const hasErr = r.errors.length > 0
                  return (
                    <TableRow key={r.rowNumber} className={hasErr ? "bg-red-50/60" : ""}>
                      <TableCell className="text-xs text-muted-foreground">#{r.rowNumber}</TableCell>
                      <TableCell className="text-sm">
                        <div className="font-medium">{r.beneficiaryName || "—"}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {r.serviceNo || r.surveyId || "—"}
                          {r.village ? ` · ${r.village}` : ""}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {r.panelSerials.length > 0 ? r.panelSerials.join(", ") : "—"}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.inverterSerial || "—"}</TableCell>
                      <TableCell className="font-mono text-xs">{r.structureSerial || "—"}</TableCell>
                      <TableCell className="text-xs">
                        {r.otherItems.length > 0
                          ? r.otherItems.map((it) => `${it.materialName} × ${it.qty}`).join(", ")
                          : "—"}
                      </TableCell>
                      <TableCell className="text-xs max-w-[260px]">
                        {hasErr ? (
                          <div className="space-y-0.5 text-red-700">
                            <span className="inline-flex items-center gap-1 font-semibold">
                              <XCircle className="h-3.5 w-3.5" /> Error
                            </span>
                            {r.errors.map((err, i) => (
                              <div key={i}>{err}</div>
                            ))}
                          </div>
                        ) : (
                          <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                            <CheckCircle2 className="h-3 w-3 mr-1" /> Valid
                          </Badge>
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

      {/* Sites Status Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">
            Section Sites Status ({sites.filter((s) => s.mappedSummary.length > 0).length} / {sites.length} mapped)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Beneficiary</TableHead>
                <TableHead>Service No</TableHead>
                <TableHead>Village / Block</TableHead>
                <TableHead>Mapped Materials</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-6 text-muted-foreground">
                    Loading sites...
                  </TableCell>
                </TableRow>
              ) : sites.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-6 text-muted-foreground">
                    No sites found in this section.
                  </TableCell>
                </TableRow>
              ) : (
                sites.slice(0, 50).map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="text-sm font-medium">{s.beneficiaryName}</TableCell>
                    <TableCell className="font-mono text-xs">{s.serviceNo || s.id}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {s.village || "—"}
                      {s.villageBlock ? ` · ${s.villageBlock}` : ""}
                    </TableCell>
                    <TableCell className="text-xs">
                      {s.mappedSummary.length > 0 ? (
                        <div className="space-y-0.5 text-emerald-800">
                          {s.mappedSummary.map((line, i) => (
                            <div key={i}>{line}</div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Not mapped yet</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {sites.length > 50 ? (
            <div className="border-t px-4 py-2.5 text-xs text-muted-foreground">
              Showing first 50 of {sites.length} sites. Download the template above to include all unmapped sites.
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-primary" />
              Download Excel Template
            </DialogTitle>
            <DialogDescription>
              Choose whether to auto-merge Panel, Inverter &amp; Structure serial numbers from{" "}
              <strong>{sectionName || "this section"}</strong>&apos;s received inward stock or leave them blank to fill manually.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <label className="flex items-start gap-3 rounded-lg border p-3 cursor-pointer hover:bg-muted/40">
              <Checkbox
                checked={includeSectionSites}
                onCheckedChange={(v) => setIncludeSectionSites(Boolean(v))}
                className="mt-0.5"
              />
              <div className="space-y-0.5 text-sm">
                <div className="font-medium text-foreground">
                  Pre-fill my section&apos;s sites ({targetTemplateSites.length}{" "}
                  {unmappedSites.length > 0 ? "unmapped" : "total"})
                </div>
                <p className="text-xs text-muted-foreground">
                  Uncheck to download a blank sample template with 1 example row.
                </p>
              </div>
            </label>

            {includeSectionSites ? (
              <div className="rounded-lg border p-3 space-y-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <Checkbox
                    checked={autoMergeSerials && hasAnySerialStock}
                    disabled={!hasAnySerialStock}
                    onCheckedChange={(v) => setAutoMergeSerials(Boolean(v))}
                    className="mt-0.5"
                  />
                  <div className="space-y-1 text-sm">
                    <div className="font-medium text-foreground">
                      Auto-merge Panel, Inverter &amp; Structure serial numbers from inward stock
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {hasAnySerialStock ? (
                        <>
                          Available: <strong>{availablePanelSerials.length}</strong> panel,{" "}
                          <strong>{availableInverterSerials.length}</strong> inverter,{" "}
                          <strong>{availableStructureSerials.length}</strong> structure serial(s).
                          {autoMergeSerials ? (
                            <span className="block mt-1 text-emerald-700 font-medium">
                              Will auto-fill {completeAutoFillCount} site(s) ({safePanelsPerSite} panel
                              {safePanelsPerSite === 1 ? "" : "s"}
                              {availableInverterSerials.length > 0 ? " + 1 inverter" : ""}
                              {availableStructureSerials.length > 0 ? " + 1 structure" : ""} each).
                              {targetTemplateSites.length > completeAutoFillCount
                                ? ` Remaining ${targetTemplateSites.length - completeAutoFillCount} site(s) stay blank.`
                                : ""}
                            </span>
                          ) : (
                            <span className="block mt-1">
                              Serial columns will stay blank so you can fill them according to your choice (Sheet 2 lists all available serials).
                            </span>
                          )}
                        </>
                      ) : (
                        "No available panel, inverter, or structure serial numbers found in received inward stock yet."
                      )}
                    </p>
                  </div>
                </label>

                {autoMergeSerials && availablePanelSerials.length > 0 ? (
                  <div className="flex items-center gap-3 pl-7">
                    <Label htmlFor="panels-per-site" className="text-xs text-muted-foreground whitespace-nowrap">
                      Panels per site
                    </Label>
                    <Input
                      id="panels-per-site"
                      type="number"
                      min={1}
                      max={4}
                      value={panelsPerSite}
                      onChange={(e) => setPanelsPerSite(Number(e.target.value) || 1)}
                      className="w-20 h-8 text-xs"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            <p className="text-[11px] text-muted-foreground">
              Other materials (bolts, cables, kits, pipes) always stay empty for quantity entry — no serial numbers needed. Sheet 2 (<strong>Available Stock</strong>) is always included for easy copy-paste.
            </p>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => setTemplateDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleDownloadTemplate()}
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
