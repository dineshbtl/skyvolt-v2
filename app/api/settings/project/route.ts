import { NextResponse } from "next/server"
import {
  parseCoordinatorAssignmentMode,
  parseInstallationWorkflowMode,
  type CoordinatorAssignmentMode,
  type InstallationWorkflowMode,
} from "@/lib/installation-workflow"
import { assertAnyPermission } from "@/lib/server/authz"
import {
  getCoordinatorAssignmentMode,
  getInstallationWorkflowMode,
  getProjectSettings,
  updateProjectSettings,
} from "@/lib/server/project-settings"

function getErrorStatus(message: string): number {
  const lower = message.toLowerCase()
  if (lower.includes("unauthorized")) return 401
  if (lower.includes("forbidden")) return 403
  return 500
}

export async function GET(request: Request) {
  try {
    await assertAnyPermission(request, ["settings.view", "manage_projects"])
    const [settings, installationWorkflowMode, coordinatorAssignmentMode] = await Promise.all([
      getProjectSettings(),
      getInstallationWorkflowMode(),
      getCoordinatorAssignmentMode(),
    ])
    return NextResponse.json({
      settings,
      installationWorkflowMode,
      coordinatorAssignmentMode,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load project settings"
    return NextResponse.json({ error: message }, { status: getErrorStatus(message) })
  }
}

type PatchBody = {
  installationWorkflowMode?: InstallationWorkflowMode
  coordinatorAssignmentMode?: CoordinatorAssignmentMode
}

export async function PATCH(request: Request) {
  try {
    await assertAnyPermission(request, ["settings.edit", "manage_projects"])
    const body = (await request.json()) as PatchBody
    const patch: PatchBody = {}
    if (body.installationWorkflowMode !== undefined) {
      patch.installationWorkflowMode = parseInstallationWorkflowMode(body.installationWorkflowMode)
    }
    if (body.coordinatorAssignmentMode !== undefined) {
      patch.coordinatorAssignmentMode = parseCoordinatorAssignmentMode(body.coordinatorAssignmentMode)
    }
    if (Object.keys(patch).length > 0) {
      const settings = await updateProjectSettings(patch)
      return NextResponse.json({
        settings,
        installationWorkflowMode: parseInstallationWorkflowMode(settings.installationWorkflowMode),
        coordinatorAssignmentMode: parseCoordinatorAssignmentMode(settings.coordinatorAssignmentMode),
      })
    }
    return NextResponse.json({ error: "No supported settings fields provided" }, { status: 400 })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update project settings"
    return NextResponse.json({ error: message }, { status: getErrorStatus(message) })
  }
}
