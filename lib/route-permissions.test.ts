import { describe, expect, it } from "vitest"
import type { Permission, Role } from "@/lib/rbac"
import { ROLE_PERMISSIONS } from "@/lib/rbac"
import { canAccessRoute, INSTALLATIONS_CREATE_PERMISSIONS } from "@/lib/route-permissions"

function cloneRoleMap(): Record<Role, Permission[]> {
  const out = {} as Record<Role, Permission[]>
  for (const [k, v] of Object.entries(ROLE_PERMISSIONS)) {
    out[k as Role] = [...v]
  }
  return out
}

describe("canAccessRoute create flows", () => {
  it("denies /installations/new when role lacks create permissions", () => {
    expect(canAccessRoute("store_manager", "/installations/new", null)).toBe(false)
    const map = cloneRoleMap()
    map.store_manager = map.store_manager.filter(
      (p) => !INSTALLATIONS_CREATE_PERMISSIONS.includes(p as (typeof INSTALLATIONS_CREATE_PERMISSIONS)[number]),
    )
    expect(canAccessRoute("store_manager", "/installations/new", map)).toBe(false)
  })

  it("allows /installations/new when role has installations.create", () => {
    expect(canAccessRoute("engineer", "/installations/new", null)).toBe(true)
  })

  it("allows /installations/new when role has legacy create_installations only", () => {
    const map = cloneRoleMap()
    map.engineer = ["create_installations", "dashboard.view"]
    expect(canAccessRoute("engineer", "/installations/new", map)).toBe(true)
  })

  it("still allows list route /installations with view permission only", () => {
    expect(canAccessRoute("store_manager", "/installations", null)).toBe(true)
  })

  it("matches longer paths before parent /installations", () => {
    expect(canAccessRoute("engineer", "/installations/some-id/edit", null)).toBe(true)
  })
})

describe("canAccessRoute dynamic edit and permission toggles", () => {
  it("blocks /surveys/[id]/edit for installer by default and allows when toggled on", () => {
    expect(canAccessRoute("installer", "/surveys/SRV-1", null)).toBe(true)
    expect(canAccessRoute("installer", "/surveys/SRV-1/edit", null)).toBe(false)

    const map = cloneRoleMap()
    map.installer = [...map.installer, "surveys.edit"]
    expect(canAccessRoute("installer", "/surveys/SRV-1/edit", map)).toBe(true)
  })

  it("hides /warehouse for installer by default and allows when warehouse.view is toggled on", () => {
    expect(canAccessRoute("installer", "/warehouse", null)).toBe(false)
    expect(canAccessRoute("installer", "/material-flow", null)).toBe(false)

    const map = cloneRoleMap()
    map.installer = [...map.installer, "warehouse.view"]
    expect(canAccessRoute("installer", "/warehouse", map)).toBe(true)
    expect(canAccessRoute("installer", "/material-flow", map)).toBe(true)
  })

  it("gates dynamic edit routes on edit permissions rather than view permissions", () => {
    expect(canAccessRoute("store_manager", "/installations/INST-1/edit", null)).toBe(true)
    expect(canAccessRoute("village_supervisor", "/surveys/SRV-1/edit", null)).toBe(false)
    expect(canAccessRoute("supervisor", "/users/USR-1/edit", null)).toBe(false)
    expect(canAccessRoute("manager", "/projects/PRJ-1/edit", null)).toBe(true)
    expect(canAccessRoute("supervisor", "/inspections/INS-1/edit", null)).toBe(false)

    const map = cloneRoleMap()
    map.store_manager = ["installations.view", "dashboard.view"]
    expect(canAccessRoute("store_manager", "/installations/INST-1/edit", map)).toBe(false)

    map.manager = map.manager.filter((p) => p !== "projects.edit" && p !== "manage_projects")
    expect(canAccessRoute("manager", "/projects/PRJ-1/edit", map)).toBe(false)
  })

  it("dynamically toggles /locations/import and /assignments/sections via permissions", () => {
    expect(canAccessRoute("manager", "/locations/import", null)).toBe(true)
    expect(canAccessRoute("supervisor", "/locations/import", null)).toBe(false)
    expect(canAccessRoute("manager", "/assignments/sections", null)).toBe(true)
    expect(canAccessRoute("supervisor", "/assignments/sections", null)).toBe(false)

    const map = cloneRoleMap()
    map.manager = map.manager.filter((p) => p !== "surveys.create" && p !== "create_surveys")
    expect(canAccessRoute("manager", "/locations/import", map)).toBe(false)
  })

  it("keeps /assignments/blocks gated by both assign_staff and tier boundary", () => {
    expect(canAccessRoute("supervisor", "/assignments/blocks", null)).toBe(true)
    expect(canAccessRoute("village_supervisor", "/assignments/blocks", null)).toBe(false)

    const map = cloneRoleMap()
    map.supervisor = map.supervisor.filter((p) => p !== "assign_staff")
    expect(canAccessRoute("supervisor", "/assignments/blocks", map)).toBe(false)
  })

  it("gates /assignments/coordinators to admin/manager/supervisor with assign_staff", () => {
    expect(canAccessRoute("admin", "/assignments/coordinators", null)).toBe(true)
    expect(canAccessRoute("manager", "/assignments/coordinators", null)).toBe(true)
    expect(canAccessRoute("supervisor", "/assignments/coordinators", null)).toBe(true)
    expect(canAccessRoute("village_supervisor", "/assignments/coordinators", null)).toBe(false)

    const map = cloneRoleMap()
    map.supervisor = map.supervisor.filter((p) => p !== "assign_staff")
    expect(canAccessRoute("supervisor", "/assignments/coordinators", map)).toBe(false)
  })
})

describe("hasAnyPermissionFromMap (via route)", () => {
  it("installations list permission does not imply create route access", () => {
    const map = cloneRoleMap()
    map.store_manager = ["installations.view", "dashboard.view", "profile.view"]
    expect(canAccessRoute("store_manager", "/installations/new", map)).toBe(false)
    expect(canAccessRoute("store_manager", "/installations", map)).toBe(true)
  })
})
