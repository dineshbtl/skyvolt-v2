"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { AlertTriangle, RefreshCw, Trash2, UserPlus } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { useRole } from "@/contexts/role-context"
import { hasAnyPermissionFromMap } from "@/lib/rbac"

type SectionItem = {
  id: string
  code: string
  name: string
  district?: string
  locationCount: number
  coordinators?: Array<{ id: string; name: string; count: number }>
  unassignedCoordinatorCount?: number
}

type CoordinatorUser = {
  id: string
  name: string
  email: string
}

export function SectionCoordinatorCard({
  nextAfterCreate = "/assignments/coordinators",
  onAssigned,
}: {
  nextAfterCreate?: string
  onAssigned?: () => void
}) {
  const { role, permissionMap } = useRole()
  const canCreateUsers = hasAnyPermissionFromMap(role, ["users.create", "manage_users"], permissionMap)

  const [sections, setSections] = useState<SectionItem[]>([])
  const [coordinators, setCoordinators] = useState<CoordinatorUser[]>([])
  const [selectedBySection, setSelectedBySection] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const headers = await buildAuthHeaders(true)
      const [secRes, userRes] = await Promise.all([
        fetch("/api/sections", { headers, cache: "no-store" }),
        fetch("/api/hierarchy/users?role=village_supervisor", { headers, cache: "no-store" }),
      ])
      const secJson = (await secRes.json()) as { sections?: SectionItem[]; error?: string }
      const userJson = (await userRes.json()) as { users?: CoordinatorUser[]; error?: string }
      if (!secRes.ok) throw new Error(secJson.error || "Failed to load sections")
      if (!userRes.ok) throw new Error(userJson.error || "Failed to load coordinators")
      setSections(secJson.sections ?? [])
      setCoordinators(userJson.users ?? [])
    } catch (e) {
      toast({
        title: "Load failed",
        description: e instanceof Error ? e.message : "Could not load section coordinators",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleAssign = async (
    sectionName: string,
    coordinatorId: string,
    action: "assign" | "unassign",
  ) => {
    setSavingId(sectionName)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/assignments/locations", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          assignEntireSection: true,
          sectionName,
          targetType: "village_supervisor",
          targetUserId: action === "unassign" ? null : coordinatorId,
        }),
      })
      const json = (await res.json()) as { updated?: number; error?: string }
      if (!res.ok) throw new Error(json.error || "Update failed")
      toast({
        title: action === "assign" ? "Coordinator assigned" : "Coordinator removed",
        description:
          action === "assign"
            ? `Updated ${json.updated ?? 0} location(s) in ${sectionName}.`
            : `Cleared coordinator across ${json.updated ?? 0} location(s) in ${sectionName}.`,
      })
      setSelectedBySection((prev) => ({ ...prev, [sectionName]: "" }))
      await loadData()
      onAssigned?.()
    } catch (e) {
      toast({
        title: "Action failed",
        description: e instanceof Error ? e.message : "Unexpected error",
        variant: "destructive",
      })
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canCreateUsers ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`/users/new?next=${encodeURIComponent(nextAfterCreate)}`}>
              <UserPlus className="h-4 w-4 mr-1" />
              Create Coordinator
            </Link>
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {loading ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">Loading sections...</CardContent>
        </Card>
      ) : sections.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            No sections found yet.{" "}
            <Link href="/locations/import" className="text-primary underline">
              Import section-wise locations from Excel
            </Link>{" "}
            first.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4">
          {sections.map((sec) => {
            const pick = selectedBySection[sec.id] ?? ""
            const coords = sec.coordinators ?? []
            const unassigned = sec.unassignedCoordinatorCount ?? 0
            const hasMultiple = coords.length > 1
            const singleCoord = coords.length === 1 ? coords[0] : null
            const emailById = new Map(coordinators.map((c) => [c.id, c.email]))

            return (
              <Card key={sec.id}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-lg">{sec.name}</CardTitle>
                      <CardDescription>
                        Code: <span className="font-mono">{sec.code}</span>
                        {sec.district ? ` · ${sec.district}` : ""}
                      </CardDescription>
                    </div>
                    <Badge variant="secondary">
                      {sec.locationCount} location{sec.locationCount === 1 ? "" : "s"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {coords.length === 0 ? (
                      <span className="text-xs text-amber-600">No Coordinator assigned yet.</span>
                    ) : hasMultiple ? (
                      <>
                        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 gap-1.5 py-1 px-2.5">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>
                            {coords.length} coordinators assigned ({coords.map((c) => `${c.name}: ${c.count}`).join(", ")}
                            {unassigned > 0 ? `, Unassigned: ${unassigned}` : ""})
                          </span>
                        </Badge>
                        <button
                          type="button"
                          className="text-xs text-destructive hover:opacity-80 inline-flex items-center gap-1"
                          onClick={() => void handleAssign(sec.id, "", "unassign")}
                          disabled={savingId === sec.id}
                          aria-label={`Clear all coordinators for ${sec.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Clear all
                        </button>
                      </>
                    ) : singleCoord ? (
                      <>
                        <Badge variant="outline" className="py-1 px-2.5 gap-2">
                          <span>
                            {singleCoord.name}
                            {emailById.get(singleCoord.id) ? (
                              <span className="text-muted-foreground"> ({emailById.get(singleCoord.id)})</span>
                            ) : null}
                            <span className="text-muted-foreground">
                              {" "}· {singleCoord.count}/{sec.locationCount}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="text-destructive hover:opacity-80"
                            onClick={() => void handleAssign(sec.id, singleCoord.id, "unassign")}
                            disabled={savingId === sec.id}
                            aria-label={`Remove ${singleCoord.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </Badge>
                        {unassigned > 0 ? (
                          <span className="text-xs text-amber-600">
                            {unassigned} location{unassigned === 1 ? "" : "s"} unassigned — assign below to cover all.
                          </span>
                        ) : null}
                      </>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Select
                      value={pick}
                      onValueChange={(val) => setSelectedBySection((prev) => ({ ...prev, [sec.id]: val }))}
                    >
                      <SelectTrigger className="w-[280px]">
                        <SelectValue placeholder="Select Coordinator..." />
                      </SelectTrigger>
                      <SelectContent>
                        {coordinators.length === 0 ? (
                          <SelectItem value="__none" disabled>
                            No coordinator users found
                          </SelectItem>
                        ) : (
                          coordinators.map((u) => (
                            <SelectItem key={u.id} value={u.id}>
                              {u.name} ({u.email})
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      disabled={!pick || pick === "__none" || savingId === sec.id || sec.locationCount === 0}
                      onClick={() => void handleAssign(sec.id, pick, "assign")}
                    >
                      <UserPlus className="h-4 w-4 mr-1" />
                      {hasMultiple || singleCoord ? "Reassign" : "Assign"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
