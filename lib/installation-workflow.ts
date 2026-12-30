/** Shared installation workflow mode (client + server). */

export type InstallationWorkflowMode = "pre_assigned" | "self_service"

export const DEFAULT_INSTALLATION_WORKFLOW_MODE: InstallationWorkflowMode = "self_service"

export const INSTALLATION_WORKFLOW_MODE_LABELS: Record<InstallationWorkflowMode, string> = {
  pre_assigned: "Pre-assigned",
  self_service: "Self-service",
}

export function parseInstallationWorkflowMode(value: unknown): InstallationWorkflowMode {
  if (value === "self_service") return "self_service"
  return "pre_assigned"
}

export function isSelfServiceInstallationMode(mode: InstallationWorkflowMode): boolean {
  return mode === "self_service"
}

export function supervisorWorkflowCompleted(siteDetails: unknown): boolean {
  if (!siteDetails || typeof siteDetails !== "object") return false
  const obj = siteDetails as Record<string, unknown>
  const civil = String(obj.supervisorCivilWorkStatus ?? "").toLowerCase()
  const site = String(obj.supervisorSiteConditionStatus ?? "").toLowerCase()
  const readyFlag = obj.supervisorReadyForEngineer === true
  return (civil === "completed" && site === "completed") || readyFlag
}

/** Installers cannot edit installations in these statuses (self-service mode). */
export const INSTALLER_LOCKED_INSTALLATION_STATUSES = new Set([
  "completed",
  "inspection_pending",
])

export function isInstallerInstallationEditLocked(status: string | null | undefined): boolean {
  if (!status) return false
  return INSTALLER_LOCKED_INSTALLATION_STATUSES.has(status)
}
