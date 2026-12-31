import { NextResponse } from "next/server"
import { z } from "zod"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import { resolveActorScope } from "@/lib/server/location-scope"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"
import { getCoordinatorAssignmentMode } from "@/lib/server/project-settings"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const AssignLocationsSchema = z.object({
  locationIds: z.array(z.string().min(1)).max(500).optional(),
  assignEntireSection: z.boolean().optional(),
  sectionName: z.string().min(1).optional(),
  targetType: z.enum(["village_supervisor", "installer"]),
  targetUserId: z.string().min(1).nullable(),
})

/**
 * Pure V1 survey/location assignment:
 * - Village Supervisor stored in existing `surveys.site_details.villageSupervisorId`
 * - Installer stored in existing `surveys.installer_id`
 * NO extra `location_assignments` table.
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["assign_staff"])
    const body = AssignLocationsSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    if (actor.role === "village_supervisor" && body.targetType !== "installer") {
      return NextResponse.json(
        { error: "Forbidden: village supervisors can only assign installers." },
        { status: 403 },
      )
    }

    if (actor.role === "supervisor" && body.targetType !== "village_supervisor") {
      return NextResponse.json(
        { error: "Forbidden: section supervisors can only assign locations to coordinators (village supervisors)." },
        { status: 403 },
      )
    }

    let targetName: string | null = null
    if (body.targetUserId) {
      const { data: targetProfile, error: profErr } = await q(supabase)
        .from("profiles")
        .select("id, name, role")
        .eq("id", body.targetUserId)
        .maybeSingle()
      if (profErr) throw profErr
      const tp = targetProfile as { id?: string; name?: string; role?: string } | null
      if (!tp || tp.role !== body.targetType) {
        return NextResponse.json(
          { error: `Target user must have role '${body.targetType}'.` },
          { status: 400 },
        )
      }
      targetName = tp.name ?? null
    }

    const isEntireSection = body.assignEntireSection === true
    let rows: Array<{
      id: string
      site_location?: { section?: string } | null
      site_details?: Record<string, unknown> | null
    }> = []

    if (isEntireSection) {
      if (body.targetType !== "village_supervisor") {
        return NextResponse.json(
          { error: "Entire-section assignment is only supported for coordinators." },
          { status: 400 },
        )
      }
      const secName = (body.sectionName ?? "").trim()
      if (!secName) {
        return NextResponse.json({ error: "sectionName is required for entire-section assignment." }, { status: 400 })
      }
      if (scope.mode === "sections" && !scope.sectionNames.includes(secName)) {
        return NextResponse.json(
          { error: `Forbidden: you are not assigned to section "${secName}".` },
          { status: 403 },
        )
      }
      const { data: secSurveys, error: secErr } = await q(supabase)
        .from("surveys")
        .select("id, site_location, site_details")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .eq("site_location->>section", secName)
        .limit(10000)
      if (secErr) throw secErr
      rows = (secSurveys ?? []) as typeof rows
      if (rows.length === 0) {
        return NextResponse.json({ error: `No locations found in section "${secName}".` }, { status: 400 })
      }
    } else {
      if (!body.locationIds || body.locationIds.length === 0) {
        return NextResponse.json({ error: "Select at least one location to assign." }, { status: 400 })
      }
      const { data: surveys, error: srvErr } = await q(supabase)
        .from("surveys")
        .select("id, site_location, site_details")
        .in("id", body.locationIds)
      if (srvErr) throw srvErr
      rows = (surveys ?? []) as typeof rows
      if (rows.length === 0) {
        return NextResponse.json({ error: "No matching surveys found." }, { status: 400 })
      }
    }

    if (scope.mode === "sections") {
      const outside = rows.find((r) => {
        const sec = String(r.site_location?.section ?? "").trim()
        return !sec || !scope.sectionNames.includes(sec)
      })
      if (outside) {
        return NextResponse.json(
          { error: "Forbidden: one or more surveys are outside your assigned section(s)." },
          { status: 403 },
        )
      }
    } else if (scope.mode === "village_supervisor") {
      const outside = rows.find((r) => r.site_details?.villageSupervisorId !== actor.userId)
      if (outside) {
        return NextResponse.json(
          { error: "Forbidden: one or more surveys are not assigned to you." },
          { status: 403 },
        )
      }
    }

    // Enforce Single Coordinator per section mode for subset assignments
    if (!isEntireSection && body.targetType === "village_supervisor" && body.targetUserId) {
      const coordMode = await getCoordinatorAssignmentMode()
      if (coordMode === "single") {
        const targetSections = [
          ...new Set(rows.map((r) => String(r.site_location?.section ?? "").trim()).filter(Boolean)),
        ]
        for (const secName of targetSections) {
          const { data: secRows } = await q(supabase)
            .from("surveys")
            .select("id, site_details")
            .eq("project_id", ACTIVE_PROJECT_ID)
            .eq("site_location->>section", secName)
            .limit(10000)
          const selectedIds = new Set(rows.map((r) => r.id))
          const otherCoords = new Set<string>()
          for (const sr of (secRows ?? []) as Array<{ id: string; site_details?: { villageSupervisorId?: string | null } | null }>) {
            if (selectedIds.has(sr.id)) continue
            const cid = String(sr.site_details?.villageSupervisorId ?? "").trim()
            if (cid && cid !== body.targetUserId) otherCoords.add(cid)
          }
          if (otherCoords.size > 0) {
            return NextResponse.json(
              {
                error: `Single coordinator mode is enabled for "${secName}". Use "Assign / Reassign Entire Section" to switch the whole section to one coordinator, or enable Multiple Coordinators in Settings.`,
              },
              { status: 409 },
            )
          }
        }
      }
    }

    let updated = 0
    for (let i = 0; i < rows.length; i += 25) {
      const chunk = rows.slice(i, i + 25)
      await Promise.all(
        chunk.map(async (row) => {
          if (body.targetType === "village_supervisor") {
            const nextDetails = {
              ...(row.site_details && typeof row.site_details === "object" ? row.site_details : {}),
              villageSupervisorId: body.targetUserId,
              villageSupervisorName: targetName,
              assignedBySupervisorId: actor.userId,
            }
            const { error: updErr } = await q(supabase)
              .from("surveys")
              .update({ site_details: nextDetails })
              .eq("id", row.id)
            if (updErr) throw updErr
          } else {
            const { error: updErr } = await q(supabase)
              .from("surveys")
              .update({ installer_id: body.targetUserId })
              .eq("id", row.id)
            if (updErr) throw updErr
          }
          updated += 1
        }),
      )
    }

    return NextResponse.json({ ok: true, updated })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
