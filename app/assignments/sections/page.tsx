"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, UserPlus, Trash2, RefreshCw } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"

type SectionItem = {
  id: string
  code: string
  name: string
  district?: string
  locationCount: number
  supervisors: Array<{ id: string; name: string; email: string }>
}

type SupervisorUser = {
  id: string
  name: string
  email: string
  role: string
}

export default function SectionAssignmentsPage() {
  const [sections, setSections] = useState<SectionItem[]>([])
  const [supervisors, setSupervisors] = useState<SupervisorUser[]>([])
  const [selectedBySection, setSelectedBySection] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const headers = await buildAuthHeaders(true)
      const [secRes, userRes] = await Promise.all([
        fetch("/api/sections", { headers }),
        fetch("/api/hierarchy/users?role=supervisor", { headers }),
      ])
      const secJson = (await secRes.json()) as { sections?: SectionItem[]; error?: string }
      const userJson = (await userRes.json()) as { users?: SupervisorUser[]; error?: string }
      if (!secRes.ok) throw new Error(secJson.error || "Failed to load sections")
      if (!userRes.ok) throw new Error(userJson.error || "Failed to load supervisors")
      setSections(secJson.sections ?? [])
      setSupervisors(userJson.users ?? [])
    } catch (e) {
      toast({
        title: "Load failed",
        description: e instanceof Error ? e.message : "Could not load section assignments",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleAssign = async (sectionId: string, supervisorId: string, action: "assign" | "unassign") => {
    setSavingId(sectionId)
    try {
      const headers = await buildAuthHeaders(true)
      const res = await fetch("/api/assignments/sections", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ sectionId, supervisorId, action }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(json.error || "Update failed")
      toast({
        title: action === "assign" ? "Supervisor assigned" : "Supervisor removed",
      })
      setSelectedBySection((prev) => ({ ...prev, [sectionId]: "" }))
      await loadData()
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
    <div className="w-full max-w-5xl mx-auto px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
            <Link href="/assignments">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Assignments
            </Link>
          </Button>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">Section → Section Supervisor</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Assign one or more Section Supervisors to each section. Once assigned, a supervisor only sees locations and dispatches for their own section(s).
          </p>
        </div>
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
                  <div className="flex flex-wrap gap-2">
                    {sec.supervisors.length === 0 ? (
                      <span className="text-xs text-amber-600">No Section Supervisor assigned yet.</span>
                    ) : (
                      sec.supervisors.map((sup) => (
                        <Badge key={sup.id} variant="outline" className="py-1 px-2.5 gap-2">
                          <span>
                            {sup.name} <span className="text-muted-foreground">({sup.email})</span>
                          </span>
                          <button
                            type="button"
                            className="text-destructive hover:opacity-80"
                            onClick={() => void handleAssign(sec.id, sup.id, "unassign")}
                            disabled={savingId === sec.id}
                            aria-label={`Remove ${sup.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </Badge>
                      ))
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Select
                      value={pick}
                      onValueChange={(val) => setSelectedBySection((prev) => ({ ...prev, [sec.id]: val }))}
                    >
                      <SelectTrigger className="w-[280px]">
                        <SelectValue placeholder="Select Section Supervisor..." />
                      </SelectTrigger>
                      <SelectContent>
                        {supervisors.length === 0 ? (
                          <SelectItem value="__none" disabled>
                            No supervisor users found
                          </SelectItem>
                        ) : (
                          supervisors.map((u) => (
                            <SelectItem key={u.id} value={u.id}>
                              {u.name} ({u.email})
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      disabled={!pick || pick === "__none" || savingId === sec.id}
                      onClick={() => void handleAssign(sec.id, pick, "assign")}
                    >
                      <UserPlus className="h-4 w-4 mr-1" />
                      Assign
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
