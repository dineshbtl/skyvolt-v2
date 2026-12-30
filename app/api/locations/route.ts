import { NextResponse } from "next/server"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import { resolveActorScope } from "@/lib/server/location-scope"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

function escapeIlike(v: string): string {
  return v.replace(/[%_\\]/g, "\\$&")
}

/**
 * Pure V1 locations list — reads directly from `surveys` + `house_material_delivery`.
 * NO extra `locations` or `location_assignments` tables.
 */
export async function GET(request: Request) {
  try {
    const actor = await resolveAuthenticatedActor(request)
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    const { searchParams } = new URL(request.url)
    const sectionFilter = (searchParams.get("sectionId") ?? "").trim()
    const search = (searchParams.get("search") ?? "").trim()
    const assignment = (searchParams.get("assignment") ?? "").trim()
    const limitRaw = Number(searchParams.get("limit") ?? "200")
    const offsetRaw = Number(searchParams.get("offset") ?? "0")
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 200
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0

    if (scope.mode === "sections" && scope.sectionNames.length === 0) {
      return NextResponse.json({ items: [], total: 0 })
    }

    let query = q(supabase)
      .from("surveys")
      .select("id, project_id, service_no, beneficiary_name, mobile, status, installer_id, site_location, site_details", {
        count: "exact",
      })
      .eq("project_id", ACTIVE_PROJECT_ID)
      .order("created_at", { ascending: false })

    if (scope.mode === "sections") {
      if (sectionFilter && !scope.sectionNames.includes(sectionFilter)) {
        return NextResponse.json({ items: [], total: 0 })
      }
      query = sectionFilter
        ? query.eq("site_location->>section", sectionFilter)
        : query.in("site_location->>section", scope.sectionNames)
    } else if (scope.mode === "village_supervisor") {
      query = query.eq("site_details->>villageSupervisorId", scope.userId)
      if (sectionFilter) query = query.eq("site_location->>section", sectionFilter)
    } else if (scope.mode === "installer") {
      query = query.eq("installer_id", scope.userId)
    } else if (sectionFilter) {
      query = query.eq("site_location->>section", sectionFilter)
    }

    if (search) {
      const p = `%${escapeIlike(search)}%`
      query = query.or(`service_no.ilike.${p},beneficiary_name.ilike.${p},mobile.ilike.${p},id.ilike.${p}`)
    }

    const { data, error, count } = await query.range(offset, offset + limit - 1)
    if (error) throw error

    const rows = (data ?? []) as Array<{
      id: string
      project_id: string
      service_no: string
      beneficiary_name: string
      mobile?: string | null
      status: string
      installer_id?: string | null
      site_location?: Record<string, string | undefined> | null
      site_details?: Record<string, unknown> | null
    }>

    const surveyIds = rows.map((r) => r.id)
    const profileIds = new Set<string>()
    for (const r of rows) {
      if (typeof r.site_details?.villageSupervisorId === "string" && r.site_details.villageSupervisorId) {
        profileIds.add(r.site_details.villageSupervisorId)
      }
      if (r.installer_id) profileIds.add(r.installer_id)
    }

    const materialCountBySurvey = new Map<string, number>()
    const profileMap = new Map<string, { id: string; name: string; email: string }>()

    const [profRes, delivRes] = await Promise.all([
      profileIds.size > 0
        ? q(supabase).from("profiles").select("id, name, email").in("id", [...profileIds])
        : Promise.resolve({ data: [] }),
      surveyIds.length > 0
        ? q(supabase)
            .from("house_material_delivery")
            .select("to_household_id, status")
            .in("to_household_id", surveyIds)
            .neq("status", "returned")
        : Promise.resolve({ data: [] }),
    ])

    for (const p of (profRes.data ?? []) as Array<{ id: string; name: string; email: string }>) {
      profileMap.set(p.id, p)
    }
    for (const d of (delivRes.data ?? []) as Array<{ to_household_id?: string }>) {
      if (!d.to_household_id) continue
      materialCountBySurvey.set(
        d.to_household_id,
        (materialCountBySurvey.get(d.to_household_id) ?? 0) + 1,
      )
    }

    let items = rows.map((r) => {
      const loc = r.site_location ?? {}
      const details = r.site_details ?? {}
      const secName = String(loc.section ?? "").trim()
      const vsId = typeof details.villageSupervisorId === "string" ? details.villageSupervisorId : ""
      const instId = r.installer_id ?? ""
      return {
        id: r.id,
        projectId: r.project_id,
        sectionId: secName,
        sectionName: secName,
        sectionCode: secName,
        serviceNo: r.service_no,
        beneficiaryName: r.beneficiary_name,
        circle: loc.circle,
        division: loc.division,
        subDivision: loc.subDivision,
        district: loc.district,
        mandal: loc.mandal,
        villageName: loc.village,
        mobile: r.mobile ?? undefined,
        address: loc.address,
        pinCode: loc.pinCode,
        surveyId: r.id,
        status: r.status,
        villageSupervisor: vsId ? profileMap.get(vsId) ?? { id: vsId, name: vsId, email: "" } : null,
        installer: instId ? profileMap.get(instId) ?? { id: instId, name: instId, email: "" } : null,
        mappedMaterialCount: materialCountBySurvey.get(r.id) ?? 0,
      }
    })

    if (assignment === "unassigned_vs") items = items.filter((i) => !i.villageSupervisor)
    else if (assignment === "assigned_vs") items = items.filter((i) => Boolean(i.villageSupervisor))
    else if (assignment === "unassigned_installer") items = items.filter((i) => !i.installer)
    else if (assignment === "assigned_installer") items = items.filter((i) => Boolean(i.installer))

    return NextResponse.json({
      items,
      total: count ?? items.length,
    })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
