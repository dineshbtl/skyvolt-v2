import { NextResponse } from "next/server"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { isSelfServiceInstallationMode } from "@/lib/installation-workflow"
import { resolveActorScope } from "@/lib/server/location-scope"
import { tryResolveAuthenticatedActor } from "@/lib/server/authz"
import { getInstallationWorkflowMode } from "@/lib/server/project-settings"
import { mapSelfServiceSurveyRow } from "@/lib/server/self-service-survey-list"
import {
  SURVEY_PICKER_COLUMNS,
  SURVEY_PICKER_COLUMNS_LEGACY,
  SURVEY_PICKER_VIEW_COLUMNS,
} from "@/lib/supabase/survey-list-columns"
import { createSupabaseServerClient } from "@/lib/supabase/server"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

function escapeIlike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}

type SurveyRow = {
  id: string
  beneficiary_name: string
  service_no: string
  aadhar_no?: string
  mobile?: string
  status: string
  site_location?: { district?: string }
  site_details?: unknown
  installer_id?: string | null
  latest_installation_id?: string | null
  latest_installation_status?: string | null
  installation_id?: string | null
  installation_status?: string | null
}

function mapSurveyRow(s: SurveyRow) {
  return {
    id: s.id,
    beneficiaryName: s.beneficiary_name,
    serviceNo: s.service_no,
    aadharNo: s.aadhar_no,
    mobile: s.mobile,
    status: s.status,
    district: s.site_location?.district,
  }
}

function isMissingLatestInstallationColumn(error: unknown): boolean {
  const msg = String((error as { message?: string })?.message ?? "").toLowerCase()
  return msg.includes("latest_installation") && msg.includes("column")
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const limitRaw = Number(searchParams.get("limit") ?? 20)
    const offsetRaw = Number(searchParams.get("offset") ?? 0)
    const search = (searchParams.get("search") ?? "").trim()
    const includeTotal = searchParams.get("includeTotal") !== "false"

    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 20
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0
    const withCount = includeTotal && offset === 0

    const actor = await tryResolveAuthenticatedActor(req)
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const workflowMode = await getInstallationWorkflowMode()
    const isInstaller = actor?.role === "installer"
    const installerSelfService = isInstaller && isSelfServiceInstallationMode(workflowMode)

    // Pure V1 scoping using surveys.site_location->>section and surveys.site_details->>villageSupervisorId
    let scopedSectionNames: string[] | null = null
    let scopedVillageSupId: string | null = null
    if (actor && (actor.role === "supervisor" || actor.role === "village_supervisor")) {
      const scope = await resolveActorScope(supabase, actor)
      if (scope.mode === "sections") {
        if (scope.sectionNames.length === 0) {
          return NextResponse.json({ items: [], total: 0, installationWorkflowMode: workflowMode })
        }
        scopedSectionNames = scope.sectionNames
      } else if (scope.mode === "village_supervisor") {
        scopedVillageSupId = scope.userId
      }
    }

    if (installerSelfService) {
      let query = q(supabase)
        .from("surveys")
        .select(SURVEY_PICKER_COLUMNS, withCount ? { count: "exact" } : undefined)
        .eq("project_id", ACTIVE_PROJECT_ID)
        .or("latest_installation_status.is.null,latest_installation_status.neq.completed")
        .order("created_at", { ascending: false })

      if (search) {
        const term = escapeIlike(search)
        const pattern = `%${term}%`
        query = query.or(
          `beneficiary_name.ilike.${pattern},service_no.ilike.${pattern},id.ilike.${pattern},aadhar_no.ilike.${pattern},mobile.ilike.${pattern}`,
        )
      }

      let { data, error, count } = await query.range(offset, offset + limit - 1)

      if (error && isMissingLatestInstallationColumn(error)) {
        query = q(supabase)
          .from("surveys_with_latest_installation")
          .select(SURVEY_PICKER_VIEW_COLUMNS, withCount ? { count: "exact" } : undefined)
          .eq("project_id", ACTIVE_PROJECT_ID)
          .or("installation_status.is.null,installation_status.neq.completed")
          .order("created_at", { ascending: false })
        if (search) {
          const term = escapeIlike(search)
          const pattern = `%${term}%`
          query = query.or(
            `beneficiary_name.ilike.${pattern},service_no.ilike.${pattern},id.ilike.${pattern},aadhar_no.ilike.${pattern},mobile.ilike.${pattern}`,
          )
        }
        ;({ data, error, count } = await query.range(offset, offset + limit - 1))
      }

      if (error) throw error

      const surveys = ((data ?? []) as SurveyRow[]).map((row) =>
        mapSelfServiceSurveyRow({
          ...row,
          installation_id: row.latest_installation_id ?? row.installation_id,
          installation_status: row.latest_installation_status ?? row.installation_status,
        }),
      )

      return NextResponse.json({
        items: surveys,
        total: withCount ? (count ?? surveys.length) : undefined,
        installationWorkflowMode: workflowMode,
      })
    }

    let installerAssignedLocations: string[] = []
    if (isInstaller && actor?.userId) {
      try {
        const { data: profileData } = await q(supabase)
          .from("profiles")
          .select("assigned_locations")
          .eq("id", actor.userId)
          .maybeSingle()
        installerAssignedLocations = (profileData?.assigned_locations as string[]) ?? []
      } catch {
        installerAssignedLocations = []
      }
    }

    let query = q(supabase)
      .from("surveys")
      .select(SURVEY_PICKER_COLUMNS, withCount ? { count: "exact" } : undefined)
      .eq("project_id", ACTIVE_PROJECT_ID)
      .order("created_at", { ascending: false })

    if (isInstaller && actor?.userId) {
      query = query.eq("installer_id", actor.userId)
    }

    if (scopedSectionNames && scopedSectionNames.length > 0) {
      query = query.in("site_location->>section", scopedSectionNames)
    }

    if (scopedVillageSupId) {
      query = query.eq("site_details->>villageSupervisorId", scopedVillageSupId)
    }

    if (installerAssignedLocations.length > 0) {
      query = query.in("site_location->>district", installerAssignedLocations)
    }

    if (search) {
      const term = escapeIlike(search)
      const pattern = `%${term}%`
      query = query.or(
        `beneficiary_name.ilike.${pattern},service_no.ilike.${pattern},id.ilike.${pattern},aadhar_no.ilike.${pattern},mobile.ilike.${pattern}`,
      )
    }

    let { data, error, count } = await query.range(offset, offset + limit - 1)

    if (error && isMissingLatestInstallationColumn(error)) {
      query = q(supabase)
        .from("surveys")
        .select(SURVEY_PICKER_COLUMNS_LEGACY, withCount ? { count: "exact" } : undefined)
        .eq("project_id", ACTIVE_PROJECT_ID)
        .order("created_at", { ascending: false })

      if (isInstaller && actor?.userId) {
        query = query.eq("installer_id", actor.userId)
      }

      if (installerAssignedLocations.length > 0) {
        query = query.in("site_location->>district", installerAssignedLocations)
      }

      if (search) {
        const term = escapeIlike(search)
        const pattern = `%${term}%`
        query = query.or(
          `beneficiary_name.ilike.${pattern},service_no.ilike.${pattern},id.ilike.${pattern},aadhar_no.ilike.${pattern},mobile.ilike.${pattern}`,
        )
      }

      ;({ data, error, count } = await query.range(offset, offset + limit - 1))
    }

    if (error) throw error

    const surveys = ((data ?? []) as SurveyRow[]).map(mapSurveyRow)

    return NextResponse.json({
      items: surveys,
      total: withCount ? (count ?? surveys.length) : undefined,
      installationWorkflowMode: workflowMode,
    })
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : String((error as { message?: string })?.message ?? "Failed to load surveys")
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
