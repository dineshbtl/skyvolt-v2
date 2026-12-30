import { describe, expect, it, vi } from "vitest"

import { getSurveyAssignmentKpi } from "@/lib/server/survey-assignment-kpi"

function countChain(count: number, opts?: { completed?: boolean }) {
  const chain: Record<string, unknown> = {}
  const methods = ["select", "eq", "is", "not", "or"]
  for (const m of methods) {
    chain[m] = vi.fn((col?: string, val?: string) => {
      if (m === "eq" && col === "installation_status" && val === "completed") {
        chain._completed = true
      }
      return chain
    })
  }
  chain.then = (resolve: (v: { count: number; error: null }) => void) => {
    const n = chain._completed ? (opts?.completed ?? count) : count
    Promise.resolve({ count: n, error: null }).then(resolve)
  }
  return chain
}

describe("getSurveyAssignmentKpi", () => {
  it("returns counts from surveys and assignment view", async () => {
    let surveysCall = 0
    const mockFrom = vi.fn((table: string) => {
      if (table === "surveys") {
        surveysCall += 1
        const counts = [550, 100, 450]
        return { select: vi.fn(() => countChain(counts[surveysCall - 1] ?? 0)) }
      }
      if (table === "surveys_with_latest_installation") {
        return { select: vi.fn(() => countChain(50, { completed: 10 })) }
      }
      return { select: vi.fn(() => countChain(0)) }
    })

    const kpi = await getSurveyAssignmentKpi({ from: mockFrom } as never, "PROJ-001")
    expect(kpi.totalHouseholds).toBe(550)
    expect(kpi.unassigned).toBe(100)
    expect(kpi.assigned).toBe(450)
    expect(kpi.installationStarted).toBe(50)
    expect(kpi.installationCompleted).toBe(10)
    expect(kpi.pendingWork).toBe(440)
  })
})
