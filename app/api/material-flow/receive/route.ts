import { NextResponse } from "next/server"
import { z } from "zod"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import {
  makeScopedId,
  parseSectionTag,
  parseVillageBlockTag,
  parseVillageSupTag,
  resolveActorScope,
} from "@/lib/server/location-scope"
import { normalizeCustodyItems } from "@/lib/server/material-custody"
import {
  getVillageNamesForSupervisor,
  httpStatusFromError,
  messageFromError,
  recordMovementEvent,
} from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const ReceiveSchema = z.object({
  dispatchId: z.string().min(1),
  shortageNotes: z.string().max(1000).optional(),
})

/**
 * Pure V1 receipt confirmation — updates existing `material_dispatch.status = 'received'`
 * and inserts into existing `material_receipt` (NO extra tables/columns).
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.edit", "warehouse.create"])
    if (actor.role === "store_manager" || actor.role === "installer") {
      return NextResponse.json(
        { error: "Forbidden: only assigned section supervisors, coordinators, managers, or admins can confirm receipt." },
        { status: 403 },
      )
    }
    const body = ReceiveSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    const { data: dispatch, error: dispErr } = await q(supabase)
      .from("material_dispatch")
      .select("*")
      .eq("id", body.dispatchId)
      .maybeSingle()
    if (dispErr) throw dispErr
    if (!dispatch) {
      return NextResponse.json({ error: "Dispatch not found." }, { status: 404 })
    }

    const row = dispatch as {
      id: string
      from_location?: string | null
      to_location?: string | null
      status: string
      items: unknown
    }

    if (row.status === "received") {
      return NextResponse.json({ error: "This dispatch is already marked as received." }, { status: 400 })
    }

    const toSec = parseSectionTag(row.to_location)
    const fromSec = parseSectionTag(row.from_location)
    const toVs = parseVillageSupTag(row.to_location)
    const toVillage = parseVillageBlockTag(row.to_location)

    if (toSec) {
      if (actor.role === "village_supervisor") {
        return NextResponse.json(
          { error: "Forbidden: only the assigned Section Supervisor can receive a section dispatch." },
          { status: 403 },
        )
      }
      if (scope.mode === "sections" && !scope.sectionNames.includes(toSec)) {
        return NextResponse.json(
          { error: "Forbidden: this dispatch belongs to a different section." },
          { status: 403 },
        )
      }
    } else if (toVillage) {
      if (actor.role === "village_supervisor") {
        const myVillages = await getVillageNamesForSupervisor(supabase, actor.userId)
        const myLower = new Set(myVillages.map((v) => v.trim().toLowerCase()))
        if (!myLower.has(toVillage.trim().toLowerCase())) {
          return NextResponse.json(
            { error: `Forbidden: village block "${toVillage}" is not assigned to you.` },
            { status: 403 },
          )
        }
      }
      if (scope.mode === "sections" && fromSec && !scope.sectionNames.includes(fromSec)) {
        return NextResponse.json(
          { error: "Forbidden: this dispatch belongs to a different section." },
          { status: 403 },
        )
      }
    } else if (toVs) {
      if (actor.role === "village_supervisor" && toVs !== actor.userId) {
        return NextResponse.json(
          { error: "Forbidden: this dispatch was sent to a different village supervisor." },
          { status: 403 },
        )
      }
      if (scope.mode === "sections" && fromSec && !scope.sectionNames.includes(fromSec)) {
        return NextResponse.json(
          { error: "Forbidden: this dispatch belongs to a different section." },
          { status: 403 },
        )
      }
    }

    const { data: updated, error: updErr } = await q(supabase)
      .from("material_dispatch")
      .update({ status: "received" })
      .eq("id", row.id)
      .select()
      .single()
    if (updErr) throw updErr

    await q(supabase).from("material_receipt").insert({
      id: makeScopedId("RCP"),
      dispatch_id: row.id,
      received_by: actor.userId,
      received_date: new Date().toISOString().slice(0, 10),
      receipt_status: body.shortageNotes?.trim() ? "partial" : "received",
      items_received: row.items ?? [],
      shortage_notes: body.shortageNotes?.trim() || null,
    })

    const items = normalizeCustodyItems(row.items)
    for (const item of items) {
      await recordMovementEvent(supabase, {
        eventType: toSec ? "received_by_section" : "received_by_village",
        fromHouseholdId: row.from_location ?? null,
        toHouseholdId: row.to_location ?? null,
        materialName: item.name,
        qty: item.qty,
        serialNos: item.serialNos,
        notes: body.shortageNotes?.trim() || `Confirmed receipt of ${row.id}`,
        actorId: actor.userId,
      })
    }

    return NextResponse.json({ ok: true, dispatch: updated })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
