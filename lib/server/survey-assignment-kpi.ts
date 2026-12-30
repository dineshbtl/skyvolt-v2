import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/supabase/database.types"

export type SurveyAssignmentKpi = {
  totalHouseholds: number
  unassigned: number
  assigned: number
  installationStarted: number
  installationCompleted: number
  pendingWork: number
}

const VIEW = "surveys_with_latest_installation"

function isAssignmentViewError(error: unknown): boolean {
  const e = error as { message?: string; code?: string; details?: string; hint?: string }
  const msg = `${e.message ?? ""} ${e.details ?? ""} ${e.hint ?? ""}`.toLowerCase()
  const code = e.code ?? ""
  if (code === "PGRST205" || code === "42P01") return true
  if (msg.includes("surveys_with_latest_installation")) return true
  if (msg.includes("could not find") && (msg.includes("schema cache") || msg.includes("relation"))) return true
  return false
}

export async function getSurveyAssignmentKpi(
  supabase: SupabaseClient<Database>,
  projectId: string,
): Promise<SurveyAssignmentKpi> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any

  const [totalRes, unassignedRes, assignedRes] = await Promise.all([
    sb.from("surveys").select("id", { count: "exact", head: true }).eq("project_id", projectId),
    sb
      .from("surveys")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .is("installer_id", null),
    sb
      .from("surveys")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .not("installer_id", "is", null),
  ])

  if (totalRes.error) throw totalRes.error
  if (unassignedRes.error) throw unassignedRes.error
  if (assignedRes.error) throw assignedRes.error

  const totalHouseholds = totalRes.count ?? 0
  const unassigned = unassignedRes.count ?? 0
  const assigned = assignedRes.count ?? 0

  let installationStarted = 0
  let installationCompleted = 0

  const startedQuery = sb
    .from(VIEW)
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .not("installation_id", "is", null)

  const completedQuery = sb
    .from(VIEW)
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .eq("installation_status", "completed")

  const [startedRes, completedRes] = await Promise.all([startedQuery, completedQuery])

  if (!startedRes.error && !completedRes.error) {
    installationStarted = startedRes.count ?? 0
    installationCompleted = completedRes.count ?? 0
  } else if (isAssignmentViewError(startedRes.error) || isAssignmentViewError(completedRes.error)) {
    const { data: instRows, error: instErr } = await sb
      .from("installations")
      .select("survey_id, status")
      .eq("project_id", projectId)
    if (instErr) throw instErr
    const bySurvey = new Map<string, string>()
    for (const row of (instRows ?? []) as { survey_id: string | null; status: string }[]) {
      if (!row.survey_id) continue
      bySurvey.set(row.survey_id, row.status)
    }
    installationStarted = bySurvey.size
    installationCompleted = [...bySurvey.values()].filter((s) => s === "completed").length
  } else {
    if (startedRes.error) throw startedRes.error
    if (completedRes.error) throw completedRes.error
  }

  const pendingWork = Math.max(0, assigned - installationCompleted)

  return {
    totalHouseholds,
    unassigned,
    assigned,
    installationStarted,
    installationCompleted,
    pendingWork,
  }
}
