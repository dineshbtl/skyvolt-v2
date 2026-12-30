import { describe, expect, it } from "vitest"

import { buildSurveyEditActivity } from "@/lib/survey-edit-activity"
import type { Survey } from "@/lib/store/surveys"

function baseSurvey(): Survey {
  return {
    id: "SUR-001",
    beneficiaryName: "Rama",
    serviceNo: "SN-100",
    aadharNo: "123456789012",
    mobile: "9876543210",
    panNo: "ABCDE1234F",
    status: "pending",
    uploadDate: "2026-01-01",
    submittedAt: "2026-01-01",
    discomName: "APSPDCL",
    plantType: "On Grid",
    buildingHeight: 10,
    totalRoofs: "G",
    roofType: "RCC",
    siteLocation: { district: "Kurnool", pinCode: "518001", village: "V1" },
    bankDetails: { bankName: "SBI", accountNo: "111", ifsc: "SBIN0001", branch: "Main" },
    uploads: {},
    activity: [],
    createdAt: "2026-01-01",
  }
}

describe("buildSurveyEditActivity", () => {
  it("lists beneficiary and mobile changes", () => {
    const before = baseSurvey()
    const { message, meta } = buildSurveyEditActivity(
      before,
      {
        ...before,
        beneficiaryName: "Sita",
        mobile: "9123456789",
        siteLocation: before.siteLocation,
        bankDetails: before.bankDetails,
        uploads: {},
      },
      {},
    )
    expect(message).toContain("Survey updated")
    expect(message).toContain("Beneficiary name")
    expect(meta.changes.some((c) => c.label === "Beneficiary name" && c.from === "Rama" && c.to === "Sita")).toBe(
      true,
    )
    expect(meta.changes.some((c) => c.label === "Mobile")).toBe(true)
  })

  it("returns no-field message when nothing changed", () => {
    const before = baseSurvey()
    const { message, meta } = buildSurveyEditActivity(
      before,
      {
        beneficiaryName: before.beneficiaryName,
        serviceNo: before.serviceNo,
        aadharNo: before.aadharNo,
        mobile: before.mobile,
        panNo: before.panNo,
        discomName: before.discomName,
        plantType: before.plantType,
        buildingHeight: before.buildingHeight,
        totalRoofs: before.totalRoofs,
        roofType: before.roofType,
        siteLocation: before.siteLocation,
        bankDetails: before.bankDetails,
        uploads: {},
      },
      before.uploads ?? {},
    )
    expect(message).toBe("Survey saved (no field changes)")
    expect(meta.changes).toHaveLength(0)
  })
})
