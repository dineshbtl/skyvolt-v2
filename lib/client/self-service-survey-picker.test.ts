import { describe, expect, it } from "vitest"

import { filterSelfServiceSurveysLocally } from "@/lib/client/self-service-survey-picker"
import type { Installation } from "@/lib/store/installations"
import type { Survey } from "@/lib/store/surveys"

function survey(partial: Partial<Survey> & Pick<Survey, "id">): Survey {
  return {
    projectId: "PROJ-001",
    beneficiaryName: "Test",
    serviceNo: "S1",
    aadharNo: "",
    panNo: "",
    status: "pending",
    uploadDate: "2026-01-01",
    submittedAt: "2026-01-01",
    discomName: "APSPDCL",
    plantType: "On Grid",
    buildingHeight: 1,
    totalRoofs: "G",
    roofType: "RCC",
    siteLocation: { district: "Kurnool", pinCode: "" },
    ...partial,
  } as Survey
}

describe("filterSelfServiceSurveysLocally", () => {
  it("returns all project surveys without a completed installation", () => {
    const surveys = [
      survey({ id: "SUR-A", siteDetails: {} }),
      survey({ id: "SUR-B", siteDetails: { supervisorReadyForEngineer: true } }),
    ]
    const installations: Installation[] = []

    const { items, total } = filterSelfServiceSurveysLocally(surveys, installations, {
      limit: 10,
      offset: 0,
    })

    expect(total).toBe(2)
    expect(items.map((s) => s.id).sort()).toEqual(["SUR-A", "SUR-B"])
  })

  it("excludes surveys with completed installation", () => {
    const surveys = [
      survey({ id: "SUR-DONE", siteDetails: {} }),
      survey({ id: "SUR-OPEN", siteDetails: {} }),
    ]
    const installations = [
      {
        id: "INST-1",
        surveyId: "SUR-DONE",
        status: "completed",
        createdAt: "2026-06-01T00:00:00.000Z",
      } as Installation,
    ]

    const { items, total } = filterSelfServiceSurveysLocally(surveys, installations, {
      limit: 10,
      offset: 0,
    })

    expect(total).toBe(1)
    expect(items[0]?.id).toBe("SUR-OPEN")
  })
})
