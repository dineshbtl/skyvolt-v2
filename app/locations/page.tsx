"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { MapPin, Upload, UserCog, Truck, RefreshCw, AlertTriangle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"

type SectionSummary = {
  id: string
  code: string
  name: string
  locationCount: number
  supervisors: Array<{ id: string; name: string; email: string }>
}

type LocationItem = {
  id: string
  sectionId: string
  sectionName: string
  serviceNo: string
  beneficiaryName: string
  district?: string
  mandal?: string
  villageName?: string
  mobile?: string
  surveyId?: string
  status: string
  villageSupervisor: { id: string; name: string; email: string } | null
  installer: { id: string; name: string; email: string } | null
  mappedMaterialCount: number
}

export default function LocationsPage() {
  const { role } = useRole()
  const [sections, setSections] = useState<SectionSummary[]>([])
  const [items, setItems] = useState<LocationItem[]>([])
  const [total, setTotal] = useState(0)
  const [sectionFilter, setSectionFilter] = useState("all")
  const [assignmentFilter, setAssignmentFilter] = useState("all")
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canImport = role === "admin" || role === "manager"
  const canAssignSections = role === "admin" || role === "manager"
  const canAssignLocations =
    role === "admin" || role === "manager" || role === "supervisor" || role === "village_supervisor"

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const headers = await buildAuthHeaders(true)
      const params = new URLSearchParams({ limit: "200" })
      if (sectionFilter !== "all") params.set("sectionId", sectionFilter)
      if (assignmentFilter !== "all") params.set("assignment", assignmentFilter)
      if (search.trim()) params.set("search", search.trim())

      const [secRes, locRes] = await Promise.all([
        fetch("/api/sections", { headers }),
        fetch(`/api/locations?${params.toString()}`, { headers }),
      ])
      const secJson = (await secRes.json()) as {
        sections?: SectionSummary[]
        migrationRequired?: boolean
        error?: string
      }
      const locJson = (await locRes.json()) as {
        items?: LocationItem[]
        total?: number
        migrationRequired?: boolean
        error?: string
      }
      if (!secRes.ok) throw new Error(secJson.error || "Failed to load sections")
      if (!locRes.ok) throw new Error(locJson.error || "Failed to load locations")

      setMigrationRequired(Boolean(secJson.migrationRequired || locJson.migrationRequired))
      setSections(secJson.sections ?? [])
      setItems(locJson.items ?? [])
      setTotal(locJson.total ?? 0)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load locations")
    } finally {
      setLoading(false)
    }
  }, [sectionFilter, assignmentFilter, search])

  useEffect(() => {
    void loadData()
  }, [loadData])

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <MapPin className="h-6 w-6 text-primary" />
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground">Locations &amp; Sections</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {role === "supervisor"
              ? "Showing only locations inside your assigned section(s)."
              : role === "village_supervisor"
                ? "Showing only locations assigned to you by your Section Supervisor."
                : "Section-wise master location list across the project."}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canImport ? (
            <Button asChild>
              <Link href="/locations/import">
                <Upload className="h-4 w-4 mr-2" />
                Import Excel
              </Link>
            </Button>
          ) : null}
          {canAssignSections ? (
            <Button asChild variant="outline">
              <Link href="/assignments/sections">
                <UserCog className="h-4 w-4 mr-2" />
                Assign Sections
              </Link>
            </Button>
          ) : null}
          {canAssignLocations ? (
            <Button asChild variant="outline">
              <Link href="/assignments/locations">
                <UserCog className="h-4 w-4 mr-2" />
                Assign Locations
              </Link>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href="/warehouse/dispatch">
              <Truck className="h-4 w-4 mr-2" />
              Outward / Dispatch
            </Link>
          </Button>
        </div>
      </div>

      {error ? (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="pt-4 text-sm text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      {sections.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {sections.slice(0, 8).map((sec) => (
            <Card key={sec.id} className="border-border">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center justify-between gap-2">
                  <span className="truncate">{sec.name}</span>
                  <Badge variant="secondary">{sec.locationCount}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground space-y-1">
                <div>Code: <span className="font-mono text-foreground">{sec.code}</span></div>
                <div className="truncate">
                  Supervisor:{" "}
                  {sec.supervisors.length > 0
                    ? sec.supervisors.map((s) => s.name).join(", ")
                    : <span className="text-amber-600">Unassigned</span>}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              placeholder="Search service no, consumer, village, mandal..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-xs"
            />
            <Select value={sectionFilter} onValueChange={setSectionFilter}>
              <SelectTrigger className="w-[200px]">
                <SelectValue placeholder="All sections" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All sections</SelectItem>
                {sections.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name} ({s.locationCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={assignmentFilter} onValueChange={setAssignmentFilter}>
              <SelectTrigger className="w-[210px]">
                <SelectValue placeholder="Assignment status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All assignments</SelectItem>
                <SelectItem value="unassigned_vs">Unassigned Village Sup</SelectItem>
                <SelectItem value="assigned_vs">Assigned Village Sup</SelectItem>
                <SelectItem value="unassigned_installer">Unassigned Installer</SelectItem>
                <SelectItem value="assigned_installer">Assigned Installer</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="ghost" size="sm" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <span className="ml-auto text-xs text-muted-foreground">
              {total.toLocaleString()} location{total === 1 ? "" : "s"}
            </span>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Service No</TableHead>
                <TableHead>Beneficiary</TableHead>
                <TableHead>Section</TableHead>
                <TableHead>Mandal / Village</TableHead>
                <TableHead>Village Supervisor</TableHead>
                <TableHead>Installer</TableHead>
                <TableHead>Materials</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    Loading locations...
                  </TableCell>
                </TableRow>
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    No locations found.
                    {canImport ? (
                      <span>
                        {" "}
                        <Link href="/locations/import" className="text-primary underline">
                          Import an Excel file
                        </Link>{" "}
                        to get started.
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ) : (
                items.map((loc) => (
                  <TableRow key={loc.id}>
                    <TableCell className="font-mono text-xs">{loc.serviceNo}</TableCell>
                    <TableCell>
                      <div className="font-medium text-sm">{loc.beneficiaryName}</div>
                      {loc.mobile ? (
                        <div className="text-xs text-muted-foreground">{loc.mobile}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-sm">{loc.sectionName}</TableCell>
                    <TableCell className="text-sm">
                      {[loc.mandal, loc.villageName].filter(Boolean).join(" / ") || "—"}
                    </TableCell>
                    <TableCell className="text-sm">
                      {loc.villageSupervisor ? (
                        loc.villageSupervisor.name
                      ) : (
                        <span className="text-xs text-amber-600">Unassigned</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {loc.installer ? (
                        loc.installer.name
                      ) : (
                        <span className="text-xs text-amber-600">Unassigned</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={loc.mappedMaterialCount > 0 ? "default" : "outline"}>
                        {loc.mappedMaterialCount} mapped
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={loc.status === "completed" ? "default" : "secondary"}>
                        {loc.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
