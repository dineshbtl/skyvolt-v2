/**
 * Pure material custody balance calculators for the multi-hop flow:
 *   Store Manager (GRN) → Section Supervisor (received) → Village Supervisor (received) → Location/Site
 *
 * Ensures serial numbers and quantities cannot be over-dispatched or double-mapped.
 */

export type CustodyItem = {
  name: string
  qty: number
  unit?: string
  serialNos?: string[]
}

export type CustodyBalance = {
  materialName: string
  unit: string
  receivedQty: number
  outQty: number
  availableQty: number
  receivedSerials: string[]
  outSerials: string[]
  availableSerials: string[]
}

function normMat(name: string): string {
  return name.trim().toLowerCase()
}

function cleanSerials(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  return [...new Set(input.map((s) => String(s ?? "").trim()).filter(Boolean))]
}

export function normalizeCustodyItems(items: unknown): CustodyItem[] {
  if (!Array.isArray(items)) return []
  const out: CustodyItem[] = []
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue
    const obj = raw as Record<string, unknown>
    const name = String(obj.name ?? "").trim()
    if (!name) continue
    const serialNos = cleanSerials(obj.serialNos ?? obj.serial_nos)
    const qtyNum = Number(obj.qty ?? obj.quantity ?? 0)
    const qty = serialNos.length > 0 ? Math.max(qtyNum, serialNos.length) : qtyNum
    if (!Number.isFinite(qty) || qty <= 0) continue
    out.push({
      name,
      qty,
      unit: typeof obj.unit === "string" && obj.unit.trim() ? obj.unit.trim() : "Nos",
      serialNos,
    })
  }
  return out
}

export function computeCustodyBalances(
  inboundItems: CustodyItem[],
  outboundItems: CustodyItem[],
): CustodyBalance[] {
  const map = new Map<
    string,
    {
      materialName: string
      unit: string
      receivedQty: number
      outQty: number
      receivedSerials: Set<string>
      outSerials: Set<string>
    }
  >()

  const getEntry = (item: CustodyItem) => {
    const key = normMat(item.name)
    let entry = map.get(key)
    if (!entry) {
      entry = {
        materialName: item.name.trim(),
        unit: item.unit?.trim() || "Nos",
        receivedQty: 0,
        outQty: 0,
        receivedSerials: new Set(),
        outSerials: new Set(),
      }
      map.set(key, entry)
    }
    return entry
  }

  for (const item of inboundItems) {
    const e = getEntry(item)
    e.receivedQty += item.qty
    for (const s of item.serialNos ?? []) e.receivedSerials.add(s)
  }

  for (const item of outboundItems) {
    const e = getEntry(item)
    e.outQty += item.qty
    for (const s of item.serialNos ?? []) e.outSerials.add(s)
  }

  return [...map.values()]
    .map((e) => {
      const outLower = new Set([...e.outSerials].map((s) => s.toLowerCase()))
      const availableSerials = [...e.receivedSerials]
        .filter((s) => !outLower.has(s.toLowerCase()))
        .sort((a, b) => a.localeCompare(b))
      return {
        materialName: e.materialName,
        unit: e.unit,
        receivedQty: e.receivedQty,
        outQty: e.outQty,
        availableQty: Math.max(0, e.receivedQty - e.outQty),
        receivedSerials: [...e.receivedSerials].sort((a, b) => a.localeCompare(b)),
        outSerials: [...e.outSerials].sort((a, b) => a.localeCompare(b)),
        availableSerials,
      }
    })
    .sort((a, b) => a.materialName.localeCompare(b.materialName))
}

/**
 * Throws a clear error if any requested item exceeds available received qty
 * or requests serial numbers not currently held by the sender.
 */
export function assertItemsWithinBalance(
  requested: CustodyItem[],
  balances: CustodyBalance[],
  holderLabel: string,
): void {
  const byMat = new Map(balances.map((b) => [normMat(b.materialName), b]))

  for (const item of requested) {
    const bal = byMat.get(normMat(item.name))
    if (!bal) {
      throw new Error(`Material "${item.name}" has not been received by ${holderLabel}.`)
    }
    if (item.qty > bal.availableQty) {
      throw new Error(
        `Insufficient balance for "${item.name}" at ${holderLabel}: requested ${item.qty}, available ${bal.availableQty}.`,
      )
    }
    const reqSerials = cleanSerials(item.serialNos)
    if (reqSerials.length > 0) {
      const availableLower = new Set(bal.availableSerials.map((s) => s.toLowerCase()))
      const missing = reqSerials.filter((s) => !availableLower.has(s.toLowerCase()))
      if (missing.length > 0) {
        throw new Error(
          `Serial number(s) not available at ${holderLabel} for "${item.name}": ${missing.join(", ")}`,
        )
      }
    }
  }
}
