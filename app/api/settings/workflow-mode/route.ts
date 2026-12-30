import { NextResponse } from "next/server"
import { tryResolveAuthenticatedActor } from "@/lib/server/authz"
import { getInstallationWorkflowMode } from "@/lib/server/project-settings"

/** Authenticated read of installer workflow mode (all roles). */
export async function GET(request: Request) {
  try {
    const actor = await tryResolveAuthenticatedActor(request)
    if (!actor) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    const installationWorkflowMode = await getInstallationWorkflowMode()
    return NextResponse.json(
      { installationWorkflowMode },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load workflow mode"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
