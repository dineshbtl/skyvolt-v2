import { NextResponse } from "next/server"
import { z } from "zod"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import { makeScopedId, sectionToLocationTag } from "@/lib/server/location-scope"
import { validateDispatchInsertServer } from "@/lib/inventory/server-validate"
import {
  httpStatusFromError,
  messageFromError,
  recordMovementEvent,
} from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const DispatchItemSchema = z.object({
  name: z.string().min(1),
  qty: z.number().positive(),
  unit: z.string().max(40).optional(),
  serialNos: z.array(z.string().min(1)).optional(),
})

const DispatchToSectionSchema = z.object({
  fromWarehouseId: z.string().min(1),
  sectionId: z.string().min(1),
  dispatchDate: z.string().min(8).optional(),
  vehicleNo: z.string().max(40).optional(),
  driverName: z.string().max(120).optional(),
  driverMobile: z.string().max(20).optional(),
  vehicleType: z.string().max(40).optional(),
  notes: z.string().max(1000).optional(),
  items: z.array(DispatchItemSchema).min(1),
})

/**
 * Pure V1 Store Manager → Section outward dispatch.
 * Writes strictly into existing `material_dispatch` (`to_location = 'SECTION:<name>'`).
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "supervisor" || actor.role === "village_supervisor" || actor.role === "installer") {
      return NextResponse.json(
        { error: "Forbidden: only central store, manager, or admin can dispatch to sections." },
        { status: 403 },
      )
    }
    const body = DispatchToSectionSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })

    const sectionName = body.sectionId.trim()
    const normalizedItems = body.items.map((item) => {
      const serialNos = [...new Set((item.serialNos ?? []).map((s) => s.trim()).filter(Boolean))]
      return {
        name: item.name.trim(),
        qty: serialNos.length > 0 ? Math.max(item.qty, serialNos.length) : item.qty,
        unit: item.unit?.trim() || "Nos",
        serialNos,
      }
    })

    // Validate serials exist in the source central warehouse and are not already dispatched
    await validateDispatchInsertServer(supabase, {
      fromWarehouseId: body.fromWarehouseId,
      items: normalizedItems,
    })

    const id = makeScopedId("DC-SEC")
    const dispatchDate = body.dispatchDate ?? new Date().toISOString().slice(0, 10)

    const { data: saved, error: insErr } = await q(supabase)
      .from("material_dispatch")
      .insert({
        id,
        dc_number: id,
        from_warehouse_id: body.fromWarehouseId,
        from_location: body.fromWarehouseId,
        to_location: sectionToLocationTag(sectionName),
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
        eventType: "dispatch_to_section",
        fromHouseholdId: body.fromWarehouseId,
        toHouseholdId: sectionToLocationTag(sectionName),
        materialName: item.name,
        qty: item.qty,
        serialNos: item.serialNos,
        notes: body.notes?.trim() || `DC ${id} dispatched to section ${sectionName}`,
        actorId: actor.userId,
      })
    }

    return NextResponse.json({ ok: true, dispatch: saved }, { status: 201 })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
