import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  INSTALLATION_WORKFLOW_MODE_STORAGE_KEY,
  readCachedInstallationWorkflowMode,
  resolveInstallationWorkflowMode,
  shouldFilterInstallationsToOwnEngineer,
  writeCachedInstallationWorkflowMode,
} from "@/lib/client/workflow-offline"

function installLocalStorageMock() {
  const store = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
  })
  vi.stubGlobal("window", { localStorage: (globalThis as { localStorage: Storage }).localStorage })
}

describe("workflow-offline storage", () => {
  beforeEach(() => {
    installLocalStorageMock()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("persists and reads workflow mode", () => {
    writeCachedInstallationWorkflowMode("self_service")
    expect(readCachedInstallationWorkflowMode()).toBe("self_service")
    expect(localStorage.getItem(INSTALLATION_WORKFLOW_MODE_STORAGE_KEY)).toBe("self_service")
  })

  it("resolveInstallationWorkflowMode caches fetched value", () => {
    expect(resolveInstallationWorkflowMode("pre_assigned")).toBe("pre_assigned")
    expect(readCachedInstallationWorkflowMode()).toBe("pre_assigned")
  })

  it("shouldFilterInstallationsToOwnEngineer for installer in self-service", () => {
    localStorage.setItem("solarepc.currentRole", "installer")
    localStorage.setItem("solarepc.currentUser", JSON.stringify({ id: "USR-INST" }))
    writeCachedInstallationWorkflowMode("self_service")
    expect(shouldFilterInstallationsToOwnEngineer()).toBe(true)
  })

  it("does not filter for pre-assigned installer", () => {
    localStorage.setItem("solarepc.currentRole", "installer")
    writeCachedInstallationWorkflowMode("pre_assigned")
    expect(shouldFilterInstallationsToOwnEngineer()).toBe(false)
  })
})
