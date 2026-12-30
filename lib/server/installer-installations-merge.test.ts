import { describe, expect, it, vi } from "vitest"

import { installerInstallationIdsNewestFirst } from "@/lib/server/installer-installations-merge"

describe("installerInstallationIdsNewestFirst", () => {
  it("returns empty when no assigned surveys", async () => {
    const ids = await installerInstallationIdsNewestFirst({
      q: vi.fn(),
      supabase: {},
      profileId: "USR-INSTALLER",
      assignedSurveyIds: [],
      search: "",
      status: "",
      surveyIdsForContact: [],
      escapeIlike: (v) => v,
    })
    expect(ids).toEqual([])
  })

  it("queries installations by assigned survey ids only", async () => {
    const result = {
      data: [{ id: "INST-OK", created_at: "2026-06-01T00:00:00.000Z" }],
      error: null,
    }
    const queryEnd = Promise.resolve(result)
    const inMethod = vi.fn(() => queryEnd)
    const eqProject = vi.fn(() => ({ in: inMethod }))
    const selectMethod = vi.fn(() => ({ eq: eqProject }))
    const fromMethod = vi.fn(() => ({ select: selectMethod }))
    const q = vi.fn(() => ({ from: fromMethod }))

    const ids = await installerInstallationIdsNewestFirst({
      q,
      supabase: {},
      profileId: "USR-INSTALLER",
      assignedSurveyIds: ["SUR-ASSIGNED"],
      search: "",
      status: "",
      surveyIdsForContact: [],
      escapeIlike: (v) => v,
    })

    expect(ids).toEqual(["INST-OK"])
    expect(inMethod).toHaveBeenCalledWith("survey_id", ["SUR-ASSIGNED"])
    expect(eqProject).toHaveBeenCalled()
  })

  it("queries installations by engineer_id in own_installations mode", async () => {
    const result = {
      data: [{ id: "INST-MINE", created_at: "2026-06-01T00:00:00.000Z" }],
      error: null,
    }
    const queryEnd = Promise.resolve(result)
    const eqEngineer = vi.fn(() => queryEnd)
    const eqProject = vi.fn(() => ({ eq: eqEngineer }))
    const selectMethod = vi.fn(() => ({ eq: eqProject }))
    const fromMethod = vi.fn(() => ({ select: selectMethod }))
    const q = vi.fn(() => ({ from: fromMethod }))

    const ids = await installerInstallationIdsNewestFirst({
      q,
      supabase: {},
      profileId: "USR-INSTALLER",
      listMode: "own_installations",
      assignedSurveyIds: [],
      search: "",
      status: "",
      surveyIdsForContact: [],
      escapeIlike: (v) => v,
    })

    expect(ids).toEqual(["INST-MINE"])
    expect(eqEngineer).toHaveBeenCalledWith("engineer_id", "USR-INSTALLER")
  })
})
