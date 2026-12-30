import {
  computeCustodyBalances,
  normalizeCustodyItems,
  type CustodyBalance,
  type CustodyItem,
} from "@/lib/server/material-custody"
import {
  installerToLocationTag,
  makeScopedId,
  sectionToLocationTag,
  villageBlockToLocationTag,
  villageSupToLocationTag,
} from "@/lib/server/location-scope"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/**
 * Pure V1 custody balance calculations keyed by SECTION and VILLAGE BLOCK (not user email):
 * - `material_dispatch` (`to_location = 'SECTION:<name>'` / `to_location = 'VILLAGE:<village>'`)
 * - `house_material_delivery` (`to_household_id = survey.id`)
 */
export async function getSectionCustodyBalances(
  supabase: unknown,
  sectionName: string,
): Promise<CustodyBalance[]> {
  const tag = sectionToLocationTag(sectionName)
  const [inRes, outRes, srvRes] = await Promise.all([
    q(supabase)
      .from("material_dispatch")
      .select("items")
      .eq("to_location", tag)
      .eq("status", "received"),
    q(supabase)
      .from("material_dispatch")
      .select("items")
      .eq("from_location", tag)
      .neq("status", "cancelled"),
    q(supabase)
      .from("surveys")
      .select("id")
      .eq("site_location->>section", sectionName.trim())
      .limit(5000),
  ])
  if (inRes.error) throw inRes.error
  if (outRes.error) throw outRes.error

  // Also subtract direct site mappings (`house_material_delivery`) created via Excel or manual map
  const sectionSurveyIds = ((srvRes.data ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)
  let siteMappedOutbound: CustodyItem[] = []
  if (sectionSurveyIds.length > 0) {
    const chunkSize = 300
    for (let i = 0; i < sectionSurveyIds.length; i += chunkSize) {
      const chunk = sectionSurveyIds.slice(i, i + chunkSize)
      const { data: delivRows, error: delivErr } = await q(supabase)
        .from("house_material_delivery")
        .select("material_name, qty, unit, serial_nos, status")
        .in("to_household_id", chunk)
        .neq("status", "returned")
      if (delivErr) throw delivErr
      for (const r of (delivRows ?? []) as Array<Record<string, unknown>>) {
        siteMappedOutbound.push({
          name: String(r.material_name ?? ""),
          qty: Number(r.qty ?? 0),
          unit: typeof r.unit === "string" ? r.unit : "Nos",
          serialNos: Array.isArray(r.serial_nos) ? r.serial_nos.map((s) => String(s)) : [],
        })
      }
    }
  }

  const inbound = ((inRes.data ?? []) as Array<{ items?: unknown }>).flatMap((r) =>
    normalizeCustodyItems(r.items),
  )
  const outbound = [
    ...((outRes.data ?? []) as Array<{ items?: unknown }>).flatMap((r) =>
      normalizeCustodyItems(r.items),
    ),
    ...siteMappedOutbound,
  ]
  return computeCustodyBalances(inbound, outbound)
}

export async function getVillageNamesForSupervisor(
  supabase: unknown,
  villageSupervisorId: string,
): Promise<string[]> {
  const { data } = await q(supabase)
    .from("surveys")
    .select("site_location, site_details")
    .eq("site_details->>villageSupervisorId", villageSupervisorId)
    .limit(5000)
  const names = new Set<string>()
  for (const row of (data ?? []) as Array<{
    site_location?: { village?: string } | null
    site_details?: { villageBlock?: string | null } | null
  }>) {
    const v = String(row.site_location?.village ?? "").trim()
    const b = String(row.site_details?.villageBlock ?? "").trim()
    if (v) names.add(v)
    if (b) names.add(b)
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

export async function getVillageSupervisorCustodyBalances(
  supabase: unknown,
  villageSupervisorId: string,
): Promise<CustodyBalance[]> {
  const villageNames = await getVillageNamesForSupervisor(supabase, villageSupervisorId)
  const tags = [
    villageSupToLocationTag(villageSupervisorId),
    ...villageNames.map((v) => villageBlockToLocationTag(v)),
  ]

  const { data: inRows, error: inErr } = await q(supabase)
    .from("material_dispatch")
    .select("items")
    .in("to_location", tags)
    .eq("status", "received")
  if (inErr) throw inErr

  // Outbound 1: deliveries mapped directly to surveys inside those villages
  let outSurveyIds: string[] = []
  if (villageNames.length > 0) {
    const { data: srvRows } = await q(supabase)
      .from("surveys")
      .select("id")
      .in("site_location->>village", villageNames)
      .limit(5000)
    outSurveyIds = ((srvRows ?? []) as Array<{ id: string }>).map((r) => r.id)
  }

  let outRows: Array<Record<string, unknown>> = []
  if (outSurveyIds.length > 0) {
    const { data, error } = await q(supabase)
      .from("house_material_delivery")
      .select("material_name, qty, unit, serial_nos, status")
      .in("to_household_id", outSurveyIds)
      .neq("status", "returned")
    if (error) throw error
    outRows = (data ?? []) as Array<Record<string, unknown>>
  }

  // Outbound 2 (Hybrid): stock issued from this coordinator's block(s) to installers
  const blockFromTags = tags.filter((t) => t.startsWith("VILLAGE:"))
  let issuedToInstallers: CustodyItem[] = []
  if (blockFromTags.length > 0) {
    const { data: instDispRows, error: instDispErr } = await q(supabase)
      .from("material_dispatch")
      .select("items, to_location")
      .in("from_location", blockFromTags)
      .ilike("to_location", "INSTALLER:%")
      .neq("status", "cancelled")
    if (instDispErr) throw instDispErr
    issuedToInstallers = ((instDispRows ?? []) as Array<{ items?: unknown }>).flatMap((r) =>
      normalizeCustodyItems(r.items),
    )
  }

  const inbound = ((inRows ?? []) as Array<{ items?: unknown }>).flatMap((r) =>
    normalizeCustodyItems(r.items),
  )
  const outbound: CustodyItem[] = [
    ...outRows.map((r) => ({
      name: String(r.material_name ?? ""),
      qty: Number(r.qty ?? 0),
      unit: typeof r.unit === "string" ? r.unit : "Nos",
      serialNos: Array.isArray(r.serial_nos) ? r.serial_nos.map((s) => String(s)) : [],
    })),
    ...issuedToInstallers,
  ]

  return computeCustodyBalances(inbound, outbound)
}

/**
 * Pure V1 stock balance for an Installer (Hybrid mode):
 * - Credits: `material_dispatch` rows with `to_location = 'INSTALLER:<userId>'`
 * - Debits: materials/serials already saved in `installations` for that installer
 */
export async function getInstallerCustodyBalances(
  supabase: unknown,
  installerUserId: string,
): Promise<CustodyBalance[]> {
  const tag = installerToLocationTag(installerUserId)
  const { data: inRows, error: inErr } = await q(supabase)
    .from("material_dispatch")
    .select("items")
    .eq("to_location", tag)
    .neq("status", "cancelled")
  if (inErr) throw inErr

  const inbound = ((inRows ?? []) as Array<{ items?: unknown }>).flatMap((r) =>
    normalizeCustodyItems(r.items),
  )
  if (inbound.length === 0) return []

  // Debits: installations linked to this installer (either as engineer_id OR via assigned surveys)
  const { data: assignedSurveys } = await q(supabase)
    .from("surveys")
    .select("id")
    .eq("installer_id", installerUserId)
    .limit(5000)
  const assignedSurveyIds = ((assignedSurveys ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)

  const instQueries = [
    q(supabase).from("installations").select("id, materials").eq("engineer_id", installerUserId).limit(1000),
  ]
  if (assignedSurveyIds.length > 0) {
    instQueries.push(
      q(supabase).from("installations").select("id, materials").in("survey_id", assignedSurveyIds).limit(1000),
    )
  }
  const instResults = await Promise.all(instQueries)
  const seenInstIds = new Set<string>()
  const outbound: CustodyItem[] = []
  for (const res of instResults) {
    if (res.error) throw res.error
    for (const row of (res.data ?? []) as Array<{ id: string; materials?: unknown }>) {
      if (!row?.id || seenInstIds.has(row.id)) continue
      seenInstIds.add(row.id)
      const mats = Array.isArray(row.materials) ? (row.materials as Array<Record<string, unknown>>) : []
      for (const m of mats) {
        const name = String(m.name ?? "").trim()
        if (!name) continue
        const panelSerials = Array.isArray(m.panelSerials)
          ? m.panelSerials.map((s) => String(s ?? "").trim()).filter(Boolean)
          : []
        const singleSerial = String(m.serialNumber ?? "").trim()
        const serialNos = panelSerials.length > 0 ? panelSerials : singleSerial ? [singleSerial] : []
        const qty =
          serialNos.length > 0
            ? serialNos.length
            : Number(m.quantity ?? m.qty ?? 1) || 1
        outbound.push({
          name,
          qty,
          unit: typeof m.unit === "string" ? m.unit : "Nos",
          serialNos,
        })
      }
    }
  }

  return computeCustodyBalances(inbound, outbound)
}

/** Log movement into existing V1 `house_material_movement_events` table. */
export async function recordMovementEvent(
  supabase: unknown,
  ev: {
    deliveryId?: string | null
    eventType: string
    fromHouseholdId?: string | null
    toHouseholdId?: string | null
    materialName: string
    qty: number
    serialNos?: string[]
    notes?: string | null
    actorId?: string | null
  },
): Promise<void> {
  const { error } = await q(supabase).from("house_material_movement_events").insert({
    id: makeScopedId("HME"),
    delivery_id: ev.deliveryId ?? null,
    event_type: ev.eventType,
    from_household_id: ev.fromHouseholdId ?? null,
    to_household_id: ev.toHouseholdId ?? null,
    material_name: ev.materialName,
    serial_nos: ev.serialNos ?? [],
    qty: ev.qty,
    notes: ev.notes ?? null,
    actor_id: ev.actorId ?? null,
  })
  if (error) {
    console.warn("[movement_event] skipped:", error.message ?? error)
  }
}

export function httpStatusFromError(error: unknown): number {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error ?? "").toLowerCase()
  if (msg.includes("unauthorized")) return 401
  if (msg.includes("forbidden")) return 403
  if (
    msg.includes("missing") ||
    msg.includes("invalid") ||
    msg.includes("required") ||
    msg.includes("insufficient") ||
    msg.includes("not available") ||
    msg.includes("not been received") ||
    msg.includes("already")
  ) {
    return 400
  }
  return 500
}

export function messageFromError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === "object") {
    const e = error as { message?: unknown; details?: unknown; hint?: unknown }
    const parts = [e.message, e.details, e.hint].filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    if (parts.length > 0) return parts.join(" | ")
  }
  return "Unexpected error"
}
