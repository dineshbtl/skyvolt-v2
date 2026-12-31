import {
  DEFAULT_COORDINATOR_ASSIGNMENT_MODE,
  DEFAULT_INSTALLATION_WORKFLOW_MODE,
  isSelfServiceInstallationMode,
  parseCoordinatorAssignmentMode,
  parseInstallationWorkflowMode,
  type CoordinatorAssignmentMode,
  type InstallationWorkflowMode,
} from "@/lib/installation-workflow"

export const INSTALLATION_WORKFLOW_MODE_STORAGE_KEY = "solarepc.installationWorkflowMode"
export const COORDINATOR_ASSIGNMENT_MODE_STORAGE_KEY = "solarepc.coordinatorAssignmentMode"
const CURRENT_USER_STORAGE_KEY = "solarepc.currentUser"
const CURRENT_ROLE_STORAGE_KEY = "solarepc.currentRole"

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readCachedInstallationWorkflowMode(): InstallationWorkflowMode | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(INSTALLATION_WORKFLOW_MODE_STORAGE_KEY)
    if (!raw) return null
    return parseInstallationWorkflowMode(raw)
  } catch {
    return null
  }
}

export function writeCachedInstallationWorkflowMode(mode: InstallationWorkflowMode): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(INSTALLATION_WORKFLOW_MODE_STORAGE_KEY, mode)
  } catch {
    // ignore quota
  }
}

export function resolveInstallationWorkflowMode(
  fetched: InstallationWorkflowMode | null | undefined,
): InstallationWorkflowMode {
  if (fetched) {
    writeCachedInstallationWorkflowMode(fetched)
    return fetched
  }
  return readCachedInstallationWorkflowMode() ?? DEFAULT_INSTALLATION_WORKFLOW_MODE
}

export function readCachedCoordinatorAssignmentMode(): CoordinatorAssignmentMode | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(COORDINATOR_ASSIGNMENT_MODE_STORAGE_KEY)
    if (!raw) return null
    return parseCoordinatorAssignmentMode(raw)
  } catch {
    return null
  }
}

export function writeCachedCoordinatorAssignmentMode(mode: CoordinatorAssignmentMode): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(COORDINATOR_ASSIGNMENT_MODE_STORAGE_KEY, mode)
  } catch {
    // ignore quota
  }
}

export function resolveCoordinatorAssignmentMode(
  fetched: CoordinatorAssignmentMode | null | undefined,
): CoordinatorAssignmentMode {
  if (fetched) {
    writeCachedCoordinatorAssignmentMode(fetched)
    return fetched
  }
  return readCachedCoordinatorAssignmentMode() ?? DEFAULT_COORDINATOR_ASSIGNMENT_MODE
}

export function readCachedCurrentUserId(): string | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(CURRENT_USER_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { id?: string }
    return typeof parsed?.id === "string" && parsed.id.trim() ? parsed.id.trim() : null
  } catch {
    return null
  }
}

export function readCachedCurrentRole(): string | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    return storage.getItem(CURRENT_ROLE_STORAGE_KEY)
  } catch {
    return null
  }
}

export function shouldFilterInstallationsToOwnEngineer(): boolean {
  const role = readCachedCurrentRole()
  if (role !== "installer") return false
  const mode = readCachedInstallationWorkflowMode() ?? DEFAULT_INSTALLATION_WORKFLOW_MODE
  return isSelfServiceInstallationMode(mode)
}
