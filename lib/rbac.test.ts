import { describe, expect, it } from "vitest"
import {
  LEGACY_CRUD_MIRROR,
  ROLE_PERMISSIONS,
  hasAnyPermissionFromMap,
  hasPermissionFromMap,
  normalizeModulePermissionsFromLegacy,
  syncLegacyFromModulePermissions,
} from "@/lib/rbac"
import { mergeRolePermissionsFromRows } from "@/lib/supabase/role-permissions"
import { getAccessibleRoutes } from "@/lib/route-permissions"

describe("ROLE_PERMISSIONS defaults match current workflow", () => {
  it("gives installer read-only survey access, installation CRUD, and no warehouse nav", () => {
    expect(hasPermissionFromMap("installer", "surveys.view", null)).toBe(true)
    expect(hasPermissionFromMap("installer", "surveys.create", null)).toBe(false)
    expect(hasPermissionFromMap("installer", "surveys.edit", null)).toBe(false)
    expect(hasPermissionFromMap("installer", "warehouse.view", null)).toBe(false)
    expect(hasAnyPermissionFromMap("installer", ["installations.create", "create_installations"], null)).toBe(true)
    expect(hasAnyPermissionFromMap("installer", ["installations.edit", "update_installations"], null)).toBe(true)

    const hrefs = getAccessibleRoutes("installer", null).map((r) => r.href)
    expect(hrefs).toContain("/surveys")
    expect(hrefs).toContain("/installations")
    expect(hrefs).not.toContain("/warehouse")
    expect(hrefs).not.toContain("/assignments")
  })

  it("keeps manager warehouse API access without adding Users or Settings to sidebar", () => {
    expect(hasPermissionFromMap("manager", "warehouse.create", null)).toBe(true)
    expect(hasPermissionFromMap("manager", "warehouse.view", null)).toBe(true)
    expect(hasPermissionFromMap("manager", "warehouse.edit", null)).toBe(true)
    expect(hasPermissionFromMap("manager", "manage_projects", null)).toBe(true)
    expect(hasPermissionFromMap("manager", "users.view", null)).toBe(false)
    expect(hasPermissionFromMap("manager", "settings.view", null)).toBe(false)

    const hrefs = getAccessibleRoutes("manager", null).map((r) => r.href)
    expect(hrefs).toContain("/warehouse")
    expect(hrefs).not.toContain("/users")
  })

  it("keeps supervisor able to create coordinators and manage warehouse/assignments", () => {
    expect(hasPermissionFromMap("supervisor", "users.view", null)).toBe(true)
    expect(hasPermissionFromMap("supervisor", "users.create", null)).toBe(true)
    expect(hasPermissionFromMap("supervisor", "users.edit", null)).toBe(false)
    expect(hasPermissionFromMap("supervisor", "users.delete", null)).toBe(false)
    expect(hasPermissionFromMap("supervisor", "assign_staff", null)).toBe(true)
    expect(hasPermissionFromMap("supervisor", "warehouse.create", null)).toBe(true)
    expect(hasPermissionFromMap("supervisor", "warehouse.edit", null)).toBe(true)
  })

  it("keeps village_supervisor (coordinator) able to create installers and view/receive warehouse only", () => {
    expect(hasPermissionFromMap("village_supervisor", "users.view", null)).toBe(true)
    expect(hasPermissionFromMap("village_supervisor", "users.create", null)).toBe(true)
    expect(hasPermissionFromMap("village_supervisor", "assign_staff", null)).toBe(true)
    expect(hasPermissionFromMap("village_supervisor", "warehouse.view", null)).toBe(true)
    expect(hasPermissionFromMap("village_supervisor", "warehouse.edit", null)).toBe(true)
    expect(hasPermissionFromMap("village_supervisor", "warehouse.create", null)).toBe(false)
    expect(hasPermissionFromMap("village_supervisor", "update_installations", null)).toBe(true)
  })

  it("keeps store_manager on warehouse CRUD without staff assignment or user admin", () => {
    expect(hasPermissionFromMap("store_manager", "warehouse.create", null)).toBe(true)
    expect(hasPermissionFromMap("store_manager", "warehouse.view", null)).toBe(true)
    expect(hasPermissionFromMap("store_manager", "warehouse.edit", null)).toBe(true)
    expect(hasPermissionFromMap("store_manager", "assign_staff", null)).toBe(false)
    expect(hasPermissionFromMap("store_manager", "users.create", null)).toBe(false)
  })
})

describe("mergeRolePermissionsFromRows", () => {
  it("falls back to ROLE_PERMISSIONS defaults when role_permissions table is empty", () => {
    const merged = mergeRolePermissionsFromRows([])
    expect(merged.installer).toEqual(ROLE_PERMISSIONS.installer)
    expect(merged.manager).toEqual(ROLE_PERMISSIONS.manager)
    expect(merged.supervisor).toEqual(ROLE_PERMISSIONS.supervisor)
  })

  it("honors explicit DB overrides including removed permissions", () => {
    const merged = mergeRolePermissionsFromRows([
      { role: "installer", permissions: ["dashboard.view", "warehouse.view"] },
    ])
    expect(merged.installer).toEqual(["dashboard.view", "warehouse.view"])
    expect(hasPermissionFromMap("installer", "surveys.view", merged)).toBe(false)
    expect(hasPermissionFromMap("installer", "warehouse.view", merged)).toBe(true)
    // Untouched roles stay on defaults
    expect(merged.supervisor).toEqual(ROLE_PERMISSIONS.supervisor)
  })
})

describe("module CRUD and legacy permission mirroring", () => {
  it("keeps every default role aligned between module CRUD and mirrored legacy keys", () => {
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
      for (const { modulePerm, legacyPerm } of LEGACY_CRUD_MIRROR) {
        expect(perms.includes(modulePerm), `${role}: ${modulePerm} vs ${legacyPerm}`).toBe(
          perms.includes(legacyPerm),
        )
      }
    }
  })

  it("uses module CRUD as authoritative when saving (clearing stale legacy keys)", () => {
    // Reproduces installer row where installations.create was unchecked while create_installations remained
    const saved = syncLegacyFromModulePermissions([
      "dashboard.view",
      "installations.view",
      "create_installations",
      "update_installations",
      "read_surveys",
    ])
    expect(saved).not.toContain("create_installations")
    expect(saved).not.toContain("update_installations")
    expect(saved).not.toContain("read_surveys")
    expect(saved).toContain("installations.view")
  })

  it("adds mirrored legacy keys when module CRUD is checked", () => {
    const saved = syncLegacyFromModulePermissions([
      "installations.create",
      "installations.edit",
      "surveys.create",
      "surveys.view",
    ])
    expect(saved).toContain("create_installations")
    expect(saved).toContain("update_installations")
    expect(saved).toContain("create_surveys")
    expect(saved).toContain("read_surveys")
  })

  it("hydrates module CRUD checkboxes from legacy-only DB rows for the Roles editor", () => {
    const hydrated = normalizeModulePermissionsFromLegacy(["create_installations", "read_surveys"])
    expect(hydrated).toContain("installations.create")
    expect(hydrated).toContain("surveys.view")
  })
})
