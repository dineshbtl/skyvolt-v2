import { NextResponse } from "next/server"
import { z } from "zod"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import {
  installerToLocationTag,
  makeScopedId,
  villageBlockToLocationTag,
} from "@/lib/server/location-scope"
import { assertItemsWithinBalance } from "@/lib/server/material-custody"
import {
  getVillageNamesForSupervisor,
  getVillageSupervisorCustodyBalances,
  httpStatusFromError,
  messageFromError,
  recordMovementEvent,
} from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const BodySchema = z.object({
  installerId: z.string().min(1),
  blockName: z.string().optional(),
  vehicleNo: z.string().optional(),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        name: z.string().min(1),
        qty: z.number().positive(),
        unit: z.string().optional(),
        serialNos: z.array(z.string()).optional(),
      }),
    )
    .min(1),
})

/**
 * Hybrid mode (Pure V1): Coordinator (`village_supervisor`) issues stock from their
 * received block balance directly to an `installer` using `material_dispatch`
 * (`from_location = 'VILLAGE:<block>'`, `to_location = 'INSTALLER:<userId>'`).
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "installer" || actor.role === "store_manager") {
      return NextResponse.json(
        { error: "Forbidden: only coordinators, supervisors, managers, or admins can issue stock to installers." },
        { status: 403 },
      )
    }
    const body = BodySchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })

    // Verify target user is an installer
    const { data: installerProf } = await q(supabase)
      .from("profiles")
      .select("id, name, role")
      .eq("id", body.installerId)
      .maybeSingle()
    const inst = installerProf as { id?: string; name?: string; role?: string } | null
    if (!inst || inst.role !== "installer") {
      return NextResponse.json(
        { error: "Target user must have role 'installer'." },
        { status: 400 },
      )
    }

    // Resolve source block name (first block belonging to coordinator if not explicitly sent)
    let sourceBlock = (body.blockName ?? "").trim()
    if (!sourceBlock && actor.role === "village_supervisor") {
      const { data: srvRows } = await q(supabase)
        .from("surveys")
        .select("site_details")
        .eq("site_details->>villageSupervisorId", actor.userId)
        .limit(50)
      for (const r of (srvRows ?? []) as Array<{ site_details?: { villageBlock?: string | null } | null }>) {
        const b = String(r.site_details?.villageBlock ?? "").trim()
        if (b) {
          sourceBlock = b
          break
        }
      }
      if (!sourceBlock) {
        const names = await getVillageNamesForSupervisor(supabase, actor.userId)
        sourceBlock = names[0] ?? actor.userId
      }
    } else if (!sourceBlock) {
      sourceBlock = "Coordinator"
    }

    const normalizedItems = body.items.map((it) => ({
      name: it.name.trim(),
      qty: Number(it.qty),
      unit: it.unit?.trim() || "Nos",
      serialNos: [...new Set((it.serialNos ?? []).map((s) => s.trim()).filter(Boolean))],
    }))

    // Enforce balance conservation against coordinator's received block stock
    if (actor.role === "village_supervisor") {
      const balances = await getVillageSupervisorCustodyBalances(supabase, actor.userId)
      assertItemsWithinBalance(normalizedItems, balances, `block "${sourceBlock}"`)
    }

    // Generate next DC number (check both id and dc_number to prevent 409 collisions)
    const { data: existingDcs } = await q(supabase)
      .from("material_dispatch")
      .select("id, dc_number")
    let maxDc = 0
    for (const r of (existingDcs ?? []) as Array<{ id?: string | null; dc_number?: string | null }>) {
      for (const candidate of [r.id, r.dc_number]) {
        const m = /^DC-(\d+)$/i.exec(String(candidate ?? "").trim())
        if (m) maxDc = Math.max(maxDc, Number.parseInt(m[1], 10))
      }
    }
    const dcNumber = `DC-${String(maxDc + 1).padStart(3, "0")}`
    const id = dcNumber
    const today = new Date().toISOString().split("T")[0]

    const { data: inserted, error: insErr } = await q(supabase)
      .from("material_dispatch")
      .insert({
        id,
        dc_number: dcNumber,
        dispatch_date: today,
        from_location: villageBlockToLocationTag(sourceBlock),
        to_location: installerToLocationTag(body.installerId),
        vehicle_no: body.vehicleNo?.trim() || null,
        dispatched_by: actor.userId,
        items: normalizedItems,
        notes: body.notes?.trim() || `Issued to installer ${inst.name ?? body.installerId}`,
        status: "received",
      })
      .select()
      .single()
    if (insErr) throw insErr

    for (const item of normalizedItems) {
      await recordMovementEvent(supabase, {
        eventType: "issued_to_installer",
        fromHouseholdId: villageBlockToLocationTag(sourceBlock),
        toHouseholdId: installerToLocationTag(body.installerId),
        materialName: item.name,
        qty: item.qty,
        serialNos: item.serialNos,
        notes: `Issued via ${dcNumber} to ${inst.name ?? body.installerId}`,
        actorId: actor.userId,
      })
    }

    return NextResponse.json({ dispatch: { id: inserted.id, dcNumber } })
  } catch (error) {
    return NextResponse.json(
      { error: messageFromError(error) },
      { status: httpStatusFromError(error) },
    )
  }
}
