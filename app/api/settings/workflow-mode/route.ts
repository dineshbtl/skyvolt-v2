import { NextResponse } from "next/server"
import { tryResolveAuthenticatedActor } from "@/lib/server/authz"
import {
  getCoordinatorAssignmentMode,
  getInstallationWorkflowMode,
} from "@/lib/server/project-settings"

/** Authenticated read of workflow settings (all roles). */
export async function GET(request: Request) {
  try {
    const actor = await tryResolveAuthenticatedActor(request)
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const [installationWorkflowMode, coordinatorAssignmentMode] = await Promise.all([
      getInstallationWorkflowMode(),
      getCoordinatorAssignmentMode(),
    ])
    return NextResponse.json(
      { installationWorkflowMode, coordinatorAssignmentMode },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load workflow mode"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
