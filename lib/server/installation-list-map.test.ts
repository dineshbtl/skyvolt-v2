import { describe, expect, it } from "vitest"

import {
  mapInstallationRowsToListItems,
  profileIdsForInstallationListSurveys,
  type InstallationListRow,
} from "@/lib/server/installation-list-map"

const baseRow: InstallationListRow = {
  id: "INST-001",
  project_id: "PROJ-001",
  survey_id: "SUR-001",
  customer_name: "Test Customer",
  address: "Addr",
  engineer_name: null,
  engineer_id: null,
  status: "pending",
  started_at: null,
  completed_at: null,
  created_at: "2026-01-01T00:00:00.000Z",
}

describe("mapInstallationRowsToListItems", () => {
  it("uses surveys.installer_id for assignedInstallerName, not activity actorId", () => {
    const surveys = [
      {
        id: "SUR-001",
        installer_id: "USR-INSTALLER",
        activity: [
          {
            at: "2026-06-01T10:00:00.000Z",
            actorId: "USR-ADMIN",
            action: "installer_assigned",
            message: "Installer assigned (USR-INSTALLER)",
            meta: { installerId: "USR-INSTALLER" },
          },
        ],
        service_no: "123",
        mobile: "9999999999",
        site_location: { circle: "Kurnool" },
      },
    ]
    const profiles = [
      { id: "USR-INSTALLER", name: "Field Installer" },
      { id: "USR-ADMIN", name: "Super Admin" },
    ]

    const items = mapInstallationRowsToListItems([baseRow], surveys, profiles)

    expect(items[0].assignedInstallerId).toBe("USR-INSTALLER")
    expect(items[0].assignedInstallerName).toBe("Field Installer")
    expect(items[0].installerAssignedByName).toBe("Super Admin")
  })

  it("resolves installer from installer_id when activity is missing", () => {
    const surveys = [
      {
        id: "SUR-001",
        installer_id: "USR-INSTALLER",
        activity: [],
        service_no: "123",
        mobile: null,
        site_location: null,
      },
    ]
    const profiles = [{ id: "USR-INSTALLER", name: "Legacy Installer" }]

    const items = mapInstallationRowsToListItems([baseRow], surveys, profiles)

    expect(items[0].assignedInstallerName).toBe("Legacy Installer")
    expect(items[0].installerAssignedByName).toBeUndefined()
  })
})

describe("profileIdsForInstallationListSurveys", () => {
  it("collects installer_id and activity actor ids", () => {
    const ids = profileIdsForInstallationListSurveys([
      {
        id: "SUR-1",
        installer_id: "USR-A",
        activity: [
          {
            at: "2026-01-01",
            actorId: "USR-B",
            action: "installer_assigned",
            message: "x",
            meta: { installerId: "USR-A" },
          },
        ],
      },
    ])
    expect(ids.sort()).toEqual(["USR-A", "USR-B"])
  })
})
