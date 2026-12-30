import { describe, expect, it } from "vitest"

import {
  DEFAULT_INSTALLATION_WORKFLOW_MODE,
  isInstallerInstallationEditLocked,
  isSelfServiceInstallationMode,
  parseInstallationWorkflowMode,
  supervisorWorkflowCompleted,
} from "@/lib/installation-workflow"

describe("installation workflow helpers", () => {
  it("parses workflow mode with safe default", () => {
    expect(parseInstallationWorkflowMode("self_service")).toBe("self_service")
    expect(parseInstallationWorkflowMode("pre_assigned")).toBe("pre_assigned")
    expect(parseInstallationWorkflowMode("unknown")).toBe("pre_assigned")
  })

  it("defaults new deployments to self_service", () => {
    expect(DEFAULT_INSTALLATION_WORKFLOW_MODE).toBe("self_service")
  })

  it("detects self-service mode", () => {
    expect(isSelfServiceInstallationMode("self_service")).toBe(true)
    expect(isSelfServiceInstallationMode("pre_assigned")).toBe(false)
  })

  it("checks supervisor readiness", () => {
    expect(
      supervisorWorkflowCompleted({
        supervisorCivilWorkStatus: "completed",
        supervisorSiteConditionStatus: "completed",
      }),
    ).toBe(true)
    expect(supervisorWorkflowCompleted({ supervisorReadyForEngineer: true })).toBe(true)
    expect(supervisorWorkflowCompleted({ supervisorCivilWorkStatus: "pending" })).toBe(false)
  })

  it("locks installer edits for completed statuses", () => {
    expect(isInstallerInstallationEditLocked("completed")).toBe(true)
    expect(isInstallerInstallationEditLocked("inspection_pending")).toBe(true)
    expect(isInstallerInstallationEditLocked("in_progress")).toBe(false)
  })
})
