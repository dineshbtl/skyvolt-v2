"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowLeft, Download, Upload, CheckCircle2, AlertCircle, Loader2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import {
  LOCATION_IMPORT_SAMPLE_ROW,
  LOCATION_IMPORT_TEMPLATE_HEADERS,
  parseLocationMatrix,
  type ParsedLocationsSummary,
} from "@/lib/hierarchy/excel-parser"

export default function ImportLocationsPage() {
  const [fileName, setFileName] = useState<string | null>(null)
  const [preview, setPreview] = useState<ParsedLocationsSummary | null>(null)
  const [createPendingSurveys, setCreatePendingSurveys] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<{
    sectionsCreated: number
    locationsCreated: number
    locationsUpdated: number
    surveysCreated: number
    surveyErrors?: Array<{ serviceNo: string; reason: string }>
    totalProcessed: number
  } | null>(null)

  const handleDownloadTemplate = async () => {
    const XLSX = await import("xlsx")
    const ws = XLSX.utils.aoa_to_sheet([
      [...LOCATION_IMPORT_TEMPLATE_HEADERS],
      [...LOCATION_IMPORT_SAMPLE_ROW],
    ])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "Locations")
    XLSX.writeFile(wb, "skyvolt-section-locations-template.xlsx")
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setResult(null)
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    try {
      const XLSX = await import("xlsx")
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: "array" })
      const sheet = wb.Sheets[wb.SheetNames[0]]
      if (!sheet) {
        toast({ title: "Empty workbook", variant: "destructive" })
        return
      }
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false })
      const parsed = parseLocationMatrix(matrix)
      setPreview(parsed)
    } catch (err) {
      toast({
        title: "Failed to read file",
        description: err instanceof Error ? err.message : "Invalid Excel/CSV file",
        variant: "destructive",
      })
    }
  }

  const handleConfirmImport = async () => {
    if (!preview || preview.rows.length === 0) return
    setSubmitting(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/locations/import", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: preview.rows,
          createPendingSurveys,
        }),
      })
      const json = (await res.json()) as {
        error?: string
        sectionsCreated?: number
        locationsCreated?: number
        locationsUpdated?: number
        surveysCreated?: number
        surveyErrors?: Array<{ serviceNo: string; reason: string }>
        totalProcessed?: number
      }
      if (!res.ok) throw new Error(json.error || "Import failed")
      setResult({
        sectionsCreated: json.sectionsCreated ?? 0,
        locationsCreated: json.locationsCreated ?? 0,
        locationsUpdated: json.locationsUpdated ?? 0,
        surveysCreated: json.surveysCreated ?? 0,
        surveyErrors: json.surveyErrors ?? [],
        totalProcessed: json.totalProcessed ?? preview.rows.length,
      })
      toast({
        title: "Locations imported",
        description: `${json.locationsCreated ?? 0} created, ${json.locationsUpdated ?? 0} updated across ${json.sectionsCreated ?? 0} new section(s).`,
      })
    } catch (err) {
      toast({
        title: "Import failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="w-full max-w-6xl mx-auto px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
            <Link href="/locations">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Locations
            </Link>
          </Button>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">Import Section-wise Locations</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload an Excel (.xlsx) or CSV file with a Section column. Sections are created automatically and locations are upserted by Service No.
          </p>
        </div>
        <Button variant="outline" onClick={() => void handleDownloadTemplate()}>
          <Download className="h-4 w-4 mr-2" />
          Download Template (.xlsx)
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Upload Excel / CSV</CardTitle>
          <CardDescription>
            Required columns: <strong>Section</strong>, <strong>Service No</strong>, <strong>Consumer Name</strong>.
            Recommended: District, Mandal, Village, Circle, Division, Sub Division, Mobile, Address, Pin Code.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <Label
              htmlFor="location-excel-input"
              className="inline-flex items-center gap-2 cursor-pointer rounded-md border border-dashed border-border px-4 py-3 text-sm font-medium hover:bg-muted/50"
            >
              <Upload className="h-4 w-4" />
              {fileName ? `Change file (${fileName})` : "Choose .xlsx / .xls / .csv file"}
            </Label>
            <input
              id="location-excel-input"
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => void handleFileChange(e)}
            />

            <div className="flex items-center gap-2">
              <Checkbox
                id="create-pending-surveys"
                checked={createPendingSurveys}
                onCheckedChange={(v) => setCreatePendingSurveys(Boolean(v))}
              />
              <Label htmlFor="create-pending-surveys" className="text-sm font-normal cursor-pointer">
                Automatically create linked <code>surveys</code> (missing fields can be edited later, or start installation directly)
              </Label>
            </div>
          </div>
        </CardContent>
      </Card>

      {result ? (
        <Card className="border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30">
          <CardContent className="pt-5 flex flex-wrap items-center gap-4 justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                  Import complete ({result.totalProcessed} rows processed)
                </p>
                <p className="text-emerald-800 dark:text-emerald-300 mt-0.5">
                  {result.sectionsCreated} new section(s) · {result.locationsCreated} new location(s) ·{" "}
                  {result.locationsUpdated} updated · {result.surveysCreated} linked survey(s) created.
                </p>
                {result.surveyErrors && result.surveyErrors.length > 0 ? (
                  <div className="mt-2 rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                    <p className="font-semibold">
                      {result.surveyErrors.length} survey(s) failed to auto-create:
                    </p>
                    {result.surveyErrors.slice(0, 10).map((err, i) => (
                      <div key={i}>
                        {err.serviceNo}: {err.reason}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link href="/surveys">View Surveys</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/assignments/sections">Assign Section Supervisors</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/locations">View Locations</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {preview ? (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">Valid rows</p>
                <p className="text-2xl font-bold text-emerald-600">{preview.rows.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">Sections detected</p>
                <p className="text-2xl font-bold">{preview.sections.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">Duplicates skipped</p>
                <p className="text-2xl font-bold text-amber-600">{preview.duplicates.length}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">Row errors</p>
                <p className="text-2xl font-bold text-destructive">{preview.errors.length}</p>
              </CardContent>
            </Card>
          </div>

          {preview.sections.length > 0 ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Sections in file</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {preview.sections.map((s) => (
                  <Badge key={s.code} variant="secondary" className="text-xs py-1 px-2.5">
                    {s.name} ({s.code}) — {s.count} location{s.count === 1 ? "" : "s"}
                  </Badge>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {preview.errors.length > 0 || preview.duplicates.length > 0 ? (
            <Card className="border-amber-300">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2 text-amber-700">
                  <AlertCircle className="h-4 w-4" />
                  Validation issues ({preview.errors.length + preview.duplicates.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="max-h-48 overflow-y-auto text-xs space-y-1">
                {[...preview.errors, ...preview.duplicates].slice(0, 50).map((issue, idx) => (
                  <div key={idx}>
                    Row {issue.rowNumber}
                    {issue.serviceNo ? ` (${issue.serviceNo})` : ""}: {issue.reason}
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="pb-3 flex flex-row items-center justify-between gap-4">
              <div>
                <CardTitle className="text-base">Preview (first 25 rows)</CardTitle>
                <CardDescription>Confirm to save all {preview.rows.length} valid row(s).</CardDescription>
              </div>
              <Button
                onClick={() => void handleConfirmImport()}
                disabled={submitting || preview.rows.length === 0}
              >
                {submitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                Confirm Import ({preview.rows.length})
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Row</TableHead>
                    <TableHead>Section</TableHead>
                    <TableHead>District</TableHead>
                    <TableHead>Mandal / Village</TableHead>
                    <TableHead>Service No</TableHead>
                    <TableHead>Consumer Name</TableHead>
                    <TableHead>Mobile</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.rows.slice(0, 25).map((r) => (
                    <TableRow key={`${r.rowNumber}-${r.serviceNo}`}>
                      <TableCell className="text-xs text-muted-foreground">{r.rowNumber}</TableCell>
                      <TableCell>
                        <div className="text-sm font-medium">{r.sectionName}</div>
                        <div className="text-xs font-mono text-muted-foreground">{r.sectionCode}</div>
                      </TableCell>
                      <TableCell className="text-sm">{r.district || "—"}</TableCell>
                      <TableCell className="text-sm">
                        {[r.mandal, r.villageName].filter(Boolean).join(" / ") || "—"}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.serviceNo}</TableCell>
                      <TableCell className="text-sm">{r.beneficiaryName}</TableCell>
                      <TableCell className="text-xs">{r.mobile || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}
