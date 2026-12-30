import { describe, expect, it, vi } from "vitest"

import { isActivityLogAdminRole, listActivityLogsAdmin } from "@/lib/server/activity-log-list"

describe("isActivityLogAdminRole", () => {
  it("allows admin and manager only", () => {
    expect(isActivityLogAdminRole("admin")).toBe(true)
    expect(isActivityLogAdminRole("manager")).toBe(true)
    expect(isActivityLogAdminRole("engineer")).toBe(false)
    expect(isActivityLogAdminRole("surveyor")).toBe(false)
  })
})

describe("listActivityLogsAdmin", () => {
  it("applies from/to date bounds and maps profile role", async () => {
    const from = "2026-06-01T00:00:00.000Z"
    const to = "2026-06-02T23:59:59.000Z"
    const gte = vi.fn(function gteMock(this: unknown) {
      return this
    })
    const lte = vi.fn(function lteMock(this: unknown) {
      return this
    })
    const order = vi.fn(function orderMock(this: unknown) {
      return this
    })
    const range = vi.fn(async () => ({
      data: [
        {
          id: "log-1",
          created_at: "2026-06-02T10:00:00.000Z",
          action: "installer_assigned",
          message: "Assigned installer",
          entity_type: "survey",
          entity_id: "SUR-13728",
          actor_id: "USR-038",
        },
      ],
      error: null,
      count: 1,
    }))

    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      gte,
      lte,
      like: vi.fn(() => chain),
      or: vi.fn(() => chain),
      ilike: vi.fn(() => chain),
      order,
      range,
    }

    const profilesIn = vi.fn(async () => ({
      data: [{ id: "USR-038", name: "Installer One", email: "i@example.com", role: "engineer" }],
      error: null,
    }))

    const mockFrom = vi.fn((table: string) => {
      if (table === "activity_logs") return chain
      if (table === "profiles") {
        return { select: vi.fn(() => ({ in: profilesIn })) }
      }
      return chain
    })

    const result = await listActivityLogsAdmin({ from: mockFrom } as never, {
      from,
      to,
      limit: 25,
      offset: 0,
    })

    expect(gte).toHaveBeenCalledWith("created_at", from)
    expect(lte).toHaveBeenCalledWith("created_at", to)
    expect(result.total).toBe(1)
    expect(result.items[0]).toMatchObject({
      actorName: "Installer One",
      actorRole: "engineer",
      entityType: "survey",
      entityId: "SUR-13728",
      href: "/surveys/SUR-13728",
    })
  })

  it("filters warehouse entity type with like prefix", async () => {
    const like = vi.fn(function likeMock(this: unknown) {
      return this
    })
    const order = vi.fn(function orderMock(this: unknown) {
      return this
    })
    const range = vi.fn(async () => ({ data: [], error: null, count: 0 }))

    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      gte: vi.fn(() => chain),
      lte: vi.fn(() => chain),
      like,
      or: vi.fn(() => chain),
      ilike: vi.fn(() => chain),
      order,
      range,
    }

    const mockFrom = vi.fn(() => chain)

    await listActivityLogsAdmin({ from: mockFrom } as never, {
      entityType: "warehouse",
      limit: 10,
      offset: 0,
    })

    expect(like).toHaveBeenCalledWith("entity_type", "warehouse_%")
  })
})
