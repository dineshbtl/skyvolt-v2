import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import {
  DEFAULT_COORDINATOR_ASSIGNMENT_MODE,
  DEFAULT_INSTALLATION_WORKFLOW_MODE,
  parseCoordinatorAssignmentMode,
  parseInstallationWorkflowMode,
  type CoordinatorAssignmentMode,
  type InstallationWorkflowMode,
} from "@/lib/installation-workflow"
import { createSupabaseServerClient } from "@/lib/supabase/server"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

export type ProjectSettings = {
  installationWorkflowMode?: InstallationWorkflowMode
  coordinatorAssignmentMode?: CoordinatorAssignmentMode
}

type ProjectRow = {
  settings?: unknown
  assignments?: unknown
}

type SettingsCache = {
  settings: ProjectSettings
  installationWorkflowMode: InstallationWorkflowMode
  coordinatorAssignmentMode: CoordinatorAssignmentMode
  expiresAt: number
}

let cache: SettingsCache | null = null
const TTL_MS = 60_000

function settingsColumnMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const msg = String((error as { message?: string }).message ?? "").toLowerCase()
  const code = String((error as { code?: string }).code ?? "")
  return code === "42703" || (msg.includes("column") && msg.includes("settings"))
}

function parseSettingsRow(raw: unknown): ProjectSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  return raw as ProjectSettings
}

function parseAssignmentsRow(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  return raw as Record<string, unknown>
}

function workflowModeFromRow(row: ProjectRow | null): InstallationWorkflowMode {
  if (!row) return DEFAULT_INSTALLATION_WORKFLOW_MODE
  const fromSettings = parseSettingsRow(row.settings).installationWorkflowMode
  if (fromSettings) return parseInstallationWorkflowMode(fromSettings)
  const fromAssignments = parseAssignmentsRow(row.assignments).installationWorkflowMode
  return parseInstallationWorkflowMode(fromAssignments)
}

function coordinatorModeFromRow(row: ProjectRow | null): CoordinatorAssignmentMode {
  if (!row) return DEFAULT_COORDINATOR_ASSIGNMENT_MODE
  const fromSettings = parseSettingsRow(row.settings).coordinatorAssignmentMode
  if (fromSettings === "single" || fromSettings === "multiple") return fromSettings
  const fromAssignments = parseAssignmentsRow(row.assignments).coordinatorAssignmentMode
  return parseCoordinatorAssignmentMode(fromAssignments)
}

async function loadProjectRow(): Promise<ProjectRow | null> {
  const supabase = createSupabaseServerClient({ useServiceRole: true })

  const withSettings = await q(supabase)
    .from("projects")
    .select("settings, assignments")
    .eq("id", ACTIVE_PROJECT_ID)
    .maybeSingle()

  if (!withSettings.error) {
    return (withSettings.data as ProjectRow | null) ?? null
  }

  if (!settingsColumnMissing(withSettings.error)) {
    throw withSettings.error
  }

  const assignmentsOnly = await q(supabase)
    .from("projects")
    .select("assignments")
    .eq("id", ACTIVE_PROJECT_ID)
    .maybeSingle()

  if (assignmentsOnly.error) throw assignmentsOnly.error
  return (assignmentsOnly.data as ProjectRow | null) ?? null
}

async function loadProjectSettings(): Promise<ProjectSettings> {
  const row = await loadProjectRow()
  return {
    installationWorkflowMode: workflowModeFromRow(row),
    coordinatorAssignmentMode: coordinatorModeFromRow(row),
  }
}

async function ensureCache(): Promise<SettingsCache> {
  const now = Date.now()
  if (cache && cache.expiresAt > now) {
    return cache
  }
  const settings = await loadProjectSettings()
  const installationWorkflowMode = parseInstallationWorkflowMode(settings.installationWorkflowMode)
  const coordinatorAssignmentMode = parseCoordinatorAssignmentMode(settings.coordinatorAssignmentMode)
  cache = { settings, installationWorkflowMode, coordinatorAssignmentMode, expiresAt: now + TTL_MS }
  return cache
}

export async function getProjectSettings(): Promise<ProjectSettings> {
  return (await ensureCache()).settings
}

export async function getInstallationWorkflowMode(): Promise<InstallationWorkflowMode> {
  return (await ensureCache()).installationWorkflowMode
}

export async function getCoordinatorAssignmentMode(): Promise<CoordinatorAssignmentMode> {
  return (await ensureCache()).coordinatorAssignmentMode
}

export function invalidateProjectSettingsCache(): void {
  cache = null
}

export async function updateProjectSettings(patch: ProjectSettings): Promise<ProjectSettings> {
  const supabase = createSupabaseServerClient({ useServiceRole: true })
  const row = await loadProjectRow()
  const existingSettings = parseSettingsRow(row?.settings)
  const assignments = parseAssignmentsRow(row?.assignments)

  const nextSettings: ProjectSettings = {
    ...existingSettings,
    installationWorkflowMode:
      patch.installationWorkflowMode ?? workflowModeFromRow(row),
    coordinatorAssignmentMode:
      patch.coordinatorAssignmentMode ?? coordinatorModeFromRow(row),
  }
  const nextAssignments = {
    ...assignments,
    installationWorkflowMode: nextSettings.installationWorkflowMode,
    coordinatorAssignmentMode: nextSettings.coordinatorAssignmentMode,
  }

  const withSettingsUpdate = await q(supabase)
    .from("projects")
    .update({ settings: nextSettings, assignments: nextAssignments })
    .eq("id", ACTIVE_PROJECT_ID)

  if (!withSettingsUpdate.error) {
    invalidateProjectSettingsCache()
    return nextSettings
  }

  if (!settingsColumnMissing(withSettingsUpdate.error)) {
    throw withSettingsUpdate.error
  }

  const assignmentsUpdate = await q(supabase)
    .from("projects")
    .update({ assignments: nextAssignments })
    .eq("id", ACTIVE_PROJECT_ID)

  if (assignmentsUpdate.error) throw assignmentsUpdate.error

  invalidateProjectSettingsCache()
  return nextSettings
}

export async function updateInstallationWorkflowMode(
  mode: InstallationWorkflowMode,
): Promise<ProjectSettings> {
  return updateProjectSettings({ installationWorkflowMode: mode })
}
