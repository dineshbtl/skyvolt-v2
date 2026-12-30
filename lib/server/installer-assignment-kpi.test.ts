import { describe, expect, it, vi } from "vitest"

import {
  countInstallerAssignedSurveys,
  getInstallerAssignmentKpi,
} from "@/lib/server/installer-assignment-kpi"

describe("countInstallerAssignedSurveys", () => {
  it("counts from surveys table by installer_id", async () => {
    const thenable = { count: 550, error: null }
    const eqChain = {
      eq: vi.fn(function eqMock(this: unknown) {
        return this
      }),
    }
    eqChain.eq.mockReturnValue(thenable)

    const mockFrom = vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => eqChain),
      })),
    }))

    const count = await countInstallerAssignedSurveys(
      { from: mockFrom } as unknown as Parameters<typeof countInstallerAssignedSurveys>[0],
      "PROJ-001",
      "USR-038",
    )
    expect(count).toBe(550)
    expect(mockFrom).toHaveBeenCalledWith("surveys")
  })
})

describe("getInstallerAssignmentKpi", () => {
  it("computes pending as not started yet, and counts raised installations as in progress", async () => {
    const surveysResult = { count: 551, error: null }
    const viewCompletedResult = { count: 0, error: null }
    const viewInProgressResult = { count: 1, error: null }

    const mockFrom = vi.fn((table: string) => {
      if (table === "surveys") {
        const q = {
          eq: vi.fn(() => q),
          then: (resolve: (v: unknown) => void) => Promise.resolve(surveysResult).then(resolve),
        }
        return { select: vi.fn(() => q) }
      }
      if (table === "surveys_with_latest_installation") {
        let isInProgressQuery = false
        const q = {
          eq: vi.fn(() => q),
          not: vi.fn(() => {
            isInProgressQuery = true
            return q
          }),
          neq: vi.fn(() => q),
          then: (resolve: (v: unknown) => void) =>
            Promise.resolve(isInProgressQuery ? viewInProgressResult : viewCompletedResult).then(resolve),
        }
        return { select: vi.fn(() => q) }
      }
      return { select: vi.fn() }
    })

    const kpi = await getInstallerAssignmentKpi(
      { from: mockFrom } as unknown as Parameters<typeof getInstallerAssignmentKpi>[0],
      "PROJ-001",
      "USR-INSTALLER",
    )

    expect(kpi).toEqual({
      assignedHouseholds: 551,
      householdsCompleted: 0,
      householdsInProgress: 1,
      householdsPendingWork: 550,
    })
  })
})
