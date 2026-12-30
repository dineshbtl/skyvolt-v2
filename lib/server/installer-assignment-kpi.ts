import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/supabase/database.types"

export type InstallerAssignmentKpi = {
  assignedHouseholds: number
  householdsCompleted: number
  householdsInProgress: number
  /** Households where no installation has been raised yet. */
  householdsPendingWork: number
}

const VIEW = "surveys_with_latest_installation"
const SURVEY_ID_BATCH = 300

/** PostgREST / Postgres: assignment list view not migrated yet. */
export function isAssignmentViewError(error: unknown): boolean {
  const e = error as { message?: string; code?: string; details?: string; hint?: string }
  const msg = `${e.message ?? ""} ${e.details ?? ""} ${e.hint ?? ""}`.toLowerCase()
  const code = e.code ?? ""
  if (code === "PGRST205" || code === "42P01") return true
  if (msg.includes("surveys_with_latest_installation")) return true
  if (msg.includes("could not find") && (msg.includes("schema cache") || msg.includes("relation"))) return true
  return false
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Head count on surveys — matches portfolio list (installer_id only). */
export async function countInstallerAssignedSurveys(
  supabase: SupabaseClient<Database>,
  projectId: string,
  installerProfileId: string,
): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any
  const { count, error } = await sb
    .from("surveys")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .eq("installer_id", installerProfileId)
  if (error) throw error
  return count ?? 0
}

async function countCompletedViaView(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  projectId: string,
  installerProfileId: string,
): Promise<number> {
  const { count, error } = await sb
    .from(VIEW)
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .eq("installer_id", installerProfileId)
    .eq("installation_status", "completed")
  if (error) throw error
  return count ?? 0
}

async function countInProgressViaView(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  projectId: string,
  installerProfileId: string,
): Promise<number> {
  const { count, error } = await sb
    .from(VIEW)
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .eq("installer_id", installerProfileId)
    .not("installation_id", "is", null)
    .neq("installation_status", "completed")
  if (error) throw error
  return count ?? 0
}

/** Fallback when view head count fails: surveys assigned to installer with ≥1 installation row not yet completed. */
async function countStatusSetsViaInstallations(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  projectId: string,
  installerProfileId: string,
): Promise<{ completed: number; inProgress: number }> {
  const { data: assignedRows, error: assignedErr } = await sb
    .from("surveys")
    .select("id")
    .eq("project_id", projectId)
    .eq("installer_id", installerProfileId)
  if (assignedErr) throw assignedErr

  const surveyIds = ((assignedRows ?? []) as { id: string }[]).map((r) => r.id).filter(Boolean)
  if (surveyIds.length === 0) return { completed: 0, inProgress: 0 }

  const completedSurveyIds = new Set<string>()
  const activeSurveyIds = new Set<string>()
  for (const batch of chunk(surveyIds, SURVEY_ID_BATCH)) {
    const { data, error } = await sb
      .from("installations")
      .select("survey_id, status")
      .eq("project_id", projectId)
      .in("survey_id", batch)
    if (error) throw error
    for (const row of (data ?? []) as { survey_id: string | null; status: string | null }[]) {
      if (!row.survey_id) continue
      if (row.status === "completed") completedSurveyIds.add(row.survey_id)
      else activeSurveyIds.add(row.survey_id)
    }
  }
  for (const sid of completedSurveyIds) activeSurveyIds.delete(sid)
  return { completed: completedSurveyIds.size, inProgress: activeSurveyIds.size }
}

/** Count assigned surveys for an installer: Pending = no installation raised yet, In progress = raised but not completed. */
export async function getInstallerAssignmentKpi(
  supabase: SupabaseClient<Database>,
  projectId: string,
  installerProfileId: string,
): Promise<InstallerAssignmentKpi> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any

  const assignedHouseholds = await countInstallerAssignedSurveys(supabase, projectId, installerProfileId)

  let householdsCompleted = 0
  let householdsInProgress = 0
  try {
    const [completed, inProgress] = await Promise.all([
      countCompletedViaView(sb, projectId, installerProfileId),
      countInProgressViaView(sb, projectId, installerProfileId),
    ])
    householdsCompleted = completed
    householdsInProgress = inProgress
  } catch {
    try {
      const counts = await countStatusSetsViaInstallations(sb, projectId, installerProfileId)
      householdsCompleted = counts.completed
      householdsInProgress = counts.inProgress
    } catch {
      householdsCompleted = 0
      householdsInProgress = 0
    }
  }

  const householdsPendingWork = Math.max(0, assignedHouseholds - householdsCompleted - householdsInProgress)
  return { assignedHouseholds, householdsCompleted, householdsInProgress, householdsPendingWork }
}
