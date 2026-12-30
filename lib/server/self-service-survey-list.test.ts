import { describe, expect, it } from "vitest"
import { surveyEligibleForSelfServiceInstall } from "@/lib/server/self-service-survey-list"

describe("surveyEligibleForSelfServiceInstall", () => {
  it("allows any household unless the latest installation is completed", () => {
    expect(
      surveyEligibleForSelfServiceInstall({
        id: "S1",
        beneficiary_name: "A",
        service_no: "1",
        status: "pending",
        site_details: {},
        installation_status: null,
      }),
    ).toBe(true)

    expect(
      surveyEligibleForSelfServiceInstall({
        id: "S2",
        beneficiary_name: "B",
        service_no: "2",
        status: "pending",
        site_details: { supervisorReadyForEngineer: true },
        installation_status: "pending",
      }),
    ).toBe(true)

    expect(
      surveyEligibleForSelfServiceInstall({
        id: "S3",
        beneficiary_name: "C",
        service_no: "3",
        status: "pending",
        site_details: {},
        installation_status: "completed",
      }),
    ).toBe(false)
  })
})
