"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ChevronsUpDown, Layers, Plus, RefreshCw, Trash2, UserCheck, UserPlus, X } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"
import { hasAnyPermissionFromMap } from "@/lib/rbac"
import { useCoordinatorAssignmentMode } from "@/lib/data/project-settings"
import { SectionCoordinatorCard } from "@/components/assignments/section-coordinator-card"

type BlockRow = {
  name: string
  section: string
  villages: string[]
  count: number
  supervisors: Array<{ id: string; name: string }>
}

type VillageOption = {
  name: string
  section: string
  count: number
  currentBlock: string | null
}

type SiteOption = {
  id: string
  beneficiaryName: string
  serviceNo: string
  section: string
  village: string
  currentBlock: string | null
}

type SectionOption = { id: string; name: string; code: string }
type VsUser = { id: string; name: string; email: string }

export default function VillageBlocksPage() {
  const { role, permissionMap } = useRole()
  const { isSingle: isSingleCoordinatorMode, loading: modeLoading } = useCoordinatorAssignmentMode()
  const canCreateUsers = hasAnyPermissionFromMap(role, ["users.create", "manage_users"], permissionMap)
  const [sections, setSections] = useState<SectionOption[]>([])
  const [blocks, setBlocks] = useState<BlockRow[]>([])
  const [villages, setVillages] = useState<VillageOption[]>([])
  const [sites, setSites] = useState<SiteOption[]>([])
  const [vsUsers, setVsUsers] = useState<VsUser[]>([])
  const [loading, setLoading] = useState(true)

  // Create form
  const [sectionName, setSectionName] = useState("")
  const [blockName, setBlockName] = useState("")
  const [selectedVillages, setSelectedVillages] = useState<string[]>([])
  const [selectedSurveyIds, setSelectedSurveyIds] = useState<string[]>([])
  const [villagePickerOpen, setVillagePickerOpen] = useState(false)
  const [villageSearch, setVillageSearch] = useState("")
  const [assignVsId, setAssignVsId] = useState("__none__")
  const [saving, setSaving] = useState(false)

  // Inline handler reassign state
  const [reassignByKey, setReassignByKey] = useState<Record<string, string>>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const headers = await buildAuthHeaders(true)
      const [secRes, blkRes, vsRes] = await Promise.all([
        fetch("/api/sections", { headers }),
        fetch("/api/blocks", { headers }),
        fetch("/api/hierarchy/users?role=village_supervisor", { headers }),
      ])
      const secJson = (await secRes.json()) as { sections?: SectionOption[]; error?: string }
      const blkJson = (await blkRes.json()) as {
        blocks?: BlockRow[]
        availableVillages?: VillageOption[]
        sites?: SiteOption[]
        error?: string
      }
      const vsJson = (await vsRes.json()) as { users?: VsUser[]; error?: string }
      if (!blkRes.ok) throw new Error(blkJson.error || "Failed to load village blocks")

      const secList = secJson.sections ?? []
      setSections(secList)
      setBlocks(blkJson.blocks ?? [])
      setVillages(blkJson.availableVillages ?? [])
      setSites(blkJson.sites ?? [])
      setVsUsers(vsJson.users ?? [])
      if (secList.length > 0) {
        setSectionName((prev) => prev || secList[0].name)
      }
    } catch (e) {
      toast({
        title: "Load failed",
        description: e instanceof Error ? e.message : "Could not load blocks",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const sectionVillages = useMemo(
    () => villages.filter((v) => !sectionName || v.section === sectionName),
    [villages, sectionName],
  )

  const filteredSectionVillages = useMemo(() => {
    const q = villageSearch.trim().toLowerCase()
    if (!q) return sectionVillages
    return sectionVillages.filter((v) => v.name.toLowerCase().includes(q))
  }, [sectionVillages, villageSearch])

  const sectionSites = useMemo(
    () => sites.filter((s) => !sectionName || s.section === sectionName),
    [sites, sectionName],
  )

  const sitesBySelectedVillage = useMemo(() => {
    const grouped = new Map<string, SiteOption[]>()
    for (const vName of selectedVillages) {
      grouped.set(vName, [])
    }
    for (const s of sectionSites) {
      if (grouped.has(s.village)) {
        grouped.get(s.village)!.push(s)
      }
    }
    return grouped
  }, [sectionSites, selectedVillages])

  const selectedLocationsTotal = useMemo(() => {
    let n = 0
    for (const list of sitesBySelectedVillage.values()) n += list.length
    return n
  }, [sitesBySelectedVillage])

  const freeSelectedLocationsTotal = useMemo(() => {
    let n = 0
    for (const list of sitesBySelectedVillage.values()) {
      n += list.filter((s) => !s.currentBlock).length
    }
    return n
  }, [sitesBySelectedVillage])

  const availableCountByVillage = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of sectionSites) {
      if (!s.currentBlock) {
        counts.set(s.village, (counts.get(s.village) ?? 0) + 1)
      }
    }
    return counts
  }, [sectionSites])

  const toggleVillage = (name: string, checked: boolean) => {
    const villageSites = sectionSites.filter((s) => s.village === name)
    const freeIds = villageSites.filter((s) => !s.currentBlock).map((s) => s.id)
    const allIds = villageSites.map((s) => s.id)
    if (checked) {
      if (freeIds.length === 0) return
      setSelectedVillages((prev) => (prev.includes(name) ? prev : [...prev, name]))
      // Auto-select only unassigned locations inside the newly selected village
      setSelectedSurveyIds((prev) => [...new Set([...prev, ...freeIds])])
    } else {
      setSelectedVillages((prev) => prev.filter((x) => x !== name))
      const removeSet = new Set(allIds)
      setSelectedSurveyIds((prev) => prev.filter((id) => !removeSet.has(id)))
    }
  }

  const selectAllVillages = () => {
    const selectableVillages = sectionVillages
      .filter((v) => (availableCountByVillage.get(v.name) ?? 0) > 0)
      .map((v) => v.name)
    setSelectedVillages(selectableVillages)
    setSelectedSurveyIds(sectionSites.filter((s) => !s.currentBlock).map((s) => s.id))
  }

  const clearAllVillages = () => {
    setSelectedVillages([])
    setSelectedSurveyIds([])
  }

  const toggleSurvey = (surveyId: string, checked: boolean) => {
    const site = sectionSites.find((s) => s.id === surveyId)
    if (checked && site?.currentBlock) return
    setSelectedSurveyIds((prev) =>
      checked ? [...new Set([...prev, surveyId])] : prev.filter((id) => id !== surveyId),
    )
  }

  const toggleVillageSites = (villageName: string, selectAll: boolean) => {
    const list = sitesBySelectedVillage.get(villageName) ?? []
    const freeIds = list.filter((s) => !s.currentBlock).map((s) => s.id)
    const idSet = new Set(list.map((s) => s.id))
    setSelectedSurveyIds((prev) =>
      selectAll ? [...new Set([...prev, ...freeIds])] : prev.filter((id) => !idSet.has(id)),
    )
  }

  const handleCreateBlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sectionName || !blockName.trim() || selectedVillages.length === 0) {
      toast({
        title: "Fill all required fields",
        description: "Choose a section, enter a block name, and select at least one village.",
        variant: "destructive",
      })
      return
    }
    if (selectedSurveyIds.length === 0) {
      toast({
        title: "Select at least one location",
        description: "Keep at least one site checked under the selected village(s).",
        variant: "destructive",
      })
      return
    }
    setSaving(true)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/blocks", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert",
          sectionName,
          blockName: blockName.trim(),
          villages: selectedVillages,
          surveyIds: selectedSurveyIds,
          villageSupervisorId: assignVsId === "__none__" ? undefined : assignVsId,
        }),
      })
      const json = (await res.json()) as { updatedCount?: number; error?: string }
      if (!res.ok) throw new Error(json.error || "Could not create block")
      toast({
        title: "Village block saved",
        description: `"${blockName.trim()}" created across ${json.updatedCount ?? 0} site(s).`,
      })
      setBlockName("")
      setSelectedVillages([])
      setSelectedSurveyIds([])
      setVillageSearch("")
      setAssignVsId("__none__")
      await loadData()
    } catch (err) {
      toast({
        title: "Save failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  const handleReassign = async (block: BlockRow) => {
    const key = `${block.section}::${block.name}`
    const target = reassignByKey[key]
    if (!target) return
    setBusyKey(key)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/blocks", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reassign",
          sectionName: block.section,
          blockName: block.name,
          villageSupervisorId: target === "__unassign" ? null : target,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Reassign failed")
      toast({
        title: "Block handler updated",
        description: `All sites and stock for "${block.name}" updated.`,
      })
      setReassignByKey((prev) => ({ ...prev, [key]: "" }))
      await loadData()
    } catch (err) {
      toast({
        title: "Reassign failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setBusyKey(null)
    }
  }

  const handleRemoveBlock = async (block: BlockRow) => {
    const key = `${block.section}::${block.name}`
    setBusyKey(key)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/blocks", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "remove",
          sectionName: block.section,
          blockName: block.name,
        }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Could not remove block")
      toast({ title: "Block dissolved", description: `Villages from "${block.name}" are ungrouped again.` })
      await loadData()
    } catch (err) {
      toast({
        title: "Remove failed",
        description: err instanceof Error ? err.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="w-full max-w-5xl mx-auto px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
            <Link href="/assignments">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Assignments
            </Link>
          </Button>
          <div className="flex items-center gap-2">
            <Layers className="h-6 w-6 text-primary" />
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground">Village Blocks</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Group villages into named blocks and dispatch material directly to a block. If a Village Supervisor leaves, reassign the block in one click — all stock stays with the block.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreateUsers ? (
            <Button asChild size="sm" className="bg-gradient-primary-button text-white hover:opacity-90">
              <Link href="/users/new?next=/assignments/blocks">
                <UserPlus className="h-4 w-4 mr-1.5" />
                Create Coordinator
              </Link>
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {isSingleCoordinatorMode && !modeLoading ? (
        <div className="space-y-4">
          <Card className="border-amber-200 bg-amber-50/60">
            <CardContent className="py-4 text-sm text-amber-900">
              <strong>Single coordinator mode is active.</strong> Multi-block splitting is disabled so one coordinator
              owns each entire section. Switch to <em>Multiple coordinators per section</em> in{" "}
              <Link href="/settings" className="font-medium underline underline-offset-2">
                Settings
              </Link>{" "}
              if you want to split villages into blocks.
            </CardContent>
          </Card>
          <SectionCoordinatorCard nextAfterCreate="/assignments/blocks" onAssigned={() => void loadData()} />
        </div>
      ) : null}

      {/* Create Block */}
      {!isSingleCoordinatorMode ? (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Create Village Block</CardTitle>
          <CardDescription>
            Stored directly on existing surveys — zero extra database tables required.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateBlock} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Section *</Label>
                <Select
                  value={sectionName}
                  onValueChange={(v) => {
                    setSectionName(v)
                    setSelectedVillages([])
                    setSelectedSurveyIds([])
                    setVillageSearch("")
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose section..." />
                  </SelectTrigger>
                  <SelectContent>
                    {sections.map((s) => (
                      <SelectItem key={s.id} value={s.name}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="blockName">Block Name *</Label>
                <Input
                  id="blockName"
                  value={blockName}
                  onChange={(e) => setBlockName(e.target.value)}
                  placeholder="e.g. Adoni Block A"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Assign Handler (optional)</Label>
                <Select value={assignVsId} onValueChange={setAssignVsId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Optional..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— Assign later —</SelectItem>
                    {vsUsers.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>Select Villages in this Block *</Label>
                <Popover open={villagePickerOpen} onOpenChange={setVillagePickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      role="combobox"
                      aria-expanded={villagePickerOpen}
                      className="w-full justify-between font-normal sm:max-w-md"
                    >
                      <span className="truncate">
                        {selectedVillages.length === 0
                          ? "Select villages..."
                          : `${selectedVillages.length} village${selectedVillages.length === 1 ? "" : "s"} selected`}
                      </span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-2" align="start">
                    <div className="space-y-2">
                      <Input
                        placeholder="Search villages..."
                        value={villageSearch}
                        onChange={(e) => setVillageSearch(e.target.value)}
                        className="h-8 text-sm"
                      />
                      <div className="flex items-center justify-between px-1 text-xs">
                        <button
                          type="button"
                          className="text-primary hover:underline"
                          onClick={selectAllVillages}
                        >
                          Select all ({sectionVillages.length})
                        </button>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground"
                          onClick={clearAllVillages}
                        >
                          Clear
                        </button>
                      </div>
                      <div className="max-h-56 overflow-y-auto space-y-1 border-t pt-1">
                        {filteredSectionVillages.length === 0 ? (
                          <p className="py-3 text-center text-xs text-muted-foreground">
                            No matching villages.
                          </p>
                        ) : (
                          filteredSectionVillages.map((v) => {
                            const freeCount = availableCountByVillage.get(v.name) ?? 0
                            const allTaken = freeCount === 0
                            return (
                              <label
                                key={`${v.section}-${v.name}`}
                                className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm ${
                                  allTaken
                                    ? "cursor-not-allowed opacity-55"
                                    : "cursor-pointer hover:bg-muted/60"
                                }`}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <Checkbox
                                    checked={selectedVillages.includes(v.name)}
                                    disabled={allTaken}
                                    onCheckedChange={(c) => toggleVillage(v.name, Boolean(c))}
                                  />
                                  <span className="truncate">{v.name}</span>
                                </span>
                                <span className="text-[11px] text-muted-foreground shrink-0">
                                  {allTaken
                                    ? `Assigned · ${v.currentBlock ?? "block"}`
                                    : freeCount < v.count
                                      ? `${freeCount}/${v.count} free`
                                      : `${v.count}`}
                                </span>
                              </label>
                            )
                          })
                        )}
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>

                {selectedVillages.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {selectedVillages.map((vName) => (
                      <Badge key={vName} variant="secondary" className="gap-1 pr-1">
                        <span>{vName}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${vName}`}
                          className="rounded-full p-0.5 hover:bg-muted"
                          onClick={() => toggleVillage(vName, false)}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>

              {selectedVillages.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label>
                      Locations under selected village{selectedVillages.length === 1 ? "" : "s"} (
                      {selectedSurveyIds.length} / {freeSelectedLocationsTotal} available selected
                      {freeSelectedLocationsTotal < selectedLocationsTotal
                        ? ` · ${selectedLocationsTotal - freeSelectedLocationsTotal} already in another block`
                        : ""}
                      )
                    </Label>
                    <div className="flex gap-3 text-xs">
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() => {
                          const allFreeIds: string[] = []
                          for (const list of sitesBySelectedVillage.values()) {
                            for (const s of list) {
                              if (!s.currentBlock) allFreeIds.push(s.id)
                            }
                          }
                          setSelectedSurveyIds(allFreeIds)
                        }}
                      >
                        Select all available
                      </button>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => setSelectedSurveyIds([])}
                      >
                        Deselect all
                      </button>
                    </div>
                  </div>
                  <div className="rounded-lg border border-border max-h-72 overflow-y-auto divide-y">
                    {selectedVillages.map((vName) => {
                      const list = sitesBySelectedVillage.get(vName) ?? []
                      const selectedInVillage = list.filter((s) => selectedSurveyIds.includes(s.id)).length
                      return (
                        <div key={vName} className="p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 px-1">
                            <span className="text-xs font-semibold text-foreground">
                              {vName}{" "}
                              <span className="font-normal text-muted-foreground">
                                ({selectedInVillage}/{list.length} selected)
                              </span>
                            </span>
                            <div className="flex gap-2.5 text-[11px]">
                              <button
                                type="button"
                                className="text-primary hover:underline"
                                onClick={() => toggleVillageSites(vName, true)}
                              >
                                Select all
                              </button>
                              <button
                                type="button"
                                className="text-muted-foreground hover:text-foreground"
                                onClick={() => toggleVillageSites(vName, false)}
                              >
                                Deselect all
                              </button>
                            </div>
                          </div>
                          {list.length === 0 ? (
                            <p className="px-1 text-xs text-muted-foreground">No locations in this village.</p>
                          ) : (
                            <div className="space-y-1">
                              {list.map((s) => {
                                const alreadyInBlock = Boolean(s.currentBlock)
                                const checked = !alreadyInBlock && selectedSurveyIds.includes(s.id)
                                return (
                                  <label
                                    key={s.id}
                                    className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-sm transition ${
                                      alreadyInBlock
                                        ? "cursor-not-allowed border-border bg-muted/40 opacity-65"
                                        : checked
                                          ? "cursor-pointer border-emerald-300 bg-emerald-50/50"
                                          : "cursor-pointer border-border hover:bg-muted/40"
                                    }`}
                                  >
                                    <span className="flex items-center gap-2.5 min-w-0">
                                      <Checkbox
                                        checked={checked}
                                        disabled={alreadyInBlock}
                                        onCheckedChange={(c) => toggleSurvey(s.id, Boolean(c))}
                                      />
                                      <span className="min-w-0 truncate">
                                        <span className="font-medium text-foreground">{s.beneficiaryName}</span>
                                        <span className="ml-2 text-xs text-muted-foreground">
                                          {s.serviceNo ? `${s.serviceNo} · ` : ""}
                                          <span className="font-mono">{s.id}</span>
                                        </span>
                                      </span>
                                    </span>
                                    {s.currentBlock ? (
                                      <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[10px] shrink-0">
                                        Already in {s.currentBlock}
                                      </Badge>
                                    ) : null}
                                  </label>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <Button type="submit" disabled={saving || selectedSurveyIds.length === 0} className="bg-green-600 text-white hover:bg-green-700">
              <Plus className="h-4 w-4 mr-2" />
              {saving
                ? "Saving..."
                : selectedSurveyIds.length > 0
                  ? `Save Village Block (${selectedSurveyIds.length} site${selectedSurveyIds.length === 1 ? "" : "s"})`
                  : "Save Village Block"}
            </Button>
          </form>
        </CardContent>
      </Card>
      ) : null}

      {/* Existing Blocks */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Existing Village Blocks ({blocks.length})</h2>
        {loading ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">Loading blocks...</CardContent>
          </Card>
        ) : blocks.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No village blocks created yet — use the form above to group villages into your first block.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4">
            {blocks.map((block) => {
              const key = `${block.section}::${block.name}`
              const pick = reassignByKey[key] ?? ""
              return (
                <Card key={key}>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{block.name}</CardTitle>
                        <CardDescription>
                          Section: {block.section} · {block.count} site{block.count === 1 ? "" : "s"}
                        </CardDescription>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        disabled={busyKey === key}
                        onClick={() => void handleRemoveBlock(block)}
                      >
                        <Trash2 className="h-4 w-4 mr-1" />
                        Dissolve
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {block.villages.map((v) => (
                        <Badge key={v} variant="secondary">
                          {v}
                        </Badge>
                      ))}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Current handler:{" "}
                      {block.supervisors.length > 0 ? (
                        <span className="font-medium text-foreground">
                          {block.supervisors.map((s) => s.name).join(", ")}
                        </span>
                      ) : (
                        <span className="text-amber-600">Unassigned</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={pick}
                        onValueChange={(v) => setReassignByKey((prev) => ({ ...prev, [key]: v }))}
                      >
                        <SelectTrigger className="w-[260px]">
                          <SelectValue placeholder="Reassign village supervisor..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__unassign">— Unassign —</SelectItem>
                          {vsUsers.map((u) => (
                            <SelectItem key={u.id} value={u.id}>
                              {u.name} ({u.email})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        size="sm"
                        disabled={!pick || busyKey === key}
                        onClick={() => void handleReassign(block)}
                      >
                        <UserCheck className="h-4 w-4 mr-1" />
                        Update Handler
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
