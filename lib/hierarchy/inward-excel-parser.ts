import { isSerializedMaterialName } from "@/lib/hierarchy/material-mapping-parser"

export const INWARD_TEMPLATE_HEADERS = ["Material", "Qty", "Unit", "Serial Numbers"]

export type CatalogMaterialRef = {
  name: string
  unit?: string | null
}

export type ParsedInwardItem = {
  materialName: string
  unit: string
  qty: number
  serialNos: string[]
  requiresSerial: boolean
}

export type ParsedInwardExcelResult = {
  items: ParsedInwardItem[]
  errors: string[]
  warnings: string[]
}

function cleanCell(raw: unknown): string {
  if (raw == null) return ""
  return String(raw).trim()
}

function normKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ")
}

function normHeader(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
}

function findHeaderIndex(headersNorm: string[], aliases: string[]): number {
  for (const a of aliases) {
    const idx = headersNorm.indexOf(a)
    if (idx !== -1) return idx
  }
  for (const a of aliases) {
    const idx = headersNorm.findIndex((h) => h.includes(a))
    if (idx !== -1) return idx
  }
  return -1
}

function parseQty(raw: unknown): number {
  const s = cleanCell(raw)
  if (!s) return 0
  const n = Number(s.replace(/,/g, ""))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function splitSerials(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * Pure parser for Store Manager GRN / Material Inward Excel/CSV uploads.
 * Supports:
 * - One row per material with comma/newline-separated serials, OR
 * - Multiple rows for the same material (automatically merged).
 * - Only Panels, Inverter, and Structure retain serial numbers; all other materials are qty-only.
 */
export function parseInwardExcelRows(
  grid: unknown[][],
  catalog: CatalogMaterialRef[],
): ParsedInwardExcelResult {
  if (!Array.isArray(grid) || grid.length === 0) {
    return { items: [], errors: ["Excel sheet is empty."], warnings: [] }
  }

  const headerRow = (grid[0] ?? []).map(cleanCell)
  const headersNorm = headerRow.map(normHeader)

  const matIdx = findHeaderIndex(headersNorm, ["material name", "material", "item name", "item"])
  const qtyIdx = findHeaderIndex(headersNorm, ["qty", "quantity"])
  const unitIdx = findHeaderIndex(headersNorm, ["unit", "uom"])
  const serialIdx = findHeaderIndex(headersNorm, [
    "serial numbers",
    "serial nos",
    "serial no",
    "serials",
    "serial",
  ])

  if (matIdx === -1) {
    return {
      items: [],
      errors: [
        'Missing "Material" column. Download the template and keep the header row (Material, Qty, Unit, Serial Numbers).',
      ],
      warnings: [],
    }
  }

  const catalogByNorm = new Map<string, { name: string; unit: string }>()
  for (const c of catalog) {
    const k = normKey(c.name)
    if (!k) continue
    catalogByNorm.set(k, {
      name: c.name.trim(),
      unit: (c.unit ?? "").trim() || "Nos",
    })
  }

  const merged = new Map<
    string,
    {
      materialName: string
      unit: string
      qty: number
      serialNos: string[]
      serialSeen: Set<string>
      requiresSerial: boolean
    }
  >()
  const errors: string[] = []
  const warnings: string[] = []

  for (let i = 1; i < grid.length; i++) {
    const row = grid[i] ?? []
    if (!Array.isArray(row) || row.every((c) => cleanCell(c) === "")) continue

    const rowNumber = i + 1
    const rawMat = cleanCell(row[matIdx])
    if (!rawMat) continue

    const matKey = normKey(rawMat)
    const matched = catalogByNorm.get(matKey)
    if (!matched && catalogByNorm.size > 0) {
      errors.push(`Row ${rowNumber}: Unknown material "${rawMat}" (check Sheet 2: Material List).`)
      continue
    }

    const canonicalName = matched?.name ?? rawMat
    const canonicalUnit = (unitIdx >= 0 ? cleanCell(row[unitIdx]) : "") || matched?.unit || "Nos"
    const requiresSerial = isSerializedMaterialName(canonicalName)
    const rawQty = qtyIdx >= 0 ? parseQty(row[qtyIdx]) : 0
    const rawSerialText = serialIdx >= 0 ? cleanCell(row[serialIdx]) : ""

    let entry = merged.get(normKey(canonicalName))
    if (!entry) {
      entry = {
        materialName: canonicalName,
        unit: canonicalUnit,
        qty: 0,
        serialNos: [],
        serialSeen: new Set<string>(),
        requiresSerial,
      }
      merged.set(normKey(canonicalName), entry)
    }

    if (requiresSerial) {
      const serials = splitSerials(rawSerialText)
      if (serials.length > 0) {
        for (const sn of serials) {
          const sk = sn.toLowerCase()
          if (entry.serialSeen.has(sk)) {
            warnings.push(`Row ${rowNumber}: Skipped duplicate serial "${sn}" for ${canonicalName}.`)
          } else {
            entry.serialSeen.add(sk)
            entry.serialNos.push(sn)
          }
        }
      } else if (rawQty > 0) {
        entry.qty += rawQty
      }
      // Untouched template rows (both Qty and Serial Numbers blank) are skipped silently.
    } else {
      if (rawSerialText) {
        warnings.push(
          `Row ${rowNumber}: Ignored serial numbers for "${canonicalName}" (quantity only — serials are used only for Panels, Inverter & Structure).`,
        )
      }
      if (rawQty > 0) {
        entry.qty += rawQty
      }
      // Untouched template rows (Qty blank) are skipped silently.
    }
  }

  const items: ParsedInwardItem[] = []
  for (const entry of merged.values()) {
    const finalQty = entry.serialNos.length > 0 ? entry.serialNos.length : entry.qty
    if (finalQty <= 0) continue
    items.push({
      materialName: entry.materialName,
      unit: entry.unit,
      qty: finalQty,
      serialNos: entry.serialNos,
      requiresSerial: entry.requiresSerial,
    })
  }

  return { items, errors, warnings }
}
