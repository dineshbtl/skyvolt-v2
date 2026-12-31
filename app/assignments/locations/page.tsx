"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Loader2, ArrowLeft, RefreshCw, CheckSquare, ChevronDown, UserPlus, X } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"
import { hasAnyPermissionFromMap } from "@/lib/rbac"
import { useCoordinatorAssignmentMode } from "@/lib/data/project-settings"
import { SectionCoordinatorCard } from "@/components/assignments/section-coordinator-card"

type LocationRow = {
  id: string
  sectionName: string
  serviceNo: string
  beneficiaryName: string
  mandal?: string
  villageName?: string
  villageSupervisor: { id: string; name: string } | null
  installer: { id: string; name: string } | null
}

type UserOption = {
  id: string
  name: string
  email: string
  role: string
  parentUserId: string | null
}

export default function LocationAssignmentsPage() {
  const { role, permissionMap } = useRole()
  const { isSingle: isSingleCoordinatorMode, loading: modeLoading } = useCoordinatorAssignmentMode()
  const canCreateUsers = hasAnyPermissionFromMap(role, ["users.create", "manage_users"], permissionMap)
  const isVillageSupervisor = role === "village_supervisor"
  const isSectionSupervisor = role === "supervisor"
  const [adminModeTab, setAdminModeTab] = useState<"coordinator" | "installer">("coordinator")

  const [targetType, setTargetType] = useState<"village_supervisor" | "installer">(
    isVillageSupervisor ? "installer" : "village_supervisor",
  )
  const [locations, setLocations] = useState<LocationRow[]>([])
  const [users, setUsers] = useState<UserOption[]>([])
  const [search, setSearch] = useState("")
  const [selectedVillages, setSelectedVillages] = useState<string[]>([])
  const [assignmentFilter, setAssignmentFilter] = useState<"all" | "assigned" | "unassigned">("all")
  const [villageMenuOpen, setVillageMenuOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [targetUserId, setTargetUserId] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [inlineBusyId, setInlineBusyId] = useState<string | null>(null)

  useEffect(() => {
    if (isVillageSupervisor) setTargetType("installer")
    else if (isSectionSupervisor) setTargetType("village_supervisor")
  }, [isVillageSupervisor, isSectionSupervisor])

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const headers = await buildAuthHeaders(true)
      const locParams = new URLSearchParams({ limit: "500" })
      if (search.trim()) locParams.set("search", search.trim())
      const [locRes, userRes] = await Promise.all([
        fetch(`/api/locations?${locParams.toString()}`, { headers }),
        fetch(`/api/hierarchy/users?role=${targetType}`, { headers }),
      ])
      const locJson = (await locRes.json()) as { items?: LocationRow[]; error?: string }
      const userJson = (await userRes.json()) as { users?: UserOption[]; error?: string }
      if (!locRes.ok) throw new Error(locJson.error || "Failed to load locations")
      if (!userRes.ok) throw new Error(userJson.error || "Failed to load users")
      setLocations(locJson.items ?? [])
      setUsers(userJson.users ?? [])
    } catch (e) {
      toast({
        title: "Load failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [search, targetType])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const villagesWithCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const l of locations) {
      const v = l.villageName?.trim()
      if (!v) continue
      counts.set(v, (counts.get(v) ?? 0) + 1)
    }
    return [...counts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, count]) => ({ name, count }))
  }, [locations])

  const villageFiltered = useMemo(() => {
    if (selectedVillages.length === 0) return locations
    const set = new Set(selectedVillages)
    return locations.filter((l) => l.villageName && set.has(l.villageName))
  }, [locations, selectedVillages])

  const assignedCount = useMemo(
    () =>
      villageFiltered.filter((l) =>
        targetType === "installer" ? Boolean(l.installer) : Boolean(l.villageSupervisor),
      ).length,
    [villageFiltered, targetType],
  )
  const unassignedCount = villageFiltered.length - assignedCount

  const filtered = useMemo(() => {
    if (assignmentFilter === "all") return villageFiltered
    return villageFiltered.filter((l) => {
      const hasAssignee =
        targetType === "installer" ? Boolean(l.installer) : Boolean(l.villageSupervisor)
      return assignmentFilter === "assigned" ? hasAssignee : !hasAssignee
    })
  }, [assignmentFilter, targetType, villageFiltered])

  const toggleVillage = (name: string, checked: boolean) => {
    setSelectedVillages((prev) =>
      checked ? [...new Set([...prev, name])] : prev.filter((v) => v !== name),
    )
  }

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((l) => selectedIds.includes(l.id))

  const toggleAllVisible = (checked: boolean) => {
    const visibleIds = filtered.map((l) => l.id)
    if (checked) {
      setSelectedIds((prev) => [...new Set([...prev, ...visibleIds])])
    } else {
      const visibleSet = new Set(visibleIds)
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)))
    }
  }

  const toggleOne = (id: string, checked: boolean) => {
    setSelectedIds((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)))
  }

  const handleInlineAssign = async (
    locationId: string,
    columnType: "village_supervisor" | "installer",
    nextUserId: string,
  ) => {
    setInlineBusyId(locationId)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/assignments/locations", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          locationIds: [locationId],
          targetType: columnType,
          targetUserId: nextUserId === "__unassign" ? null : nextUserId,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Reallocation failed")
      toast({
        title: nextUserId === "__unassign" ? "Unassigned" : "Reallocated",
        description:
          nextUserId === "__unassign"
            ? `${columnType === "installer" ? "Installer" : "Coordinator"} removed from this site.`
            : `${columnType === "installer" ? "Installer" : "Coordinator"} updated for this site.`,
      })
      await loadData()
    } catch (e) {
      toast({
        title: "Update failed",
        description: e instanceof Error ? e.message : "Could not update assignment.",
        variant: "destructive",
      })
    } finally {
      setInlineBusyId(null)
    }
  }

  const handleBulkAssign = async () => {
    if (selectedIds.length === 0 || !targetUserId) return
    setSaving(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/assignments/locations", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          locationIds: selectedIds,
          targetType,
          targetUserId: targetUserId === "__unassign" ? null : targetUserId,
        }),
      })
      const json = (await res.json()) as { updated?: number; error?: string }
      if (!res.ok) throw new Error(json.error || "Assignment failed")
      toast({
        title: "Locations updated",
        description: `${json.updated ?? selectedIds.length} location(s) assigned.`,
      })
      setSelectedIds([])
      await loadData()
    } catch (e) {
      toast({
        title: "Assignment failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="w-full max-w-6xl mx-auto px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
            <Link href="/assignments">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Assignments
            </Link>
          </Button>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">
            {isVillageSupervisor
              ? "Assign Locations → Installers"
              : isSectionSupervisor
                ? "Assign Locations → Coordinators"
                : "Assign Locations"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {isVillageSupervisor
              ? "Select locations assigned to you and allocate them to installers under you."
              : isSectionSupervisor
                ? "Select locations in your section and assign them to Block / Village Supervisors (Coordinators)."
                : "Section Supervisors assign locations to Village Supervisors; Village Supervisors assign them to Installers."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {role === "supervisor" && canCreateUsers ? (
            <Button asChild size="sm" className="bg-gradient-primary-button text-white hover:opacity-90">
              <Link href="/users/new?next=/assignments/locations">
                <UserPlus className="h-4 w-4 mr-1.5" />
                Create Coordinator
              </Link>
            </Button>
          ) : isVillageSupervisor && canCreateUsers ? (
            <Button asChild size="sm" className="bg-gradient-primary-button text-white hover:opacity-90">
              <Link href="/users/new?next=/assignments/locations">
                <UserPlus className="h-4 w-4 mr-1.5" />
                Create Installer
              </Link>
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {isSingleCoordinatorMode && !isVillageSupervisor && !modeLoading ? (
        <div className="space-y-4">
          {!isSectionSupervisor ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={adminModeTab === "coordinator" ? "default" : "outline"}
                onClick={() => setAdminModeTab("coordinator")}
              >
                Assign Section Coordinator
              </Button>
              <Button
                type="button"
                size="sm"
                variant={adminModeTab === "installer" ? "default" : "outline"}
                onClick={() => {
                  setAdminModeTab("installer")
                  setTargetType("installer")
                }}
              >
                Assign Installers
              </Button>
            </div>
          ) : null}
          {isSectionSupervisor || adminModeTab === "coordinator" ? (
            <SectionCoordinatorCard
              nextAfterCreate="/assignments/locations"
              onAssigned={() => void loadData()}
            />
          ) : null}
        </div>
      ) : null}

      {!(isSingleCoordinatorMode && (isSectionSupervisor || (!isVillageSupervisor && adminModeTab === "coordinator"))) ? (
      <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Bulk assignment bar</CardTitle>
          <CardDescription>
            Filter by village, select checkboxes below, then assign {selectedIds.length} selected location(s).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          {!isVillageSupervisor && !isSectionSupervisor ? (
            <Select
              value={targetType}
              onValueChange={(v) => {
                setTargetType(v as "village_supervisor" | "installer")
                setTargetUserId("")
              }}
            >
              <SelectTrigger className="w-[210px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="village_supervisor">Assign to Village Supervisor</SelectItem>
                <SelectItem value="installer">Assign to Installer</SelectItem>
              </SelectContent>
            </Select>
          ) : null}

          <Select value={targetUserId} onValueChange={setTargetUserId}>
            <SelectTrigger className="w-[260px]">
              <SelectValue
                placeholder={
                  targetType === "village_supervisor"
                    ? "Select Village Supervisor..."
                    : "Select Installer..."
                }
              />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__unassign">— Unassign —</SelectItem>
              {users.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            disabled={saving || selectedIds.length === 0 || !targetUserId}
            onClick={() => void handleBulkAssign()}
          >
            <CheckSquare className="h-4 w-4 mr-2" />
            Apply to {selectedIds.length} Selected
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              placeholder="Search service no, consumer, village..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-xs"
            />
            <Popover open={villageMenuOpen} onOpenChange={setVillageMenuOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className="min-w-[220px] justify-between font-normal">
                  <span className="truncate">
                    {selectedVillages.length === 0
                      ? `All villages (${locations.length})`
                      : `${selectedVillages.length} village${selectedVillages.length === 1 ? "" : "s"} selected (${filtered.length})`}
                  </span>
                  <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-60" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[270px] p-2">
                <div className="flex items-center justify-between px-2 pb-2 mb-1 border-b border-border text-xs">
                  <button
                    type="button"
                    className="font-medium text-primary hover:underline"
                    onClick={() => setSelectedVillages(villagesWithCounts.map((v) => v.name))}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => setSelectedVillages([])}
                  >
                    Clear
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto space-y-1">
                  {villagesWithCounts.length === 0 ? (
                    <p className="px-2 py-3 text-xs text-muted-foreground text-center">No villages found</p>
                  ) : (
                    villagesWithCounts.map(({ name, count }) => {
                      const checked = selectedVillages.includes(name)
                      return (
                        <label
                          key={name}
                          className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm cursor-pointer hover:bg-muted"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(v) => toggleVillage(name, Boolean(v))}
                            />
                            <span className="truncate">{name}</span>
                          </span>
                          <span className="text-xs text-muted-foreground shrink-0">{count}</span>
                        </label>
                      )
                    })
                  )}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "all", label: "All", count: villageFiltered.length },
                { id: "assigned", label: "Assigned", count: assignedCount },
                { id: "unassigned", label: "Unassigned", count: unassignedCount },
              ] as const
            ).map((tab) => {
              const active = assignmentFilter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAssignmentFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "border-transparent bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  }`}
                >
                  {tab.label}
                  <span
                    className={`rounded-full px-1.5 py-px text-[11px] tabular-nums ${
                      active ? "bg-white/20 text-inherit" : "bg-muted text-foreground/80"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              )
            })}
          </div>
          {selectedVillages.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedVillages.map((v) => (
                <Badge key={v} variant="secondary" className="gap-1 pr-1">
                  <span>{v}</span>
                  <button
                    type="button"
                    onClick={() => toggleVillage(v, false)}
                    className="rounded-full hover:bg-muted-foreground/20 p-0.5"
                    aria-label={`Remove ${v}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
              <button
                type="button"
                onClick={() => setSelectedVillages([])}
                className="text-xs text-muted-foreground hover:text-foreground underline ml-1"
              >
                Clear all
              </button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={allVisibleSelected}
                    onCheckedChange={(v) => toggleAllVisible(Boolean(v))}
                    aria-label="Select all visible"
                  />
                </TableHead>
                <TableHead>Service No</TableHead>
                <TableHead>Beneficiary</TableHead>
                <TableHead>Section</TableHead>
                <TableHead>Mandal / Village</TableHead>
                <TableHead>Village Supervisor</TableHead>
                <TableHead>Installer</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                    Loading locations...
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                    No locations in your scope yet.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((loc) => (
                  <TableRow key={loc.id}>
                    <TableCell>
                      <Checkbox
                        checked={selectedIds.includes(loc.id)}
                        onCheckedChange={(v) => toggleOne(loc.id, Boolean(v))}
                      />
                    </TableCell>
                    <TableCell className="font-mono text-xs">{loc.serviceNo}</TableCell>
                    <TableCell className="font-medium text-sm">{loc.beneficiaryName}</TableCell>
                    <TableCell className="text-sm">{loc.sectionName}</TableCell>
                    <TableCell className="text-sm">
                      {[loc.mandal, loc.villageName].filter(Boolean).join(" / ") || "—"}
                    </TableCell>
                    <TableCell>
                      {targetType === "village_supervisor" && !isVillageSupervisor ? (
                        <div className="flex items-center gap-1.5">
                          <Select
                            value={loc.villageSupervisor?.id ?? "__unassign"}
                            disabled={inlineBusyId === loc.id}
                            onValueChange={(v) =>
                              void handleInlineAssign(loc.id, "village_supervisor", v)
                            }
                          >
                            <SelectTrigger className="h-8 w-[180px] text-xs">
                              <SelectValue placeholder="Unassigned" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__unassign">— Unassigned —</SelectItem>
                              {users.map((u) => (
                                <SelectItem key={u.id} value={u.id}>
                                  {u.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {inlineBusyId === loc.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                          ) : null}
                        </div>
                      ) : loc.villageSupervisor ? (
                        <Badge variant="secondary">{loc.villageSupervisor.name}</Badge>
                      ) : (
                        <span className="text-xs text-amber-600">Unassigned</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {targetType === "installer" && !isSectionSupervisor ? (
                        <div className="flex items-center gap-1.5">
                          <Select
                            value={loc.installer?.id ?? "__unassign"}
                            disabled={inlineBusyId === loc.id}
                            onValueChange={(v) =>
                              void handleInlineAssign(loc.id, "installer", v)
                            }
                          >
                            <SelectTrigger className="h-8 w-[180px] text-xs">
                              <SelectValue placeholder="Unassigned" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__unassign">— Unassigned —</SelectItem>
                              {users.map((u) => (
                                <SelectItem key={u.id} value={u.id}>
                                  {u.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {inlineBusyId === loc.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                          ) : null}
                        </div>
                      ) : loc.installer ? (
                        <Badge variant="outline">{loc.installer.name}</Badge>
                      ) : (
                        <span className="text-xs text-amber-600">Unassigned</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      </>
      ) : null}
    </div>
  )
}
