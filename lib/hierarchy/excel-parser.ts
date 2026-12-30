/**
 * Pure parser and validator for section-wise location Excel/CSV uploads.
 * Works on both client (preview) and server (authoritative validation before DB import).
 */

export type ParsedLocationRow = {
  rowNumber: number
  sectionName: string
  sectionCode: string
  circle?: string
  division?: string
  subDivision?: string
  district: string
  mandal: string
  villageName: string
  serviceNo: string
  beneficiaryName: string
  mobile?: string
  address?: string
  pinCode?: string
  aadharNo?: string
  contractedLoad?: number
}

export type LocationRowIssue = {
  rowNumber: number
  serviceNo?: string
  reason: string
}

export type ParsedLocationsSummary = {
  rows: ParsedLocationRow[]
  errors: LocationRowIssue[]
  duplicates: LocationRowIssue[]
  sections: Array<{
    code: string
    name: string
    district?: string
    circle?: string
    division?: string
    subDivision?: string
    mandal?: string
    count: number
  }>
}

function normHeader(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

function cleanText(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim()
}

export function slugifySectionCode(sectionName: string): string {
  const cleaned = sectionName
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
  return cleaned ? `SEC-${cleaned}` : "SEC-DEFAULT"
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalizedAliases = aliases.map(normHeader)
  for (const alias of normalizedAliases) {
    const exact = headers.indexOf(alias)
    if (exact >= 0) return exact
  }
  for (const alias of normalizedAliases) {
    const partial = headers.findIndex((h) => h && h.includes(alias))
    if (partial >= 0) return partial
  }
  return -1
}

export function parseLocationMatrix(matrix: unknown[][]): ParsedLocationsSummary {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return { rows: [], errors: [{ rowNumber: 1, reason: "Sheet is empty" }], duplicates: [], sections: [] }
  }

  const headerRow = (matrix[0] ?? []).map(normHeader)
  const col = {
    section: findColumnIndex(headerRow, ["section", "section name"]),
    sectionCode: findColumnIndex(headerRow, ["section code", "sec code"]),
    circle: findColumnIndex(headerRow, ["circle"]),
    division: findColumnIndex(headerRow, ["division"]),
    subDivision: findColumnIndex(headerRow, ["sub division", "subdivision", "sub div"]),
    district: findColumnIndex(headerRow, ["district"]),
    mandal: findColumnIndex(headerRow, ["mandal", "taluk", "block"]),
    village: findColumnIndex(headerRow, ["village", "village name"]),
    serviceNo: findColumnIndex(headerRow, ["service no", "service number", "consumer number", "location code", "site code"]),
    beneficiaryName: findColumnIndex(headerRow, ["consumer name", "beneficiary name", "beneficiary", "name"]),
    mobile: findColumnIndex(headerRow, ["mobile", "phone", "mobile no", "contact"]),
    address: findColumnIndex(headerRow, ["address", "full address", "site address"]),
    pinCode: findColumnIndex(headerRow, ["pin code", "pincode", "postal code"]),
    aadharNo: findColumnIndex(headerRow, ["aadhaar", "aadhar", "aadhaar no", "aadhar no"]),
    contractedLoad: findColumnIndex(headerRow, ["contracted load", "load kw", "capacity kw", "load"]),
  }

  const missingHeaders: string[] = []
  if (col.section < 0) missingHeaders.push("Section")
  if (col.serviceNo < 0) missingHeaders.push("Service No")
  if (col.beneficiaryName < 0) missingHeaders.push("Consumer Name")
  if (missingHeaders.length > 0) {
    return {
      rows: [],
      errors: [{ rowNumber: 1, reason: `Missing required header column(s): ${missingHeaders.join(", ")}` }],
      duplicates: [],
      sections: [],
    }
  }

  const rows: ParsedLocationRow[] = []
  const errors: LocationRowIssue[] = []
  const duplicates: LocationRowIssue[] = []
  const seenServiceNos = new Set<string>()
  const sectionsMap = new Map<
    string,
    {
      code: string
      name: string
      district?: string
      circle?: string
      division?: string
      subDivision?: string
      mandal?: string
      count: number
    }
  >()

  const get = (row: unknown[], idx: number): string => (idx >= 0 ? cleanText(row[idx]) : "")

  for (let i = 1; i < matrix.length; i += 1) {
    const rawRow = matrix[i] ?? []
    const hasAnyValue = rawRow.some((cell) => cleanText(cell).length > 0)
    if (!hasAnyValue) continue

    const rowNumber = i + 1
    const sectionName = get(rawRow, col.section)
    const sectionCodeRaw = get(rawRow, col.sectionCode)
    const serviceNo = get(rawRow, col.serviceNo)
    const beneficiaryName = get(rawRow, col.beneficiaryName)
    const district = get(rawRow, col.district)
    const mandal = get(rawRow, col.mandal)
    const villageName = get(rawRow, col.village)

    const missing: string[] = []
    if (!sectionName) missing.push("Section")
    if (!serviceNo) missing.push("Service No")
    if (!beneficiaryName) missing.push("Consumer Name")
    if (missing.length > 0) {
      errors.push({ rowNumber, serviceNo: serviceNo || undefined, reason: `Missing required value(s): ${missing.join(", ")}` })
      continue
    }

    const dedupeKey = serviceNo.toLowerCase()
    if (seenServiceNos.has(dedupeKey)) {
      duplicates.push({ rowNumber, serviceNo, reason: `Duplicate Service No "${serviceNo}" in upload file` })
      continue
    }
    seenServiceNos.add(dedupeKey)

    const sectionCode = sectionCodeRaw
      ? sectionCodeRaw.toUpperCase().replace(/[^A-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "")
      : slugifySectionCode(sectionName)

    const loadRaw = get(rawRow, col.contractedLoad)
    const loadParsed = loadRaw ? Number(loadRaw) : NaN

    const parsed: ParsedLocationRow = {
      rowNumber,
      sectionName,
      sectionCode,
      circle: get(rawRow, col.circle) || undefined,
      division: get(rawRow, col.division) || undefined,
      subDivision: get(rawRow, col.subDivision) || undefined,
      district,
      mandal,
      villageName,
      serviceNo,
      beneficiaryName,
      mobile: get(rawRow, col.mobile) || undefined,
      address: get(rawRow, col.address) || undefined,
      pinCode: get(rawRow, col.pinCode) || undefined,
      aadharNo: get(rawRow, col.aadharNo) || undefined,
      contractedLoad: Number.isFinite(loadParsed) && loadParsed >= 0 ? loadParsed : undefined,
    }
    rows.push(parsed)

    const existingSec = sectionsMap.get(sectionCode)
    if (existingSec) {
      existingSec.count += 1
      if (!existingSec.district && district) existingSec.district = district
      if (!existingSec.circle && parsed.circle) existingSec.circle = parsed.circle
      if (!existingSec.division && parsed.division) existingSec.division = parsed.division
      if (!existingSec.subDivision && parsed.subDivision) existingSec.subDivision = parsed.subDivision
      if (!existingSec.mandal && mandal) existingSec.mandal = mandal
    } else {
      sectionsMap.set(sectionCode, {
        code: sectionCode,
        name: sectionName,
        district: district || undefined,
        circle: parsed.circle,
        division: parsed.division,
        subDivision: parsed.subDivision,
        mandal: mandal || undefined,
        count: 1,
      })
    }
  }

  return {
    rows,
    errors,
    duplicates,
    sections: [...sectionsMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
  }
}

export const LOCATION_IMPORT_TEMPLATE_HEADERS = [
  "Section",
  "Section Code",
  "Circle",
  "Division",
  "Sub Division",
  "District",
  "Mandal",
  "Village",
  "Service No",
  "Consumer Name",
  "Mobile",
  "Address",
  "Pin Code",
  "Aadhaar",
  "Contracted Load",
] as const

export const LOCATION_IMPORT_SAMPLE_ROW = [
  "Kurnool Rural",
  "SEC-KRL-01",
  "Kurnool",
  "Kurnool",
  "Kurnool Rural",
  "Kurnool",
  "Orvakal",
  "Uyyalawada",
  "351234567890",
  "Ramesh Kumar",
  "9876543210",
  "H.No 2-14, Main Road",
  "518010",
  "123456789012",
  "2",
] as const
