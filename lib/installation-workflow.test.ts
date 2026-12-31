import { describe, expect, it } from "vitest"
import {
  DEFAULT_COORDINATOR_ASSIGNMENT_MODE,
  isSingleCoordinatorMode,
  parseCoordinatorAssignmentMode,
} from "@/lib/installation-workflow"

describe("coordinatorAssignmentMode", () => {
  it("defaults to single coordinator per section", () => {
    expect(DEFAULT_COORDINATOR_ASSIGNMENT_MODE).toBe("single")
    expect(parseCoordinatorAssignmentMode(undefined)).toBe("single")
    expect(parseCoordinatorAssignmentMode(null)).toBe("single")
    expect(parseCoordinatorAssignmentMode("invalid")).toBe("single")
    expect(isSingleCoordinatorMode("single")).toBe(true)
  })

  it("honors explicit multiple mode", () => {
    expect(parseCoordinatorAssignmentMode("multiple")).toBe("multiple")
    expect(isSingleCoordinatorMode("multiple")).toBe(false)
  })
})
