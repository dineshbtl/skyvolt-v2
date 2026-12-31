import { NextResponse } from "next/server"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import { resolveActorScope } from "@/lib/server/location-scope"
import { slugifySectionCode } from "@/lib/hierarchy/excel-parser"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/**
 * Pure V1 sections list — derived directly from `surveys.site_location->>section`
 * and `profiles.assigned_locations` (NO extra tables).
 */
export async function GET(request: Request) {
  try {
    const actor = await resolveAuthenticatedActor(request)
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    if (scope.mode === "installer") {
      return NextResponse.json({ sections: [] })
    }

    const [surveyRes, supRes] = await Promise.all([
      q(supabase)
        .from("surveys")
        .select("id, site_location, site_details")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .limit(10000),
      q(supabase)
        .from("profiles")
        .select("id, name, email, assigned_locations")
        .eq("role", "supervisor")
        .eq("status", "active"),
    ])

    if (surveyRes.error) throw surveyRes.error

    const countsByName = new Map<
      string,
      {
        name: string
        district?: string
        count: number
        unassignedCoordinatorCount: number
        coordinatorCounts: Map<string, { id: string; name: string; count: number }>
      }
    >()
    for (const row of (surveyRes.data ?? []) as Array<{
      site_location?: { section?: string; district?: string } | null
      site_details?: { villageSupervisorId?: string | null; villageSupervisorName?: string | null } | null
    }>) {
      const secName = String(row.site_location?.section ?? "").trim()
      if (!secName) continue

      if (scope.mode === "sections" && !scope.sectionNames.includes(secName)) continue
      if (scope.mode === "village_supervisor" && row.site_details?.villageSupervisorId !== scope.userId) continue

      let existing = countsByName.get(secName)
      if (!existing) {
        existing = {
          name: secName,
          district: row.site_location?.district || undefined,
          count: 0,
          unassignedCoordinatorCount: 0,
          coordinatorCounts: new Map(),
        }
        countsByName.set(secName, existing)
      }
      existing.count += 1
      if (!existing.district && row.site_location?.district) {
        existing.district = row.site_location.district
      }
      const vsId = String(row.site_details?.villageSupervisorId ?? "").trim()
      if (!vsId) {
        existing.unassignedCoordinatorCount += 1
      } else {
        const vsName = String(row.site_details?.villageSupervisorName ?? "").trim() || vsId
        const prev = existing.coordinatorCounts.get(vsId)
        if (prev) prev.count += 1
        else existing.coordinatorCounts.set(vsId, { id: vsId, name: vsName, count: 1 })
      }
    }

    // Also include sections explicitly assigned to the supervisor even if 0 surveys exist yet
    if (scope.mode === "sections") {
      for (const s of scope.sectionNames) {
        if (!countsByName.has(s)) {
          countsByName.set(s, {
            name: s,
            count: 0,
            unassignedCoordinatorCount: 0,
            coordinatorCounts: new Map(),
          })
        }
      }
    }

    const supervisorsBySection = new Map<string, Array<{ id: string; name: string; email: string }>>()
    for (const u of (supRes.data ?? []) as Array<{
      id: string
      name: string
      email: string
      assigned_locations?: string[] | null
    }>) {
      for (const secName of u.assigned_locations ?? []) {
        const key = String(secName).trim()
        if (!key) continue
        const list = supervisorsBySection.get(key) ?? []
        list.push({ id: u.id, name: u.name, email: u.email })
        supervisorsBySection.set(key, list)
      }
    }

    const sections = [...countsByName.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        id: s.name,
        projectId: ACTIVE_PROJECT_ID,
        code: slugifySectionCode(s.name),
        name: s.name,
        district: s.district,
        locationCount: s.count,
        supervisors: supervisorsBySection.get(s.name) ?? [],
        coordinators: [...s.coordinatorCounts.values()].sort((a, b) => b.count - a.count),
        unassignedCoordinatorCount: s.unassignedCoordinatorCount,
      }))

    return NextResponse.json({ sections })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
