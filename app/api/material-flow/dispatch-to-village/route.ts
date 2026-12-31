import { NextResponse } from "next/server"
import { z } from "zod"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import {
  makeScopedId,
  resolveActorScope,
  sectionToLocationTag,
  villageBlockToLocationTag,
} from "@/lib/server/location-scope"
import { assertItemsWithinBalance } from "@/lib/server/material-custody"
import {
  getSectionCustodyBalances,
  httpStatusFromError,
  messageFromError,
  recordMovementEvent,
} from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const ItemSchema = z.object({
  name: z.string().min(1),
  qty: z.number().positive(),
  unit: z.string().max(40).optional(),
  serialNos: z.array(z.string().min(1)).optional(),
})

const DispatchToVillageSchema = z.object({
  sectionId: z.string().min(1),
  toVillageBlock: z.string().min(1),
  dcNumber: z.string().max(60).optional(),
  dispatchDate: z.string().min(8).optional(),
  vehicleNo: z.string().max(40).optional(),
  driverName: z.string().max(120).optional(),
  driverMobile: z.string().max(20).optional(),
  vehicleType: z.string().max(40).optional(),
  notes: z.string().max(1000).optional(),
  items: z.array(ItemSchema).min(1),
})

/**
 * Pure V1 Section Supervisor → Village Block outward dispatch.
 * Keyed by `to_location = 'VILLAGE:<villageName>'` (NOT by user email/login),
 * so reassigning a Village Supervisor automatically transfers block ownership.
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "village_supervisor" || actor.role === "installer") {
      return NextResponse.json(
        { error: "Forbidden: only section supervisors, managers, or admins can dispatch to village blocks." },
        { status: 403 },
      )
    }
    const body = DispatchToVillageSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    const sectionName = body.sectionId.trim()
    const villageName = body.toVillageBlock.trim()
    if (scope.mode === "sections" && !scope.sectionNames.includes(sectionName)) {
      return NextResponse.json(
        { error: "Forbidden: you can only dispatch material from your assigned section(s)." },
        { status: 403 },
      )
    }

    // Ensure the target is an actual created block in this section (not a raw village name)
    const { data: blockMatch, error: blkErr } = await q(supabase)
      .from("surveys")
      .select("id")
      .eq("site_location->>section", sectionName)
      .eq("site_details->>villageBlock", villageName)
      .limit(1)
    if (blkErr) throw blkErr
    if (!blockMatch || blockMatch.length === 0) {
      return NextResponse.json(
        { error: `Block "${villageName}" does not exist in section "${sectionName}". Create the block in Assignments → Village Blocks first.` },
        { status: 400 },
      )
    }

    const normalizedItems = body.items.map((item) => {
      const serialNos = [...new Set((item.serialNos ?? []).map((s) => s.trim()).filter(Boolean))]
      return {
        name: item.name.trim(),
        qty: serialNos.length > 0 ? Math.max(item.qty, serialNos.length) : item.qty,
        unit: item.unit?.trim() || "Nos",
        serialNos,
      }
    })

    // Strictly verify section has received these exact quantities & serials
    const balances = await getSectionCustodyBalances(supabase, sectionName)
    assertItemsWithinBalance(normalizedItems, balances, `section ${sectionName}`)

    const id = body.dcNumber?.trim() || makeScopedId("DC-VIL")
    const dispatchDate = body.dispatchDate ?? new Date().toISOString().slice(0, 10)

    const { data: saved, error: insErr } = await q(supabase)
      .from("material_dispatch")
      .insert({
        id,
        dc_number: id,
        from_location: sectionToLocationTag(sectionName),
        to_location: villageBlockToLocationTag(villageName),
        dispatch_date: dispatchDate,
        vehicle_no: body.vehicleNo?.trim() || null,
        driver_name: body.driverName?.trim() || null,
        driver_mobile: body.driverMobile?.trim() || null,
        vehicle_type: body.vehicleType?.trim() || null,
        dispatched_by: actor.userId,
        items: normalizedItems,
        notes: body.notes?.trim() || null,
        status: "dispatched",
      })
      .select()
      .single()
    if (insErr) throw insErr

    for (const item of normalizedItems) {
      await recordMovementEvent(supabase, {
        eventType: "dispatch_to_village",
        fromHouseholdId: sectionToLocationTag(sectionName),
        toHouseholdId: villageBlockToLocationTag(villageName),
        materialName: item.name,
        qty: item.qty,
        serialNos: item.serialNos,
        notes: body.notes?.trim() || `DC ${id} dispatched to village block ${villageName}`,
        actorId: actor.userId,
      })
    }

    return NextResponse.json({ ok: true, dispatch: saved }, { status: 201 })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
