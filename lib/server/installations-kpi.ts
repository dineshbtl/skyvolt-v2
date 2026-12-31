import type { SupabaseClient } from "@supabase/supabase-js"
import type { AuthenticatedActor } from "@/lib/server/authz"
import { resolveActorScope } from "@/lib/server/location-scope"
import type { InstallerListMode } from "@/lib/server/installer-installations-merge"
import type { Database } from "@/lib/supabase/database.types"

export type InstallationsKpiPayload = {
  total: number
  pending: number
  inProgress: number
  completed: number
  inspectionPending: number
  /** Survey-level counts for non-installer Installations dashboard KPIs */
  totalSurveys?: number
  notRaised?: number
  raisedNotCompleted?: number
  completedSurveys?: number
}

/** Safe fallback when KPI aggregation fails (keeps client list + KPI in sync for installers). */
export const EMPTY_INSTALLATIONS_KPI: InstallationsKpiPayload = {
  total: 0,
  pending: 0,
  inProgress: 0,
  completed: 0,
  inspectionPending: 0,
  totalSurveys: 0,
  notRaised: 0,
  raisedNotCompleted: 0,
  completedSurveys: 0,
}

/** Prefer single-query RPC; fall back to four head counts if RPC is unavailable (older DB). */
export async function getInstallationsKpiForProject(
  supabase: SupabaseClient<Database>,
  projectId: string,
  options?: {
    engineerProfileId?: string
    installerAssignedSurveyIds?: string[]
    installerListMode?: InstallerListMode
  },
): Promise<InstallationsKpiPayload> {
  const engineerProfileId = options?.engineerProfileId?.trim()
  const installerAssignedSurveyIds = options?.installerAssignedSurveyIds ?? []
  const installerListMode = options?.installerListMode ?? "assigned_surveys"

  // Supabase generated types can lag behind migrations; use a narrow runtime-safe cast for RPC/query builders.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any

  // For non-installer users, use the RPC for efficient counting
  if (!engineerProfileId) {
    const rpcTry = await sb.rpc("installation_kpi_counts", { p_project_id: projectId })
    if (!rpcTry.error && rpcTry.data != null && typeof rpcTry.data === "object") {
      const o = rpcTry.data as Record<string, unknown>
      const pending = Number(o.pending ?? 0)
      const inProgress = Number(o.in_progress ?? 0)
      const completed = Number(o.completed ?? 0)
      const inspectionPending = Number(o.inspection_pending ?? 0)
      return {
        total: pending + inProgress + completed + inspectionPending,
        pending,
        inProgress,
        completed,
        inspectionPending,
      }
    }
  }

  // Installer scope (matches installer-installations-merge)
  if (engineerProfileId) {
    if (installerListMode === "assigned_surveys" && installerAssignedSurveyIds.length === 0) {
      return { ...EMPTY_INSTALLATIONS_KPI }
    }

    let installerQuery = sb
      .from("installations")
      .select("id, status")
      .eq("project_id", projectId)

    if (installerListMode === "own_installations") {
      installerQuery = installerQuery.eq("engineer_id", engineerProfileId)
    } else {
      installerQuery = installerQuery.in("survey_id", installerAssignedSurveyIds)
    }

    const { data, error } = await installerQuery
    if (error) throw error

    let pending = 0
    let inProgress = 0
    let completed = 0
    let inspectionPending = 0

    for (const row of (data ?? []) as { id: string; status: string }[]) {
      if (!row?.id) continue
      switch (row.status) {
        case "pending":
          pending++
          break
        case "in_progress":
          inProgress++
          break
        case "completed":
          completed++
          break
        case "inspection_pending":
          inspectionPending++
          break
      }
    }

    return {
      total: pending + inProgress + completed + inspectionPending,
      pending,
      inProgress,
      completed,
      inspectionPending,
    }
  }

  // Fallback: use head counts without installer scoping
  const [pendingRes, inProgressRes, completedRes, inspectionPendingRes] = await Promise.all([
    supabase.from("installations").select("id", { count: "exact", head: false }).eq("project_id", projectId).eq("status", "pending"),
    supabase.from("installations").select("id", { count: "exact", head: false }).eq("project_id", projectId).eq("status", "in_progress"),
    supabase.from("installations").select("id", { count: "exact", head: false }).eq("project_id", projectId).eq("status", "completed"),
    supabase.from("installations").select("id", { count: "exact", head: false }).eq("project_id", projectId).eq("status", "inspection_pending"),
  ])

  if (pendingRes.error) throw pendingRes.error
  if (inProgressRes.error) throw inProgressRes.error
  if (completedRes.error) throw completedRes.error
  if (inspectionPendingRes.error) throw inspectionPendingRes.error

  const pending = pendingRes.count ?? 0
  const inProgress = inProgressRes.count ?? 0
  const completed = completedRes.count ?? 0
  const inspectionPending = inspectionPendingRes.count ?? 0
  return {
    total: pending + inProgress + completed + inspectionPending,
    pending,
    inProgress,
    completed,
    inspectionPending,
  }
}

/** Enrich non-installer KPI payload with scoped survey-level counts (Total surveys / Not raised / Raised not completed / Completed). */
export async function enrichKpiWithSurveyCounts(
  supabase: SupabaseClient<Database>,
  projectId: string,
  base: InstallationsKpiPayload,
  actor: AuthenticatedActor | null,
): Promise<InstallationsKpiPayload> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any
  const scope = actor ? await resolveActorScope(supabase, actor) : { mode: "all" as const }
  let scopedQuery = sb
    .from("surveys")
    .select("id")
    .eq("project_id", projectId)
    .limit(10000)

  if (scope.mode === "sections") {
    if (scope.sectionNames.length === 0) {
      return {
        ...base,
        total: 0,
        pending: 0,
        inProgress: 0,
        completed: 0,
        inspectionPending: 0,
        totalSurveys: 0,
        notRaised: 0,
        raisedNotCompleted: 0,
        completedSurveys: 0,
      }
    }
    scopedQuery = scopedQuery.in("site_location->>section", scope.sectionNames)
  } else if (scope.mode === "village_supervisor") {
    scopedQuery = scopedQuery.eq("site_details->>villageSupervisorId", scope.userId)
  }

  const [srvRes, instRes] = await Promise.all([
    scopedQuery,
    sb
      .from("installations")
      .select("id, survey_id, status")
      .eq("project_id", projectId)
      .limit(10000),
  ])
  if (srvRes.error) throw srvRes.error
  if (instRes.error) throw instRes.error

  const surveyIds = ((srvRes.data ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)
  const surveyIdSet = new Set(surveyIds)
  const instRows = (instRes.data ?? []) as Array<{
    id: string
    survey_id?: string | null
    status?: string | null
  }>

  const statusBySurvey = new Map<string, "completed" | "raised">()
  let scopedPending = 0
  let scopedInProgress = 0
  let scopedCompleted = 0
  let scopedInspectionPending = 0

  for (const inst of instRows) {
    const sid = inst.survey_id ? String(inst.survey_id) : ""
    const inScope = scope.mode === "all" ? true : Boolean(sid && surveyIdSet.has(sid))
    if (!inScope) continue
    if (inst.status === "pending") scopedPending += 1
    else if (inst.status === "in_progress") scopedInProgress += 1
    else if (inst.status === "completed") scopedCompleted += 1
    else if (inst.status === "inspection_pending") scopedInspectionPending += 1

    if (sid && surveyIdSet.has(sid)) {
      if (inst.status === "completed") statusBySurvey.set(sid, "completed")
      else if (!statusBySurvey.has(sid)) statusBySurvey.set(sid, "raised")
    }
  }

  let completedSurveys = 0
  let raisedNotCompleted = 0
  for (const st of statusBySurvey.values()) {
    if (st === "completed") completedSurveys += 1
    else raisedNotCompleted += 1
  }
  const totalSurveys = surveyIds.length
  const notRaised = Math.max(0, totalSurveys - completedSurveys - raisedNotCompleted)

  return {
    ...base,
    total: scopedPending + scopedInProgress + scopedCompleted + scopedInspectionPending,
    pending: scopedPending,
    inProgress: scopedInProgress,
    completed: scopedCompleted,
    inspectionPending: scopedInspectionPending,
    totalSurveys,
    notRaised,
    raisedNotCompleted,
    completedSurveys,
  }
}

/** Distinct surveys (among assignedSurveyIds) that already have ≥1 installation row in the project. */
export async function countDistinctAssignedSurveysHavingInstallation(
  supabase: SupabaseClient<Database>,
  projectId: string,
  assignedSurveyIds: string[],
): Promise<number> {
  if (assignedSurveyIds.length === 0) return 0
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any
  const { data, error } = await sb
    .from("installations")
    .select("survey_id")
    .eq("project_id", projectId)
    .in("survey_id", assignedSurveyIds)
  if (error) throw error
  const ids = ((data ?? []) as { survey_id: string | null }[])
    .map((r) => r.survey_id)
    .filter((sid): sid is string => Boolean(sid))
  return new Set(ids).size
}
