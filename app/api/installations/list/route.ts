import { NextResponse } from "next/server"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { tryResolveAuthenticatedActor } from "@/lib/server/authz"
import {
  countInstallerAssignedSurveys,
  getInstallerAssignmentKpi,
} from "@/lib/server/installer-assignment-kpi"
import {
  EMPTY_INSTALLATIONS_KPI,
  enrichKpiWithSurveyCounts,
  getInstallationsKpiForProject,
  type InstallationsKpiPayload,
} from "@/lib/server/installations-kpi"
import {
  installerInstallationIdsNewestFirst,
  listInstallerInstallationsMerged,
  type InstallationListRow,
} from "@/lib/server/installer-installations-merge"
import {
  mapInstallationRowsToListItems,
  profileIdsForInstallationListSurveys,
} from "@/lib/server/installation-list-map"
import { isSelfServiceInstallationMode } from "@/lib/installation-workflow"
import type { InstallerListMode } from "@/lib/server/installer-installations-merge"
import { getInstallationWorkflowMode } from "@/lib/server/project-settings"
import { resolveActorScope } from "@/lib/server/location-scope"
import { createSupabaseServerClient } from "@/lib/supabase/server"

/** User-scoped list counts/KPI; must not use shared HTTP cache (installers vs admins). */
const PRIVATE_JSON_HEADERS = { "Cache-Control": "private, no-store" }

// Bypass Supabase v2 complex generic inference to prevent `never` types in route handlers
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/** Escape value for use in ilike pattern (%, _) */
function escapeIlike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}

const MAX_SURVEY_IDS_FOR_IN = 500
const INSTALLER_ASSIGNED_SURVEY_CAP = 500

async function mapRowsToListItems(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  rawRows: InstallationListRow[],
) {
  const surveyIdsForAssign = [...new Set(rawRows.map((r) => r.survey_id).filter(Boolean) as string[])]
  if (surveyIdsForAssign.length === 0) {
    return mapInstallationRowsToListItems(rawRows, [], [])
  }

  const { data: survRows, error: survErr } = await q(supabase)
    .from("surveys")
    .select("id, installer_id, activity, service_no, mobile, site_location")
    .in("id", surveyIdsForAssign)
  if (survErr) throw survErr

  const surveys = (survRows ?? []) as {
    id: string
    installer_id?: string | null
    activity: unknown
    service_no?: string | null
    mobile?: string | null
    site_location?: { circle?: string } | null
  }[]

  const profileIds = profileIdsForInstallationListSurveys(surveys)
  let profiles: { id: string; name: string }[] = []
  if (profileIds.length > 0) {
    const { data: profs, error: profErr } = await q(supabase)
      .from("profiles")
      .select("id, name")
      .in("id", profileIds)
    if (profErr) throw profErr
    profiles = (profs ?? []) as { id: string; name: string }[]
  }

  return mapInstallationRowsToListItems(rawRows, surveys, profiles)
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const limitRaw = Number(searchParams.get("limit") ?? 10)
    const offsetRaw = Number(searchParams.get("offset") ?? 0)
    const countMode = (searchParams.get("countMode") ?? "planned").trim().toLowerCase() === "exact" ? "exact" : "planned"
    const countOnly = searchParams.get("countOnly") === "1"
    const includeKpi = searchParams.get("includeKpi") === "1"
    const search = (searchParams.get("search") ?? "").trim()
    const status = (searchParams.get("status") ?? "").trim()

    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 10
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0

    const actor = await tryResolveAuthenticatedActor(req)
    const installerScopeProfileId = actor?.role === "installer" ? actor.userId : undefined
    const workflowMode = await getInstallationWorkflowMode()
    const installerSelfService =
      Boolean(installerScopeProfileId) && isSelfServiceInstallationMode(workflowMode)
    const installerListMode: InstallerListMode = installerSelfService
      ? "own_installations"
      : "assigned_surveys"

    const supabase = createSupabaseServerClient({ useServiceRole: true })

    // Pure V1 scoping for section supervisors & village supervisors via `surveys` JSON fields
    let scopedHierarchySurveyIds: string[] | null = null
    if (actor && (actor.role === "supervisor" || actor.role === "village_supervisor")) {
      const scope = await resolveActorScope(supabase, actor)
      if (scope.mode === "sections") {
        if (scope.sectionNames.length === 0) {
          return NextResponse.json(
            { items: [], total: 0, totalIsEstimate: false, kpi: EMPTY_INSTALLATIONS_KPI },
            { headers: PRIVATE_JSON_HEADERS },
          )
        }
        const { data: srvRows } = await q(supabase)
          .from("surveys")
          .select("id")
          .eq("project_id", ACTIVE_PROJECT_ID)
          .in("site_location->>section", scope.sectionNames)
        scopedHierarchySurveyIds = ((srvRows ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)
        if (scopedHierarchySurveyIds.length === 0) {
          return NextResponse.json(
            { items: [], total: 0, totalIsEstimate: false, kpi: EMPTY_INSTALLATIONS_KPI },
            { headers: PRIVATE_JSON_HEADERS },
          )
        }
      } else if (scope.mode === "village_supervisor") {
        const { data: srvRows } = await q(supabase)
          .from("surveys")
          .select("id")
          .eq("project_id", ACTIVE_PROJECT_ID)
          .eq("site_details->>villageSupervisorId", scope.userId)
        scopedHierarchySurveyIds = ((srvRows ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)
        if (scopedHierarchySurveyIds.length === 0) {
          return NextResponse.json(
            { items: [], total: 0, totalIsEstimate: false, kpi: EMPTY_INSTALLATIONS_KPI },
            { headers: PRIVATE_JSON_HEADERS },
          )
        }
      }
    }

    let installerAssignedLocations: string[] = []
    let installerAssignedSurveyIds: string[] = []
    if (installerScopeProfileId && !installerSelfService) {
      // Try to get the installer's assigned locations (column may not exist if migration not applied)
      try {
        const { data: profileData, error: profileErr } = await q(supabase)
          .from("profiles")
          .select("assigned_locations")
          .eq("id", installerScopeProfileId)
          .maybeSingle()
        // If column doesn't exist, error code is 42703 or message mentions "column"
        if (profileErr && !String(profileErr.message ?? "").toLowerCase().includes("column")) {
          throw profileErr
        }
        installerAssignedLocations = (profileData?.assigned_locations as string[]) ?? []
      } catch (e) {
        // If assigned_locations column doesn't exist, treat as no location restriction
        console.log("[installations/list] assigned_locations not available, skipping location filter")
        installerAssignedLocations = []
      }

      // Get surveys that are assigned to this installer
      const { data: assignedRows, error: assignedErr } = await q(supabase)
        .from("surveys")
        .select("id, site_location")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .eq("installer_id", installerScopeProfileId)
      if (assignedErr) throw assignedErr

      // Filter by assigned locations if any are set
      const filteredSurveys = ((assignedRows ?? []) as { id: string; site_location?: { district?: string } }[])
        .filter((r) => {
          if (installerAssignedLocations.length === 0) return true // No location restriction
          const district = r.site_location?.district
          return district && installerAssignedLocations.includes(district)
        })

      installerAssignedSurveyIds = filteredSurveys
        .map((r) => r.id)
        .filter(Boolean)
        .slice(0, INSTALLER_ASSIGNED_SURVEY_CAP)
    }

    let surveyIdsForContact: string[] = []
    if (search) {
      const term = escapeIlike(search)
      const pattern = `%${term}%`
      const { data: surveyRows, error: surveyErr } = await q(supabase)
        .from("surveys")
        .select("id")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .or(`mobile.ilike.${pattern},service_no.ilike.${pattern}`)
      if (surveyErr) throw surveyErr
      surveyIdsForContact = ((surveyRows ?? []) as { id: string }[])
        .map((r) => r.id)
        .filter(Boolean)
        .slice(0, MAX_SURVEY_IDS_FOR_IN)
    }

    const installerMergeParams = () => ({
      q,
      supabase,
      profileId: installerScopeProfileId!,
      listMode: installerListMode,
      assignedSurveyIds: installerAssignedSurveyIds,
      search,
      status,
      surveyIdsForContact,
      escapeIlike,
    })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyFilters = (query: any) => {
      let filtered = query.eq("project_id", ACTIVE_PROJECT_ID)
      if (scopedHierarchySurveyIds && scopedHierarchySurveyIds.length > 0) {
        filtered = filtered.in("survey_id", scopedHierarchySurveyIds)
      }
      if (installerScopeProfileId) {
        if (installerSelfService) {
          filtered = filtered.eq("engineer_id", installerScopeProfileId)
        } else if (installerAssignedSurveyIds.length > 0) {
          filtered = filtered.in("survey_id", installerAssignedSurveyIds)
        } else {
          filtered = filtered.eq("survey_id", "__none__")
        }
      }
      if (search) {
        const term = escapeIlike(search)
        const pattern = `%${term}%`
        const parts = [
          `customer_name.ilike.${pattern}`,
          `address.ilike.${pattern}`,
          `id.ilike.${pattern}`,
          `survey_id.ilike.${pattern}`,
        ]
        if (surveyIdsForContact.length > 0) {
          parts.push(`survey_id.in.(${surveyIdsForContact.join(",")})`)
        }
        filtered = filtered.or(parts.join(","))
      }
      if (status) {
        filtered = filtered.eq("status", status)
      }
      return filtered
    }

    if (countOnly) {
      if (installerScopeProfileId) {
        const ids = await installerInstallationIdsNewestFirst(installerMergeParams())
        return NextResponse.json({ total: ids.length, totalIsEstimate: false }, { headers: PRIVATE_JSON_HEADERS })
      }
      const countQuery = applyFilters(q(supabase).from("installations").select("id", { count: countMode, head: true }))
      const { error, count } = await countQuery
      if (error) throw error
      return NextResponse.json(
        { total: count ?? 0, totalIsEstimate: countMode !== "exact" },
        { headers: PRIVATE_JSON_HEADERS },
      )
    }

    const wantsKpiBundled = includeKpi && offset === 0 && !search && !status
    const kpiPromise = wantsKpiBundled
      ? getInstallationsKpiForProject(supabase, ACTIVE_PROJECT_ID, {
          engineerProfileId: installerScopeProfileId,
          installerAssignedSurveyIds,
          installerListMode,
        })
          .then((base) =>
            installerScopeProfileId
              ? base
              : enrichKpiWithSurveyCounts(supabase, ACTIVE_PROJECT_ID, base, actor),
          )
          .catch((err) => {
            console.error("[installations/list] bundled KPI failed:", err)
            return EMPTY_INSTALLATIONS_KPI
          })
      : Promise.resolve(null)

    const installerAssignmentKpiPromise =
      wantsKpiBundled && installerScopeProfileId && !installerSelfService
        ? getInstallerAssignmentKpi(supabase, ACTIVE_PROJECT_ID, installerScopeProfileId).catch((err) => {
            console.error("[installations/list] installer assignment KPI failed:", err)
            return null
          })
        : Promise.resolve(null)

    async function mergeInstallerKpi(
      kpiBundled: InstallationsKpiPayload | null,
      assignmentKpi: Awaited<ReturnType<typeof getInstallerAssignmentKpi>> | null,
    ): Promise<
      InstallationsKpiPayload & {
        surveyAssignment?: {
          assignedHouseholds: number
          householdsCompleted: number
          householdsInProgress: number
          householdsPendingWork: number
        }
      }
    > {
      const base = kpiBundled ?? EMPTY_INSTALLATIONS_KPI
      if (!installerScopeProfileId || installerSelfService) return base

      let sa = assignmentKpi
      if (!sa) {
        try {
          const assigned = await countInstallerAssignedSurveys(
            supabase,
            ACTIVE_PROJECT_ID,
            installerScopeProfileId,
          )
          sa = {
            assignedHouseholds: assigned,
            householdsCompleted: 0,
            householdsInProgress: 0,
            householdsPendingWork: assigned,
          }
        } catch (err) {
          console.error("[installations/list] installer assignment KPI fallback failed:", err)
        }
      }

      if (!sa) return base
      return {
        ...base,
        surveyAssignment: {
          assignedHouseholds: sa.assignedHouseholds,
          householdsCompleted: sa.householdsCompleted,
          householdsInProgress: sa.householdsInProgress,
          householdsPendingWork: sa.householdsPendingWork,
        },
      }
    }

    if (installerScopeProfileId) {
      const [merged, kpiBundled, assignmentKpi] = await Promise.all([
        listInstallerInstallationsMerged({ ...installerMergeParams(), limit, offset }),
        kpiPromise,
        installerAssignmentKpiPromise,
      ])
      const items = await mapRowsToListItems(supabase, merged.rows)
      const kpiPayload = wantsKpiBundled ? await mergeInstallerKpi(kpiBundled, assignmentKpi) : undefined
      return NextResponse.json(
        {
          items,
          total: merged.total,
          totalIsEstimate: false,
          ...(kpiPayload ? { kpi: kpiPayload } : {}),
        },
        { headers: PRIVATE_JSON_HEADERS },
      )
    }

    const listQuery = applyFilters(
      q(supabase)
        .from("installations")
        .select(
          "id,project_id,survey_id,customer_name,address,engineer_name,engineer_id,status,started_at,completed_at,created_at,quality_check",
          { count: countMode },
        )
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1),
    )

    const [listResult, kpiBundled] = await Promise.all([listQuery, kpiPromise])

    const { data, error, count } = listResult
    if (error) throw error

    const rawRows = (data ?? []) as InstallationListRow[]
    const items = await mapRowsToListItems(supabase, rawRows)

    return NextResponse.json(
      {
        items,
        total: count ?? 0,
        totalIsEstimate: countMode !== "exact",
        ...(wantsKpiBundled ? { kpi: kpiBundled ?? EMPTY_INSTALLATIONS_KPI } : {}),
      },
      { headers: PRIVATE_JSON_HEADERS },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load installations"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
