import { NextResponse } from "next/server"
import { parseInstallationWorkflowMode, type InstallationWorkflowMode } from "@/lib/installation-workflow"
import { assertRoleAllowed } from "@/lib/server/authz"
import {
  getInstallationWorkflowMode,
  getProjectSettings,
  updateInstallationWorkflowMode,
} from "@/lib/server/project-settings"

const ADMIN_ROLES = ["admin", "manager"] as const

function getErrorStatus(message: string): number {
  const lower = message.toLowerCase()
  if (lower.includes("unauthorized")) return 401
  if (lower.includes("forbidden")) return 403
  return 500
}

export async function GET(request: Request) {
  try {
    await assertRoleAllowed(request, [...ADMIN_ROLES])
    const [settings, installationWorkflowMode] = await Promise.all([
      getProjectSettings(),
      getInstallationWorkflowMode(),
    ])
    return NextResponse.json({
      settings,
      installationWorkflowMode,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load project settings"
    return NextResponse.json({ error: message }, { status: getErrorStatus(message) })
  }
}

type PatchBody = {
  installationWorkflowMode?: InstallationWorkflowMode
}

export async function PATCH(request: Request) {
  try {
    await assertRoleAllowed(request, [...ADMIN_ROLES])
    const body = (await request.json()) as PatchBody
    if (body.installationWorkflowMode !== undefined) {
      const mode = parseInstallationWorkflowMode(body.installationWorkflowMode)
      const settings = await updateInstallationWorkflowMode(mode)
      return NextResponse.json({
        settings,
        installationWorkflowMode: mode,
      })
    }
    return NextResponse.json({ error: "No supported settings fields provided" }, { status: 400 })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update project settings"
    return NextResponse.json({ error: message }, { status: getErrorStatus(message) })
  }
}
