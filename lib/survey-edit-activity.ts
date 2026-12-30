import type { CreateSurveyInput, FileMeta, Survey, SurveyUploadKeys } from "@/lib/store/surveys"
import { SURVEY_UPLOAD_KEYS_ORDER } from "@/lib/store/surveys"

export type SurveyFieldChange = {
  field: string
  label: string
  from?: string
  to?: string
}

const MAX_CHANGES = 40
const DISPLAY_VALUE_MAX = 80

const UPLOAD_LABELS: Record<SurveyUploadKeys, string> = {
  aadhaarCard: "Aadhaar card",
  panCard: "PAN card",
  bankProof: "Bank proof",
  eBill: "E-bill",
  beneficiaryPhoto: "Beneficiary photo",
  siteLayout: "Site layout",
  roofTerraceNorth: "Roof terrace (north)",
  roofTerraceSouth: "Roof terrace (south)",
  earthingAreaPic: "Earthing area",
  inverterAreaPic: "Inverter area",
}

function normText(value: unknown): string {
  if (value == null) return ""
  return String(value).trim()
}

function displayValue(value: unknown): string {
  const t = normText(value)
  if (!t) return "—"
  if (t.length <= DISPLAY_VALUE_MAX) return t
  return `${t.slice(0, DISPLAY_VALUE_MAX)}…`
}

function normPan(value: unknown): string {
  const t = normText(value).toUpperCase()
  return t || ""
}

function normIfsc(value: unknown): string {
  return normText(value).toUpperCase()
}

function normNumber(value: unknown): string {
  if (value == null || value === "") return ""
  const n = typeof value === "number" ? value : Number(value)
  if (Number.isNaN(n)) return normText(value)
  return String(n)
}

function pushChange(
  changes: SurveyFieldChange[],
  field: string,
  label: string,
  from: unknown,
  to: unknown,
  opts?: { normalize?: (v: unknown) => string },
): void {
  if (changes.length >= MAX_CHANGES) return
  const norm = opts?.normalize ?? normText
  const a = norm(from)
  const b = norm(to)
  if (a === b) return
  changes.push({
    field,
    label,
    from: displayValue(from),
    to: displayValue(to),
  })
}

function compareSiteLocation(
  changes: SurveyFieldChange[],
  before: Survey["siteLocation"],
  after: CreateSurveyInput["siteLocation"],
): void {
  const fields: { key: keyof CreateSurveyInput["siteLocation"]; label: string }[] = [
    { key: "section", label: "Section" },
    { key: "subDivision", label: "Sub-division" },
    { key: "division", label: "Division" },
    { key: "circle", label: "Circle" },
    { key: "village", label: "Village" },
    { key: "mandal", label: "Mandal" },
    { key: "address", label: "Address" },
    { key: "district", label: "District" },
    { key: "pinCode", label: "PIN code" },
    { key: "state", label: "State" },
    { key: "city", label: "City" },
    { key: "electricityConsumerNo", label: "Consumer number" },
    { key: "connectionType", label: "Connection type" },
    { key: "phase", label: "Phase" },
    { key: "latitude", label: "Latitude" },
    { key: "longitude", label: "Longitude" },
  ]
  for (const { key, label } of fields) {
    pushChange(changes, `siteLocation.${key}`, label, before?.[key], after?.[key])
  }
  pushChange(
    changes,
    "siteLocation.sanctionedLoadKw",
    "Sanctioned load (kW)",
    before?.sanctionedLoadKw,
    after?.sanctionedLoadKw,
    { normalize: normNumber },
  )
  pushChange(
    changes,
    "siteLocation.avgMonthlyBillRupees",
    "Avg monthly bill",
    before?.avgMonthlyBillRupees,
    after?.avgMonthlyBillRupees,
    { normalize: normNumber },
  )
}

function compareSiteDetails(
  changes: SurveyFieldChange[],
  before: Survey["siteDetails"],
  after: Survey["siteDetails"] | undefined,
): void {
  const b = before ?? {}
  const a = after ?? {}
  const feasibilityBefore = (b as { overallFeasibility?: string }).overallFeasibility
  const feasibilityAfter = (a as { overallFeasibility?: string }).overallFeasibility
  pushChange(changes, "siteDetails.overallFeasibility", "Overall feasibility", feasibilityBefore, feasibilityAfter)

  const boolFields: { key: string; label: string }[] = [
    { key: "supervisorReadyForEngineer", label: "Supervisor ready for engineer" },
  ]
  for (const { key, label } of boolFields) {
    const from = (b as Record<string, unknown>)[key]
    const to = (a as Record<string, unknown>)[key]
    pushChange(changes, `siteDetails.${key}`, label, from == null ? "" : from ? "Yes" : "No", to == null ? "" : to ? "Yes" : "No")
  }

  const statusFields: { key: string; label: string }[] = [
    { key: "supervisorCivilWorkStatus", label: "Civil work status" },
    { key: "supervisorSiteConditionStatus", label: "Site condition status" },
  ]
  for (const { key, label } of statusFields) {
    pushChange(
      changes,
      `siteDetails.${key}`,
      label,
      (b as Record<string, unknown>)[key],
      (a as Record<string, unknown>)[key],
    )
  }
}

function compareUploads(
  changes: SurveyFieldChange[],
  before: Partial<Record<SurveyUploadKeys, FileMeta>>,
  after: Partial<Record<SurveyUploadKeys, FileMeta>>,
): void {
  for (const key of SURVEY_UPLOAD_KEYS_ORDER) {
    const b = before[key]
    const a = after[key]
    const bSig = b ? `${b.name}|${b.url ?? ""}` : ""
    const aSig = a ? `${a.name}|${a.url ?? ""}` : ""
    if (bSig === aSig) continue
    if (changes.length >= MAX_CHANGES) return
    if (!b && a) {
      changes.push({ field: `uploads.${key}`, label: UPLOAD_LABELS[key], to: "Added" })
    } else if (b && !a) {
      changes.push({ field: `uploads.${key}`, label: UPLOAD_LABELS[key], from: displayValue(b.name), to: "Removed" })
    } else {
      changes.push({
        field: `uploads.${key}`,
        label: UPLOAD_LABELS[key],
        from: displayValue(b?.name),
        to: displayValue(a?.name) || "Updated",
      })
    }
  }
}

function buildSummaryMessage(changes: SurveyFieldChange[]): string {
  if (changes.length === 0) return "Survey saved (no field changes)"
  if (changes.length <= 3) {
    const names = changes.map((c) => c.label).join(", ")
    return `Survey updated — ${names}`
  }
  return `Survey updated — ${changes.length} fields changed`
}

export function buildSurveyEditActivity(
  before: Survey,
  input: CreateSurveyInput,
  uploadsAfter: Partial<Record<SurveyUploadKeys, FileMeta>>,
  siteDetailsAfter?: Survey["siteDetails"],
): { message: string; meta: { changes: SurveyFieldChange[] } } {
  const changes: SurveyFieldChange[] = []
  const bankBefore = before.bankDetails ?? { bankName: "", accountNo: "", ifsc: "", branch: "" }
  const bankAfter = input.bankDetails ?? { bankName: "", accountNo: "", ifsc: "", branch: "" }

  pushChange(changes, "beneficiaryName", "Beneficiary name", before.beneficiaryName, input.beneficiaryName)
  pushChange(changes, "serviceNo", "Service number", before.serviceNo, input.serviceNo)
  pushChange(changes, "aadharNo", "Aadhaar", before.aadharNo, input.aadharNo)
  pushChange(changes, "mobile", "Mobile", before.mobile, input.mobile)
  pushChange(changes, "panNo", "PAN", before.panNo, input.panNo, { normalize: normPan })
  pushChange(changes, "contractedLoad", "Contracted load", before.contractedLoad, input.contractedLoad, {
    normalize: normNumber,
  })
  pushChange(changes, "discomName", "DISCOM", before.discomName, input.discomName)
  pushChange(changes, "plantType", "Plant type", before.plantType, input.plantType ?? "On Grid")
  pushChange(changes, "buildingHeight", "Building height", before.buildingHeight, input.buildingHeight, {
    normalize: normNumber,
  })
  pushChange(changes, "totalRoofs", "Total roofs", before.totalRoofs, input.totalRoofs)
  pushChange(changes, "roofType", "Roof type", before.roofType, input.roofType)
  pushChange(changes, "remarks", "Remarks", before.remarks, input.remarks)

  pushChange(changes, "bankDetails.bankName", "Bank name", bankBefore.bankName, bankAfter.bankName)
  pushChange(changes, "bankDetails.accountNo", "Account number", bankBefore.accountNo, bankAfter.accountNo)
  pushChange(changes, "bankDetails.ifsc", "IFSC", bankBefore.ifsc, bankAfter.ifsc, { normalize: normIfsc })
  pushChange(changes, "bankDetails.branch", "Bank branch", bankBefore.branch, bankAfter.branch)

  compareSiteLocation(changes, before.siteLocation, input.siteLocation)
  compareSiteDetails(changes, before.siteDetails, siteDetailsAfter)
  compareUploads(changes, before.uploads ?? {}, uploadsAfter)

  return {
    message: buildSummaryMessage(changes),
    meta: { changes },
  }
}
