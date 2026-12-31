import { NextResponse } from "next/server"
import { z } from "zod"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import {
  makeScopedId,
  resolveActorScope,
  sectionToLocationTag,
  villageSupToLocationTag,
} from "@/lib/server/location-scope"
import { assertItemsWithinBalance } from "@/lib/server/material-custody"
import {
  getSectionCustodyBalances,
  getVillageSupervisorCustodyBalances,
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

const MapToLocationSchema = z.object({
  locationId: z.string().min(1),
  sectionName: z.string().min(1).optional(),
  villageSupervisorId: z.string().min(1).optional(),
  notes: z.string().max(1000).optional(),
  items: z.array(ItemSchema).min(1),
})

/**
 * Pure V1 Site material mapping (supports Section Supervisor manual mapping AND legacy Village Supervisor mapping).
 * Writes strictly into existing `house_material_delivery` (`to_household_id = survey.id`)
 * and `house_material_movement_events`.
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "store_manager" || actor.role === "installer") {
      return NextResponse.json(
        { error: "Forbidden: only supervisors, coordinators, managers, or admins can map material to sites." },
        { status: 403 },
      )
    }
    const body = MapToLocationSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })

    const { data: survey, error: srvErr } = await q(supabase)
      .from("surveys")
      .select("id, service_no, beneficiary_name, site_location, site_details")
      .eq("id", body.locationId)
      .maybeSingle()
    if (srvErr) throw srvErr
    if (!survey) {
      return NextResponse.json({ error: "Survey/site not found." }, { status: 404 })
    }

    const srv = survey as {
      id: string
      service_no: string
      beneficiary_name: string
      site_location?: { section?: string | null } | null
      site_details?: { villageSupervisorId?: string | null } | null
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

    // Section Supervisor manual mapping (or admin/manager passing sectionName)
    const useSectionFlow =
      actor.role === "supervisor" ||
      (Boolean(body.sectionName) && actor.role !== "village_supervisor")

    let fromEntityType: "section_supervisor" | "village_supervisor" = "village_supervisor"
    let fromEntityId = ""
    let fromHouseholdTag = ""
    let eventType = "mapped_to_location"
    let defaultNote = `Mapped to ${srv.beneficiary_name} (${srv.service_no})`

    if (useSectionFlow) {
      const scope = await resolveActorScope(supabase, actor)
      const surveySection = String(srv.site_location?.section ?? "").trim()
      const sectionName = (body.sectionName ?? surveySection).trim()
      if (!sectionName) {
        return NextResponse.json(
          { error: "This survey/site has no section assigned." },
          { status: 400 },
        )
      }
      if (surveySection && surveySection !== sectionName) {
        return NextResponse.json(
          { error: `Selected site belongs to section "${surveySection}", not "${sectionName}".` },
          { status: 400 },
        )
      }
      if (scope.mode === "sections" && !scope.sectionNames.includes(sectionName)) {
        return NextResponse.json(
          { error: `Forbidden: you are not assigned to section "${sectionName}".` },
          { status: 403 },
        )
      }

      const balances = await getSectionCustodyBalances(supabase, sectionName)
      assertItemsWithinBalance(normalizedItems, balances, `section "${sectionName}"`)

      fromEntityType = "section_supervisor"
      fromEntityId = actor.userId
      fromHouseholdTag = sectionToLocationTag(sectionName)
      eventType = "allocated_to_site"
      defaultNote = `Manually mapped from section "${sectionName}" to ${srv.beneficiary_name} (${srv.service_no})`
    } else {
      const assignedVs = srv.site_details?.villageSupervisorId ?? null
      if (actor.role === "village_supervisor" && assignedVs !== actor.userId) {
        return NextResponse.json(
          { error: "Forbidden: this survey/site is not assigned to you." },
          { status: 403 },
        )
      }

      const vsId =
        actor.role === "village_supervisor"
          ? actor.userId
          : body.villageSupervisorId ?? assignedVs
      if (!vsId) {
        return NextResponse.json(
          { error: "No village supervisor is assigned to this survey/site." },
          { status: 400 },
        )
      }

      const balances = await getVillageSupervisorCustodyBalances(supabase, vsId)
      assertItemsWithinBalance(normalizedItems, balances, `village supervisor ${vsId}`)

      fromEntityType = "village_supervisor"
      fromEntityId = vsId
      fromHouseholdTag = villageSupToLocationTag(vsId)
    }

    // Prevent double-mapping a serial number to two active households
    const requestedSerials = normalizedItems.flatMap((i) => i.serialNos ?? [])
    if (requestedSerials.length > 0) {
      const { data: existingDeliveries } = await q(supabase)
        .from("house_material_delivery")
        .select("to_household_id, serial_nos, status")
        .neq("status", "returned")
      const taken = new Map<string, string>()
      for (const row of (existingDeliveries ?? []) as Array<{ to_household_id?: string; serial_nos?: string[] }>) {
        for (const s of row.serial_nos ?? []) {
          taken.set(String(s).trim().toLowerCase(), String(row.to_household_id ?? "another site"))
        }
      }
      for (const s of requestedSerials) {
        const hit = taken.get(s.toLowerCase())
        if (hit) {
          throw new Error(`Serial number "${s}" is already mapped to ${hit}.`)
        }
      }
    }

    const createdRows: Array<Record<string, unknown>> = []
    for (const item of normalizedItems) {
      const deliveryId = makeScopedId("HDL")
      const { data: saved, error: insErr } = await q(supabase)
        .from("house_material_delivery")
        .insert({
          id: deliveryId,
          from_entity_type: fromEntityType,
          from_entity_id: fromEntityId,
          to_household_id: srv.id,
          material_name: item.name,
          qty: item.qty,
          unit: item.unit,
          serial_nos: item.serialNos,
          status: "allocated",
          delivered_by: actor.userId,
          notes: body.notes?.trim() || defaultNote,
        })
        .select()
        .single()
      if (insErr) throw insErr
      createdRows.push(saved as Record<string, unknown>)

      await recordMovementEvent(supabase, {
        deliveryId,
        eventType,
        fromHouseholdId: fromHouseholdTag,
        toHouseholdId: srv.id,
        materialName: item.name,
        qty: item.qty,
        serialNos: item.serialNos,
        notes: body.notes?.trim() || defaultNote,
        actorId: actor.userId,
      })
    }

    return NextResponse.json({ ok: true, deliveries: createdRows }, { status: 201 })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
