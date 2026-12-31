"use client"

import { useCallback, useEffect, useState } from "react"
import {
  readCachedCoordinatorAssignmentMode,
  readCachedInstallationWorkflowMode,
  resolveCoordinatorAssignmentMode,
  resolveInstallationWorkflowMode,
  writeCachedCoordinatorAssignmentMode,
  writeCachedInstallationWorkflowMode,
} from "@/lib/client/workflow-offline"
import {
  DEFAULT_COORDINATOR_ASSIGNMENT_MODE,
  DEFAULT_INSTALLATION_WORKFLOW_MODE,
  type CoordinatorAssignmentMode,
  type InstallationWorkflowMode,
} from "@/lib/installation-workflow"
import { buildAuthHeaders } from "@/lib/data/auth-headers"

export type ProjectSettingsPayload = {
  settings: {
    installationWorkflowMode?: InstallationWorkflowMode
    coordinatorAssignmentMode?: CoordinatorAssignmentMode
  }
  installationWorkflowMode: InstallationWorkflowMode
  coordinatorAssignmentMode: CoordinatorAssignmentMode
}

export async function fetchProjectSettings(): Promise<ProjectSettingsPayload> {
  const headers = await buildAuthHeaders()
  const res = await fetch("/api/settings/project", { headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Failed to load project settings")
  }
  const payload = data as ProjectSettingsPayload
  writeCachedInstallationWorkflowMode(payload.installationWorkflowMode)
  if (payload.coordinatorAssignmentMode) {
    writeCachedCoordinatorAssignmentMode(payload.coordinatorAssignmentMode)
  }
  return payload
}

export async function updateProjectInstallationWorkflowMode(
  mode: InstallationWorkflowMode,
): Promise<ProjectSettingsPayload> {
  const headers = await buildAuthHeaders()
  const res = await fetch("/api/settings/project", {
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ installationWorkflowMode: mode }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Failed to save project settings")
  }
  const payload = data as ProjectSettingsPayload
  writeCachedInstallationWorkflowMode(payload.installationWorkflowMode)
  if (payload.coordinatorAssignmentMode) {
    writeCachedCoordinatorAssignmentMode(payload.coordinatorAssignmentMode)
  }
  return payload
}

export async function updateProjectCoordinatorMode(
  mode: CoordinatorAssignmentMode,
): Promise<ProjectSettingsPayload> {
  const headers = await buildAuthHeaders()
  const res = await fetch("/api/settings/project", {
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ coordinatorAssignmentMode: mode }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Failed to save coordinator mode")
  }
  const payload = data as ProjectSettingsPayload
  writeCachedCoordinatorAssignmentMode(payload.coordinatorAssignmentMode)
  return payload
}

type PublicWorkflowModes = {
  installationWorkflowMode: InstallationWorkflowMode
  coordinatorAssignmentMode: CoordinatorAssignmentMode
}

async function fetchPublicWorkflowModes(): Promise<PublicWorkflowModes> {
  if (typeof window !== "undefined" && !navigator.onLine) {
    return {
      installationWorkflowMode: readCachedInstallationWorkflowMode() ?? DEFAULT_INSTALLATION_WORKFLOW_MODE,
      coordinatorAssignmentMode: readCachedCoordinatorAssignmentMode() ?? DEFAULT_COORDINATOR_ASSIGNMENT_MODE,
    }
  }
  try {
    const headers = await buildAuthHeaders()
    const res = await fetch("/api/settings/workflow-mode", { headers })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return {
        installationWorkflowMode: resolveInstallationWorkflowMode(undefined),
        coordinatorAssignmentMode: resolveCoordinatorAssignmentMode(undefined),
      }
    }
    return {
      installationWorkflowMode: resolveInstallationWorkflowMode(
        (data.installationWorkflowMode as InstallationWorkflowMode) ?? undefined,
      ),
      coordinatorAssignmentMode: resolveCoordinatorAssignmentMode(
        (data.coordinatorAssignmentMode as CoordinatorAssignmentMode) ?? undefined,
      ),
    }
  } catch {
    return {
      installationWorkflowMode: resolveInstallationWorkflowMode(undefined),
      coordinatorAssignmentMode: resolveCoordinatorAssignmentMode(undefined),
    }
  }
}

/** Public read of workflow mode for installers (no admin role required). */
export async function fetchInstallationWorkflowModePublic(): Promise<InstallationWorkflowMode> {
  return (await fetchPublicWorkflowModes()).installationWorkflowMode
}

export function useInstallationWorkflowMode() {
  const cached = readCachedInstallationWorkflowMode()
  const [mode, setMode] = useState<InstallationWorkflowMode>(cached ?? DEFAULT_INSTALLATION_WORKFLOW_MODE)
  const [loading, setLoading] = useState(true)

  const refetch = useCallback(async () => {
    setLoading(true)
    try {
      const next = await fetchInstallationWorkflowModePublic()
      setMode(next)
    } catch {
      setMode(readCachedInstallationWorkflowMode() ?? DEFAULT_INSTALLATION_WORKFLOW_MODE)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refetch()
  }, [refetch])

  return { mode, loading, refetch, isSelfService: mode === "self_service" }
}

export function useCoordinatorAssignmentMode() {
  const cached = readCachedCoordinatorAssignmentMode()
  const [mode, setMode] = useState<CoordinatorAssignmentMode>(cached ?? DEFAULT_COORDINATOR_ASSIGNMENT_MODE)
  const [loading, setLoading] = useState(true)

  const refetch = useCallback(async () => {
    setLoading(true)
    try {
      const { coordinatorAssignmentMode } = await fetchPublicWorkflowModes()
      setMode(coordinatorAssignmentMode)
    } catch {
      setMode(readCachedCoordinatorAssignmentMode() ?? DEFAULT_COORDINATOR_ASSIGNMENT_MODE)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refetch()
  }, [refetch])

  return { mode, loading, refetch, isSingle: mode === "single" }
}
