import { NextResponse } from "next/server"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { isSelfServiceInstallationMode } from "@/lib/installation-workflow"
import { tryResolveAuthenticatedActor } from "@/lib/server/authz"
import {
  enrichKpiWithSurveyCounts,
  getInstallationsKpiForProject,
} from "@/lib/server/installations-kpi"
import { getInstallationWorkflowMode } from "@/lib/server/project-settings"
import { createSupabaseServerClient } from "@/lib/supabase/server"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const INSTALLER_ASSIGNED_SURVEY_CAP = 500

export async function GET(req: Request) {
  try {
    const actor = await tryResolveAuthenticatedActor(req)
    const installerScopeProfileId = actor?.role === "installer" ? actor.userId : undefined
    const workflowMode = await getInstallationWorkflowMode()
    const installerSelfService =
      Boolean(installerScopeProfileId) && isSelfServiceInstallationMode(workflowMode)

    const supabase = createSupabaseServerClient({ useServiceRole: true })

    let installerAssignedSurveyIds: string[] = []
    if (installerScopeProfileId && !installerSelfService) {
      const { data: assignedRows, error: assignedErr } = await q(supabase)
        .from("surveys")
        .select("id")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .eq("installer_id", installerScopeProfileId)
      if (assignedErr) throw assignedErr
      installerAssignedSurveyIds = ((assignedRows ?? []) as { id: string }[])
        .map((r) => r.id)
        .filter(Boolean)
        .slice(0, INSTALLER_ASSIGNED_SURVEY_CAP)
    }

    const baseKpi = await getInstallationsKpiForProject(supabase, ACTIVE_PROJECT_ID, {
      engineerProfileId: installerScopeProfileId,
      installerAssignedSurveyIds,
      installerListMode: installerSelfService ? "own_installations" : "assigned_surveys",
    })

    const kpi = installerScopeProfileId
      ? baseKpi
      : await enrichKpiWithSurveyCounts(supabase, ACTIVE_PROJECT_ID, baseKpi, actor)

    return NextResponse.json(kpi, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load installation KPI"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
