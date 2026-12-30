/**
 * Pure parser for Section Supervisor outward material mapping Excel/CSV sheets.
 * One row per location/survey:
 * - Required location identifier: `Service No` or `Survey ID`
 * - Serialized items (serial numbers required per location):
 *     - Solar PV Module: `Panel 1`, `Panel 2`, `Panel 3`, `Panel 4` (or `Panel Serials`)
 *     - Inverter: `Inverter Serial`
 *     - Structure: `Structure Serial`
 * - Non-serialized items (NO serial numbers needed — quantity only):
 *     - Any column ending in `Qty` (e.g., `AC Cable Qty`, `DC Cable Qty`,
 *       `Bolts Set Qty`, `Earthing Kit Qty`, etc.) or matching known BOM material names.
 */

export type ParsedMappingItem = {
  materialName: string
  qty: number
  unit: string
  serialNos: string[]
  requiresSerial: boolean
}

export type ParsedMappingRow = {
  rowNumber: number
  surveyId: string
  serviceNo: string
  beneficiaryName: string
  village: string
  panelSerials: string[]
  inverterSerial: string
  structureSerial: string
  otherItems: ParsedMappingItem[]
  errors: string[]
}

export const DEFAULT_NON_SERIAL_COLUMNS: Array<{
  header: string
  materialName: string
  unit: string
  legacyHeaders?: string[]
}> = [
  { header: "Bolts Set (Nos)", materialName: "Bolts Set", unit: "Nos", legacyHeaders: ["Bolts Set Qty"] },
  { header: "ACDB BOX& DCDB BOX (Nos)", materialName: "ACDB BOX& DCDB BOX", unit: "Nos", legacyHeaders: ["ACDB & DCDB Box Qty"] },
  { header: "4.0 Sqmm DC Cable BLACK (Mtr)", materialName: "4.0 Sqmm DC Cable BLACK", unit: "Mtr", legacyHeaders: ["DC Cable Black (Mtr)"] },
  { header: "4.0 SQMM DC CABLE RED & BLACK (Mtr)", materialName: "4.0 SQMM DC CABLE RED & BLACK", unit: "Mtr", legacyHeaders: ["DC Cable Red & Black (Mtr)"] },
  { header: "AC CABLE RED (Mtr)", materialName: "AC CABLE RED", unit: "Mtr", legacyHeaders: ["AC Cable Red (Mtr)"] },
  { header: "AC CABLE RED &BLACK (Mtr)", materialName: "AC CABLE RED &BLACK", unit: "Mtr", legacyHeaders: ["AC Cable Red & Black (Mtr)"] },
  { header: "16SQMM GREEN WIRE (Mtr)", materialName: "16SQMM GREEN WIRE", unit: "Mtr", legacyHeaders: ["Earthing Wire Green (Mtr)"] },
  { header: "EARTHING KIT (Nos)", materialName: "EARTHING KIT", unit: "Nos", legacyHeaders: ["Earthing Kit Qty"] },
  { header: "MC4 CONNECTERS PACK (Nos)", materialName: "MC4 CONNECTERS PACK", unit: "Nos", legacyHeaders: ["MC4 Connectors Qty"] },
  { header: "45*45 PVC CHANNEL (Nos)", materialName: "45*45 PVC CHANNEL", unit: "Nos", legacyHeaders: ["PVC Channel Qty"] },
  { header: "PVC PIPE (Nos)", materialName: "PVC PIPE", unit: "Nos", legacyHeaders: ["PVC Pipe Qty"] },
  { header: "1' FLEXIBLE PIPE (Nos)", materialName: "1' FLEXIBLE PIPE", unit: "Nos", legacyHeaders: ["Flexible Pipe Qty"] },
  { header: "CONDUIT KIT (Nos)", materialName: "CONDUIT KIT", unit: "Nos", legacyHeaders: ["Conduit Kit Qty"] },
]

export const MAPPING_TEMPLATE_HEADERS = [
  "Survey ID",
  "Service No",
  "Beneficiary Name",
  "Village",
  "Panel 1 Serial",
  "Panel 2 Serial",
  "Panel 3 Serial",
  "Panel 4 Serial",
  "Inverter Serial",
  "Structure Serial",
  ...DEFAULT_NON_SERIAL_COLUMNS.map((c) => c.header),
]

function normHeader(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
}

function cleanCell(raw: unknown): string {
  if (raw == null) return ""
  return String(raw).trim()
}

function parseQty(raw: unknown): number {
  const s = cleanCell(raw)
  if (!s) return 0
  const n = Number(s.replace(/,/g, ""))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function splitSerialList(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function matchHeaderExactOrContains(headersNorm: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const idx = headersNorm.indexOf(alias)
    if (idx !== -1) return idx
  }
  for (const alias of aliases) {
    const idx = headersNorm.findIndex((h) => h.includes(alias))
    if (idx !== -1) return idx
  }
  return -1
}

export function isSerializedMaterialName(name: string): boolean {
  const n = name.trim().toLowerCase()
  return (
    n.includes("solar pv module") ||
    n.includes("panel") ||
    n.includes("inverter") ||
    n.includes("structure")
  )
}

export function parseMaterialMappingRows(grid: unknown[][]): {
  rows: ParsedMappingRow[]
  detectedHeaders: string[]
} {
  if (!Array.isArray(grid) || grid.length === 0) {
    return { rows: [], detectedHeaders: [] }
  }

  const headerRow = (grid[0] ?? []).map((cell) => cleanCell(cell))
  const headersNorm = headerRow.map(normHeader)

  const surveyIdIdx = matchHeaderExactOrContains(headersNorm, ["survey id", "surveyid"])
  const serviceNoIdx = matchHeaderExactOrContains(headersNorm, ["service no", "service number", "serviceno", "sc no", "consumer no"])
  const nameIdx = matchHeaderExactOrContains(headersNorm, ["beneficiary name", "customer name", "beneficiary", "name"])
  const villageIdx = matchHeaderExactOrContains(headersNorm, ["village", "village name"])

  const panelColIndices: number[] = []
  for (let p = 1; p <= 8; p++) {
    const idx = matchHeaderExactOrContains(headersNorm, [
      `panel ${p} serial`,
      `panel ${p}`,
      `module ${p} serial`,
      `module ${p}`,
      `pv ${p}`,
    ])
    if (idx !== -1 && !panelColIndices.includes(idx)) panelColIndices.push(idx)
  }
  const panelListIdx = matchHeaderExactOrContains(headersNorm, ["panel serials", "module serials", "pv serials"])

  const inverterIdx = matchHeaderExactOrContains(headersNorm, [
    "inverter serial",
    "inverter sn",
    "inverter no",
    "inverter",
  ])

  const structureIdx = matchHeaderExactOrContains(headersNorm, [
    "structure serial",
    "structure sn",
    "structure no",
    "structure",
  ])

  const reservedIndices = new Set<number>([
    surveyIdIdx,
    serviceNoIdx,
    nameIdx,
    villageIdx,
    panelListIdx,
    inverterIdx,
    structureIdx,
    ...panelColIndices,
  ].filter((i) => i >= 0))

  // Map non-serialized quantity columns (exact material_master headers, legacy aliases, or any extra `<material> qty/(unit)` column)
  const knownNonSerialByNorm = new Map<string, { materialName: string; unit: string }>()
  for (const col of DEFAULT_NON_SERIAL_COLUMNS) {
    knownNonSerialByNorm.set(normHeader(col.header), { materialName: col.materialName, unit: col.unit })
    knownNonSerialByNorm.set(normHeader(col.materialName), { materialName: col.materialName, unit: col.unit })
    for (const legacy of col.legacyHeaders ?? []) {
      knownNonSerialByNorm.set(normHeader(legacy), { materialName: col.materialName, unit: col.unit })
    }
  }

  const nonSerialCols: Array<{ index: number; materialName: string; unit: string }> = []
  headersNorm.forEach((hn, idx) => {
    if (!hn || reservedIndices.has(idx)) return
    const known = knownNonSerialByNorm.get(hn)
    if (known) {
      nonSerialCols.push({ index: idx, materialName: known.materialName, unit: known.unit })
      return
    }
    const rawH = headerRow[idx]
    if (/\bqty\b|\bquantity\b|\(mtr\)|\(nos\)|\(set\)|\(pack\)/i.test(rawH)) {
      const unitMatch = /\((mtr|nos|set|pack|m|pcs)\)/i.exec(rawH)
      const cleanedName = rawH
        .replace(/\((mtr|nos|set|pack|m|pcs)\)/gi, "")
        .replace(/\b(qty|quantity)\b/gi, "")
        .trim()
      if (cleanedName && !isSerializedMaterialName(cleanedName)) {
        nonSerialCols.push({
          index: idx,
          materialName: cleanedName,
          unit: unitMatch ? unitMatch[1] : "Nos",
        })
      }
    }
  })

  const seenPanelSerials = new Map<string, number>()
  const seenInverterSerials = new Map<string, number>()
  const seenStructureSerials = new Map<string, number>()
  const seenLocations = new Map<string, number>()
  const rows: ParsedMappingRow[] = []

  for (let i = 1; i < grid.length; i++) {
    const rawRow = grid[i] ?? []
    if (!Array.isArray(rawRow) || rawRow.every((cell) => cleanCell(cell) === "")) continue

    const rowNumber = i + 1
    const surveyId = surveyIdIdx >= 0 ? cleanCell(rawRow[surveyIdIdx]) : ""
    const serviceNo = serviceNoIdx >= 0 ? cleanCell(rawRow[serviceNoIdx]) : ""
    const beneficiaryName = nameIdx >= 0 ? cleanCell(rawRow[nameIdx]) : ""
    const village = villageIdx >= 0 ? cleanCell(rawRow[villageIdx]) : ""

    const panelRaw: string[] = []
    for (const idx of panelColIndices) {
      const v = cleanCell(rawRow[idx])
      if (v) panelRaw.push(v)
    }
    if (panelListIdx >= 0) {
      panelRaw.push(...splitSerialList(cleanCell(rawRow[panelListIdx])))
    }
    const panelSerials = [...new Set(panelRaw)]
    const inverterSerial = inverterIdx >= 0 ? cleanCell(rawRow[inverterIdx]) : ""
    const structureSerial = structureIdx >= 0 ? cleanCell(rawRow[structureIdx]) : ""

    // Skip untouched template rows that have a location pre-filled but zero material values
    const otherItems: ParsedMappingItem[] = []
    for (const col of nonSerialCols) {
      const qty = parseQty(rawRow[col.index])
      if (qty > 0) {
        otherItems.push({
          materialName: col.materialName,
          qty,
          unit: col.unit,
          serialNos: [],
          requiresSerial: false,
        })
      }
    }

    if (panelSerials.length === 0 && !inverterSerial && !structureSerial && otherItems.length === 0) {
      continue
    }

    const errors: string[] = []
    if (!surveyId && !serviceNo) {
      errors.push("Missing Survey ID or Service No.")
    }

    const locKey = (surveyId || serviceNo).toLowerCase()
    if (locKey) {
      const prevRow = seenLocations.get(locKey)
      if (prevRow) {
        errors.push(`Duplicate location in Excel (already on row ${prevRow}).`)
      } else {
        seenLocations.set(locKey, rowNumber)
      }
    }

    if (panelSerials.length === 0) {
      errors.push("Enter at least 1 Panel serial number.")
    } else if (panelSerials.length !== panelRaw.length) {
      errors.push("Duplicate panel serial inside this same row.")
    }
    for (const sn of panelSerials) {
      const key = sn.toLowerCase()
      const prevRow = seenPanelSerials.get(key)
      if (prevRow) {
        errors.push(`Duplicate panel serial "${sn}" (also on row ${prevRow}).`)
      } else {
        seenPanelSerials.set(key, rowNumber)
      }
    }

    if (!inverterSerial) {
      errors.push("Inverter Serial is required.")
    } else {
      const key = inverterSerial.toLowerCase()
      const prevRow = seenInverterSerials.get(key)
      if (prevRow) {
        errors.push(`Duplicate inverter serial "${inverterSerial}" (also on row ${prevRow}).`)
      } else {
        seenInverterSerials.set(key, rowNumber)
      }
    }

    if (!structureSerial) {
      errors.push("Structure Serial is required.")
    } else {
      const key = structureSerial.toLowerCase()
      const prevRow = seenStructureSerials.get(key)
      if (prevRow) {
        errors.push(`Duplicate structure serial "${structureSerial}" (also on row ${prevRow}).`)
      } else {
        seenStructureSerials.set(key, rowNumber)
      }
    }

    rows.push({
      rowNumber,
      surveyId,
      serviceNo,
      beneficiaryName,
      village,
      panelSerials,
      inverterSerial,
      structureSerial,
      otherItems,
      errors,
    })
  }

  return { rows, detectedHeaders: headerRow }
}
