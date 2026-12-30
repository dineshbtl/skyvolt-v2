import { NextResponse } from "next/server"

import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import { isActivityLogAdminRole } from "@/lib/server/activity-log-list"
import { getSurveyAssignmentKpi } from "@/lib/server/survey-assignment-kpi"
import { createSupabaseServerClient } from "@/lib/supabase/server"

const PRIVATE_JSON_HEADERS = { "Cache-Control": "private, no-store" }

export async function GET(req: Request) {
  try {
    const actor = await resolveAuthenticatedActor(req)
    if (!isActivityLogAdminRole(actor.role)) {
      return NextResponse.json({ error: "Forbidden: admin or manager only" }, { status: 403 })
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const kpi = await getSurveyAssignmentKpi(supabase, ACTIVE_PROJECT_ID)

    return NextResponse.json(kpi, { headers: PRIVATE_JSON_HEADERS })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load assignment KPI"
    const status = message.toLowerCase().includes("unauthorized") ? 401 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
