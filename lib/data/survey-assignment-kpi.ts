import { formatAdminApiError } from "@/lib/data/admin-api-errors"
import { buildAuthHeaders, refreshSupabaseSession } from "@/lib/data/auth-headers"
import { waitForSessionReady } from "@/lib/supabase/auth"
import type { SurveyAssignmentKpi } from "@/lib/server/survey-assignment-kpi"

export type { SurveyAssignmentKpi }

const EMPTY_KPI: SurveyAssignmentKpi = {
  totalHouseholds: 0,
  unassigned: 0,
  assigned: 0,
  installationStarted: 0,
  installationCompleted: 0,
  pendingWork: 0,
}

export async function fetchSurveyAssignmentKpi(): Promise<SurveyAssignmentKpi> {
  await waitForSessionReady()
  await refreshSupabaseSession()

  let headers = await buildAuthHeaders(true)
  let res = await fetch("/api/surveys/assignment-kpi", {
    method: "GET",
    headers,
    cache: "no-store",
  })
  if (res.status === 401) {
    const refreshed = await refreshSupabaseSession()
    if (refreshed) {
      headers = await buildAuthHeaders(true)
      res = await fetch("/api/surveys/assignment-kpi", {
        method: "GET",
        headers,
        cache: "no-store",
      })
    }
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const serverMsg = typeof json?.error === "string" ? json.error : undefined
    throw new Error(formatAdminApiError(res.status, serverMsg))
  }
  return {
    totalHouseholds: typeof json.totalHouseholds === "number" ? json.totalHouseholds : 0,
    unassigned: typeof json.unassigned === "number" ? json.unassigned : 0,
    assigned: typeof json.assigned === "number" ? json.assigned : 0,
    installationStarted: typeof json.installationStarted === "number" ? json.installationStarted : 0,
    installationCompleted:
      typeof json.installationCompleted === "number" ? json.installationCompleted : 0,
    pendingWork: typeof json.pendingWork === "number" ? json.pendingWork : 0,
  }
}

export { EMPTY_KPI as emptySurveyAssignmentKpi }
