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

type SurveyMini = {
  id: string
  beneficiary_name?: string | null
  service_no?: string | null
  site_location?: { section?: string; village?: string; mandal?: string } | null
  site_details?: {
    villageBlock?: string | null
    villageSupervisorId?: string | null
    villageSupervisorName?: string | null
  } | null
}

/**
 * Pure V1 Village Blocks API — stores block names directly in
 * `surveys.site_details.villageBlock` (NO extra tables).
 */
export async function GET(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["assign_staff", "warehouse.view"])
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)
    const { searchParams } = new URL(request.url)
    const sectionFilter = (searchParams.get("sectionId") ?? "").trim()

    if (scope.mode === "sections" && scope.sectionNames.length === 0) {
      return NextResponse.json({ blocks: [], availableVillages: [] })
    }

    let query = q(supabase)
      .from("surveys")
      .select("id, beneficiary_name, service_no, site_location, site_details")
      .eq("project_id", ACTIVE_PROJECT_ID)
      .limit(5000)

    if (scope.mode === "sections") {
      if (sectionFilter && !scope.sectionNames.includes(sectionFilter)) {
        return NextResponse.json({ blocks: [], availableVillages: [] })
      }
      query = sectionFilter
        ? query.eq("site_location->>section", sectionFilter)
        : query.in("site_location->>section", scope.sectionNames)
    } else if (scope.mode === "village_supervisor") {
      query = query.eq("site_details->>villageSupervisorId", scope.userId)
    } else if (sectionFilter) {
      query = query.eq("site_location->>section", sectionFilter)
    }

    const { data, error } = await query
    if (error) throw error

    const rows = (data ?? []) as SurveyMini[]
    const blockMap = new Map<
      string,
      {
        name: string
        section: string
        villages: Set<string>
        count: number
        supervisors: Map<string, string>
      }
    >()
    const villageMap = new Map<
      string,
      { name: string; section: string; count: number; currentBlock: string | null }
    >()

    for (const r of rows) {
      const sec = String(r.site_location?.section ?? "").trim()
      const vil = String(r.site_location?.village ?? "").trim()
      const blk = String(r.site_details?.villageBlock ?? "").trim()
      const vsId = String(r.site_details?.villageSupervisorId ?? "").trim()
      const vsName = String(r.site_details?.villageSupervisorName ?? vsId).trim()

      if (vil) {
        const vKey = `${sec}::${vil}`
        const ve = villageMap.get(vKey) ?? {
          name: vil,
          section: sec,
          count: 0,
          currentBlock: blk || null,
        }
        ve.count += 1
        if (blk) ve.currentBlock = blk
        villageMap.set(vKey, ve)
      }

      if (blk) {
        const bKey = `${sec}::${blk}`
        const be = blockMap.get(bKey) ?? {
          name: blk,
          section: sec,
          villages: new Set<string>(),
          count: 0,
          supervisors: new Map<string, string>(),
        }
        be.count += 1
        if (vil) be.villages.add(vil)
        if (vsId) be.supervisors.set(vsId, vsName || vsId)
        blockMap.set(bKey, be)
      }
    }

    const blocks = [...blockMap.values()]
      .sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name))
      .map((b) => ({
        name: b.name,
        section: b.section,
        villages: [...b.villages].sort((a, b2) => a.localeCompare(b2)),
        count: b.count,
        supervisors: [...b.supervisors.entries()].map(([id, name]) => ({ id, name })),
      }))

    const availableVillages = [...villageMap.values()].sort(
      (a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name),
    )

    const sites = rows
      .map((r) => ({
        id: r.id,
        beneficiaryName: String(r.beneficiary_name ?? "").trim() || r.id,
        serviceNo: String(r.service_no ?? "").trim(),
        section: String(r.site_location?.section ?? "").trim(),
        village: String(r.site_location?.village ?? "").trim(),
        currentBlock: String(r.site_details?.villageBlock ?? "").trim() || null,
      }))
      .sort(
        (a, b) =>
          a.section.localeCompare(b.section) ||
          a.village.localeCompare(b.village) ||
          a.beneficiaryName.localeCompare(b.beneficiaryName),
      )

    return NextResponse.json({ blocks, availableVillages, sites })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}

const BlockMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("upsert"),
    blockName: z.string().min(2).max(100),
    sectionName: z.string().min(1),
    villages: z.array(z.string().min(1)).min(1),
    surveyIds: z.array(z.string().min(1)).min(1).optional(),
    villageSupervisorId: z.string().min(1).nullable().optional(),
  }),
  z.object({
    action: z.literal("reassign"),
    blockName: z.string().min(1),
    sectionName: z.string().min(1),
    villageSupervisorId: z.string().min(1).nullable(),
  }),
  z.object({
    action: z.literal("remove"),
    blockName: z.string().min(1),
    sectionName: z.string().min(1),
  }),
])

export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["assign_staff"])
    if (actor.role === "village_supervisor" || actor.role === "installer") {
      return NextResponse.json(
        { error: "Forbidden: only section supervisors, managers, or admins can manage village blocks." },
        { status: 403 },
      )
    }
    const body = BlockMutationSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    const sec = body.sectionName.trim()
    if (scope.mode === "sections" && !scope.sectionNames.includes(sec)) {
      return NextResponse.json(
        { error: "Forbidden: you can only manage blocks inside your assigned section(s)." },
        { status: 403 },
      )
    }

    let vsName: string | null = null
    const vsId = "villageSupervisorId" in body ? body.villageSupervisorId ?? null : null
    if (vsId) {
      const { data: prof } = await q(supabase)
        .from("profiles")
        .select("id, name, role")
        .eq("id", vsId)
        .maybeSingle()
      const p = prof as { id?: string; name?: string; role?: string } | null
      if (!p || p.role !== "village_supervisor") {
        return NextResponse.json(
          { error: "Assigned user must have role 'village_supervisor'." },
          { status: 400 },
        )
      }
      vsName = p.name ?? vsId
    }

    let query = q(supabase)
      .from("surveys")
      .select("id, beneficiary_name, site_location, site_details")
      .eq("project_id", ACTIVE_PROJECT_ID)
      .eq("site_location->>section", sec)
      .limit(5000)

    if (body.action === "upsert") {
      if (body.surveyIds && body.surveyIds.length > 0) {
        query = query.in("id", body.surveyIds)
      } else {
        query = query.in("site_location->>village", body.villages)
      }
    } else {
      query = query.eq("site_details->>villageBlock", body.blockName.trim())
    }

    const { data: rows, error: selErr } = await query
    if (selErr) throw selErr
    const matched = (rows ?? []) as SurveyMini[]
    if (matched.length === 0) {
      return NextResponse.json({ error: "No matching surveys found for this block." }, { status: 400 })
    }

    // Restrict duplicates: block any site already assigned to a different block
    if (body.action === "upsert") {
      if (vsId) {
        const coordMode = await getCoordinatorAssignmentMode()
        if (coordMode === "single") {
          return NextResponse.json(
            {
              error:
                "Single coordinator mode is enabled. Assign one coordinator for the entire section from Assignments instead of per block, or enable Multiple Coordinators in Settings.",
            },
            { status: 409 },
          )
        }
      }
      const targetBlockNorm = body.blockName.trim().toLowerCase()
      const conflicts = matched.filter((srv) => {
        const existingBlock = String(srv.site_details?.villageBlock ?? "").trim()
        return existingBlock && existingBlock.toLowerCase() !== targetBlockNorm
      })
      if (conflicts.length > 0) {
        const preview = conflicts
          .slice(0, 5)
          .map((c) => {
            const label = String(c.beneficiary_name ?? "").trim() || c.id
            const existingBlock = String(c.site_details?.villageBlock ?? "").trim()
            return `${label} (${c.id}) in "${existingBlock}"`
          })
          .join(", ")
        const extra = conflicts.length > 5 ? ` and ${conflicts.length - 5} more` : ""
        return NextResponse.json(
          {
            error: `Cannot add site(s) already assigned to another block: ${preview}${extra}. Dissolve the existing block first.`,
          },
          { status: 409 },
        )
      }
    }

    for (let i = 0; i < matched.length; i += 20) {
      const chunk = matched.slice(i, i + 20)
      await Promise.all(
        chunk.map((srv) => {
          const prev = srv.site_details && typeof srv.site_details === "object" ? { ...srv.site_details } : {}
          if (body.action === "remove") {
            delete prev.villageBlock
          } else if (body.action === "upsert") {
            prev.villageBlock = body.blockName.trim()
            if (body.villageSupervisorId !== undefined) {
              prev.villageSupervisorId = vsId
              prev.villageSupervisorName = vsName
            }
          } else if (body.action === "reassign") {
            prev.villageSupervisorId = vsId
            prev.villageSupervisorName = vsName
          }
          return q(supabase).from("surveys").update({ site_details: prev }).eq("id", srv.id)
        }),
      )
    }

    return NextResponse.json({ ok: true, updatedCount: matched.length })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
