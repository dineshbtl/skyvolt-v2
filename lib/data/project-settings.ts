"use client"

import { useCallback, useEffect, useState } from "react"
import {
  readCachedInstallationWorkflowMode,
  resolveInstallationWorkflowMode,
  writeCachedInstallationWorkflowMode,
} from "@/lib/client/workflow-offline"
import {
  DEFAULT_INSTALLATION_WORKFLOW_MODE,
  type InstallationWorkflowMode,
} from "@/lib/installation-workflow"
import { buildAuthHeaders } from "@/lib/data/auth-headers"

export type ProjectSettingsPayload = {
  settings: { installationWorkflowMode?: InstallationWorkflowMode }
  installationWorkflowMode: InstallationWorkflowMode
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
  return payload
}

/** Public read of workflow mode for installers (no admin role required). */
export async function fetchInstallationWorkflowModePublic(): Promise<InstallationWorkflowMode> {
  if (typeof window !== "undefined" && !navigator.onLine) {
    return readCachedInstallationWorkflowMode() ?? DEFAULT_INSTALLATION_WORKFLOW_MODE
  }
  try {
    const headers = await buildAuthHeaders()
    const res = await fetch("/api/settings/workflow-mode", { headers })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return resolveInstallationWorkflowMode(undefined)
    }
    const mode = (data.installationWorkflowMode as InstallationWorkflowMode) ?? undefined
    return resolveInstallationWorkflowMode(mode)
  } catch {
    return resolveInstallationWorkflowMode(undefined)
  }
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
