import { NextResponse } from "next/server"
import { z } from "zod"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import { makeScopedId, resolveActorScope, sectionToLocationTag } from "@/lib/server/location-scope"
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

function norm(s: string): string {
  return s.trim().toLowerCase()
}

type SiteCheckResult = {
  survey: {
    id: string
    service_no?: string | null
    beneficiary_name?: string | null
    site_location?: { section?: string | null; village?: string | null } | null
    latest_installation_status?: string | null
  }
  sectionName: string
  installationCompleted: boolean
  installationStatus: string | null
}

async function loadSiteAndCheckCompletion(
  supabase: unknown,
  locationId: string,
): Promise<SiteCheckResult | null> {
  const [srvRes, instRes, delivRes] = await Promise.all([
    q(supabase)
      .from("surveys")
      .select("id, service_no, beneficiary_name, site_location, latest_installation_status")
      .eq("id", locationId)
      .maybeSingle(),
    q(supabase)
      .from("installations")
      .select("id, status")
      .eq("survey_id", locationId)
      .order("created_at", { ascending: false })
      .limit(10),
    q(supabase)
      .from("house_material_delivery")
      .select("id, status")
      .eq("to_household_id", locationId)
      .eq("status", "installed")
      .limit(1),
  ])

  if (srvRes.error) throw srvRes.error
  if (!srvRes.data) return null

  const survey = srvRes.data as SiteCheckResult["survey"]
  const sectionName = String(survey.site_location?.section ?? "").trim()
  const instRows = (instRes.data ?? []) as Array<{ id: string; status?: string | null }>
  const hasCompletedInst = instRows.some((r) => norm(String(r.status ?? "")) === "completed")
  const hasInstalledDelivery = ((delivRes.data ?? []) as Array<{ id: string }>).length > 0
  const surveyCompleted = norm(String(survey.latest_installation_status ?? "")) === "completed"

  const latestInstStatus =
    instRows[0]?.status ?? survey.latest_installation_status ?? (hasInstalledDelivery ? "completed" : null)

  return {
    survey,
    sectionName,
    installationCompleted: hasCompletedInst || hasInstalledDelivery || surveyCompleted,
    installationStatus: latestInstStatus ? String(latestInstStatus) : null,
  }
}

async function assertSerialsNotMappedElsewhere(
  supabase: unknown,
  serials: string[],
  excludeDeliveryId?: string,
): Promise<void> {
  if (serials.length === 0) return
  const { data: existingDeliveries, error } = await q(supabase)
    .from("house_material_delivery")
    .select("id, to_household_id, serial_nos, status")
    .neq("status", "returned")
  if (error) throw error

  const taken = new Map<string, string>()
  for (const row of (existingDeliveries ?? []) as Array<{
    id?: string
    to_household_id?: string
    serial_nos?: string[] | null
  }>) {
    if (excludeDeliveryId && row.id === excludeDeliveryId) continue
    for (const s of row.serial_nos ?? []) {
      const k = norm(String(s))
      if (k) taken.set(k, String(row.to_household_id ?? "another site"))
    }
  }

  for (const s of serials) {
    const hit = taken.get(norm(s))
    if (hit) {
      throw new Error(`Serial number "${s}" is already mapped to ${hit}.`)
    }
  }
}

function lockConflictResponse() {
  return NextResponse.json(
    {
      error:
        "Installation is already completed for this site. Material allocations are locked and cannot be edited or removed.",
    },
    { status: 409 },
  )
}

const AddItemSchema = z.object({
  name: z.string().min(1),
  qty: z.number().positive(),
  unit: z.string().max(40).optional(),
  serialNos: z.array(z.string().min(1)).optional(),
})

const PostSchema = z.object({
  locationId: z.string().min(1),
  notes: z.string().max(1000).optional(),
  items: z.array(AddItemSchema).min(1),
})

/**
 * POST /api/material-flow/site-allocations
 * Add more materials (or increase quantities / add serials) to an existing site
 * as long as its installation is NOT completed.
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "village_supervisor" || actor.role === "installer" || actor.role === "store_manager") {
      return NextResponse.json(
        { error: "Forbidden: only section supervisors, managers, or admins can modify site allocations." },
        { status: 403 },
      )
    }
    const body = PostSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    const site = await loadSiteAndCheckCompletion(supabase, body.locationId)
    if (!site) {
      return NextResponse.json({ error: "Site not found." }, { status: 404 })
    }
    if (!site.sectionName) {
      return NextResponse.json({ error: "This site has no section assigned." }, { status: 400 })
    }
    if (scope.mode === "sections" && !scope.sectionNames.includes(site.sectionName)) {
      return NextResponse.json(
        { error: `Forbidden: you are not assigned to section "${site.sectionName}".` },
        { status: 403 },
      )
    }
    if (site.installationCompleted) {
      return lockConflictResponse()
    }

    const normalizedItems = body.items.map((item) => {
      const serialNos = [...new Set((item.serialNos ?? []).map((s) => s.trim()).filter(Boolean))]
      return {
        name: item.name.trim(),
        qty: serialNos.length > 0 ? serialNos.length : item.qty,
        unit: item.unit?.trim() || "Nos",
        serialNos,
      }
    })

    const balances = await getSectionCustodyBalances(supabase, site.sectionName)
    assertItemsWithinBalance(normalizedItems, balances, `section "${site.sectionName}"`)

    const requestedSerials = normalizedItems.flatMap((i) => i.serialNos)
    await assertSerialsNotMappedElsewhere(supabase, requestedSerials)

    // Load active delivery rows for this site so we merge into matching material lines cleanly
    const { data: existingRows, error: exErr } = await q(supabase)
      .from("house_material_delivery")
      .select("id, material_name, qty, unit, serial_nos, status")
      .eq("to_household_id", site.survey.id)
      .neq("status", "returned")
    if (exErr) throw exErr

    const activeByMat = new Map<
      string,
      { id: string; material_name: string; qty: number; unit: string; serial_nos: string[] }
    >()
    for (const r of (existingRows ?? []) as Array<{
      id: string
      material_name: string
      qty: number
      unit?: string | null
      serial_nos?: string[] | null
    }>) {
      activeByMat.set(norm(r.material_name), {
        id: r.id,
        material_name: r.material_name,
        qty: Number(r.qty ?? 0),
        unit: r.unit ? String(r.unit) : "Nos",
        serial_nos: Array.isArray(r.serial_nos) ? r.serial_nos.map((s) => String(s).trim()).filter(Boolean) : [],
      })
    }

    const fromTag = sectionToLocationTag(site.sectionName)
    for (const item of normalizedItems) {
      const matchBal = balances.find((b) => norm(b.materialName) === norm(item.name))
      const canonicalName = matchBal?.materialName ?? item.name
      const canonicalUnit = matchBal?.unit ?? item.unit
      const existing = activeByMat.get(norm(canonicalName))

      if (existing && (existing.serial_nos.length > 0) === (item.serialNos.length > 0)) {
        const mergedSerials =
          item.serialNos.length > 0
            ? [...new Set([...existing.serial_nos, ...item.serialNos])]
            : []
        const nextQty =
          mergedSerials.length > 0 ? mergedSerials.length : existing.qty + item.qty
        const { error: updErr } = await q(supabase)
          .from("house_material_delivery")
          .update({ qty: nextQty, serial_nos: mergedSerials })
          .eq("id", existing.id)
        if (updErr) throw updErr

        await recordMovementEvent(supabase, {
          deliveryId: existing.id,
          eventType: "allocated_to_site",
          fromHouseholdId: fromTag,
          toHouseholdId: site.survey.id,
          materialName: existing.material_name,
          qty: item.qty,
          serialNos: item.serialNos,
          notes: body.notes?.trim() || `Added more material to site (${existing.qty} → ${nextQty})`,
          actorId: actor.userId,
        })
      } else {
        const deliveryId = makeScopedId("HDL")
        const { error: insErr } = await q(supabase).from("house_material_delivery").insert({
          id: deliveryId,
          from_entity_type: "section_supervisor",
          from_entity_id: actor.userId,
          to_household_id: site.survey.id,
          material_name: canonicalName,
          qty: item.qty,
          unit: canonicalUnit,
          serial_nos: item.serialNos,
          status: "allocated",
          delivered_by: actor.userId,
          notes:
            body.notes?.trim() ||
            `Added from section "${site.sectionName}" to ${site.survey.beneficiary_name ?? site.survey.id}`,
        })
        if (insErr) throw insErr

        await recordMovementEvent(supabase, {
          deliveryId,
          eventType: "allocated_to_site",
          fromHouseholdId: fromTag,
          toHouseholdId: site.survey.id,
          materialName: canonicalName,
          qty: item.qty,
          serialNos: item.serialNos,
          notes: body.notes?.trim() || `Added from section "${site.sectionName}"`,
          actorId: actor.userId,
        })
      }
    }

    const updatedBalances = await getSectionCustodyBalances(supabase, site.sectionName)
    return NextResponse.json({ ok: true, balances: updatedBalances })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}

const PatchSchema = z.object({
  deliveryId: z.string().min(1),
  qty: z.number().positive().optional(),
  serialNos: z.array(z.string().min(1)).optional(),
  notes: z.string().max(1000).optional(),
})

/**
 * PATCH /api/material-flow/site-allocations
 * Increase/decrease quantity or add/remove serial numbers on an existing allocation row.
 * Any decrease or removed serial automatically returns to section available stock.
 */
export async function PATCH(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "village_supervisor" || actor.role === "installer" || actor.role === "store_manager") {
      return NextResponse.json(
        { error: "Forbidden: only section supervisors, managers, or admins can modify site allocations." },
        { status: 403 },
      )
    }
    const body = PatchSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    const { data: row, error: fetchErr } = await q(supabase)
      .from("house_material_delivery")
      .select("id, to_household_id, material_name, qty, unit, serial_nos, status, notes")
      .eq("id", body.deliveryId)
      .maybeSingle()
    if (fetchErr) throw fetchErr
    if (!row) {
      return NextResponse.json({ error: "Allocation record not found." }, { status: 404 })
    }

    const deliv = row as {
      id: string
      to_household_id: string
      material_name: string
      qty: number
      unit?: string | null
      serial_nos?: string[] | null
      status: string
    }

    if (deliv.status === "returned") {
      return NextResponse.json({ error: "This allocation was already removed and returned to stock." }, { status: 400 })
    }
    if (deliv.status === "installed") {
      return lockConflictResponse()
    }

    const site = await loadSiteAndCheckCompletion(supabase, deliv.to_household_id)
    if (!site) {
      return NextResponse.json({ error: "Site not found." }, { status: 404 })
    }
    if (scope.mode === "sections" && !scope.sectionNames.includes(site.sectionName)) {
      return NextResponse.json(
        { error: `Forbidden: you are not assigned to section "${site.sectionName}".` },
        { status: 403 },
      )
    }
    if (site.installationCompleted) {
      return lockConflictResponse()
    }

    const oldSerials = Array.isArray(deliv.serial_nos)
      ? deliv.serial_nos.map((s) => String(s).trim()).filter(Boolean)
      : []
    const oldQty = Number(deliv.qty ?? 0)
    const isSerialized = oldSerials.length > 0 || (body.serialNos !== undefined && body.serialNos.length > 0)

    const balances = await getSectionCustodyBalances(supabase, site.sectionName)
    const bal = balances.find((b) => norm(b.materialName) === norm(deliv.material_name))
    const fromTag = sectionToLocationTag(site.sectionName)

    if (isSerialized && body.serialNos !== undefined) {
      const newSerials = [...new Set(body.serialNos.map((s) => s.trim()).filter(Boolean))]
      if (newSerials.length === 0) {
        return NextResponse.json(
          { error: "At least 1 serial number is required. Use Remove to return all units to stock." },
          { status: 400 },
        )
      }

      const oldSet = new Set(oldSerials.map(norm))
      const newSet = new Set(newSerials.map(norm))
      const addedSerials = newSerials.filter((s) => !oldSet.has(norm(s)))
      const removedSerials = oldSerials.filter((s) => !newSet.has(norm(s)))

      if (addedSerials.length > 0) {
        const availSet = new Set((bal?.availableSerials ?? []).map(norm))
        for (const sn of addedSerials) {
          if (!availSet.has(norm(sn))) {
            return NextResponse.json(
              {
                error: `Serial "${sn}" is not available in section "${site.sectionName}" stock.`,
              },
              { status: 400 },
            )
          }
        }
        await assertSerialsNotMappedElsewhere(supabase, addedSerials, deliv.id)
      }

      const { error: updErr } = await q(supabase)
        .from("house_material_delivery")
        .update({ qty: newSerials.length, serial_nos: newSerials })
        .eq("id", deliv.id)
      if (updErr) throw updErr

      if (addedSerials.length > 0) {
        await recordMovementEvent(supabase, {
          deliveryId: deliv.id,
          eventType: "allocated_to_site",
          fromHouseholdId: fromTag,
          toHouseholdId: site.survey.id,
          materialName: deliv.material_name,
          qty: addedSerials.length,
          serialNos: addedSerials,
          notes: body.notes?.trim() || "Added serial(s) to site allocation",
          actorId: actor.userId,
        })
      }
      if (removedSerials.length > 0) {
        await recordMovementEvent(supabase, {
          deliveryId: deliv.id,
          eventType: "returned_to_section_stock",
          fromHouseholdId: site.survey.id,
          toHouseholdId: fromTag,
          materialName: deliv.material_name,
          qty: removedSerials.length,
          serialNos: removedSerials,
          notes: body.notes?.trim() || "Removed serial(s) from site — returned to available section stock",
          actorId: actor.userId,
        })
      }
    } else if (body.qty !== undefined) {
      if (isSerialized) {
        return NextResponse.json(
          { error: "For serialized materials, add or remove serial numbers directly." },
          { status: 400 },
        )
      }
      const newQty = Number(body.qty)
      const delta = newQty - oldQty
      if (delta === 0) {
        return NextResponse.json({ ok: true, balances })
      }
      if (delta > 0) {
        const available = bal?.availableQty ?? 0
        if (delta > available) {
          return NextResponse.json(
            {
              error: `Insufficient "${deliv.material_name}" stock in section "${site.sectionName}" (need +${delta}, available ${available} ${bal?.unit ?? deliv.unit ?? "Nos"}).`,
            },
            { status: 400 },
          )
        }
      }

      const { error: updErr } = await q(supabase)
        .from("house_material_delivery")
        .update({ qty: newQty })
        .eq("id", deliv.id)
      if (updErr) throw updErr

      await recordMovementEvent(supabase, {
        deliveryId: deliv.id,
        eventType: delta > 0 ? "allocated_to_site" : "returned_to_section_stock",
        fromHouseholdId: delta > 0 ? fromTag : site.survey.id,
        toHouseholdId: delta > 0 ? site.survey.id : fromTag,
        materialName: deliv.material_name,
        qty: Math.abs(delta),
        serialNos: [],
        notes:
          body.notes?.trim() ||
          (delta > 0
            ? `Increased site allocation (${oldQty} → ${newQty})`
            : `Decreased site allocation (${oldQty} → ${newQty}) — returned ${Math.abs(delta)} to available section stock`),
        actorId: actor.userId,
      })
    } else {
      return NextResponse.json({ error: "Provide qty or serialNos to update." }, { status: 400 })
    }

    const updatedBalances = await getSectionCustodyBalances(supabase, site.sectionName)
    return NextResponse.json({ ok: true, balances: updatedBalances })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}

/**
 * DELETE /api/material-flow/site-allocations?deliveryId=HDL-...
 * Marks an allocation row as `returned` (preserves audit trail) so its quantity
 * and serial numbers are immediately restored to section available stock.
 */
export async function DELETE(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "village_supervisor" || actor.role === "installer" || actor.role === "store_manager") {
      return NextResponse.json(
        { error: "Forbidden: only section supervisors, managers, or admins can modify site allocations." },
        { status: 403 },
      )
    }
    const url = new URL(request.url)
    let deliveryId = (url.searchParams.get("deliveryId") ?? "").trim()
    if (!deliveryId) {
      try {
        const json = (await request.json()) as { deliveryId?: string }
        deliveryId = String(json.deliveryId ?? "").trim()
      } catch {
        // ignore empty body
      }
    }
    if (!deliveryId) {
      return NextResponse.json({ error: "Missing deliveryId" }, { status: 400 })
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)

    const { data: row, error: fetchErr } = await q(supabase)
      .from("house_material_delivery")
      .select("id, to_household_id, material_name, qty, unit, serial_nos, status, notes")
      .eq("id", deliveryId)
      .maybeSingle()
    if (fetchErr) throw fetchErr
    if (!row) {
      return NextResponse.json({ error: "Allocation record not found." }, { status: 404 })
    }

    const deliv = row as {
      id: string
      to_household_id: string
      material_name: string
      qty: number
      serial_nos?: string[] | null
      status: string
      notes?: string | null
    }

    if (deliv.status === "returned") {
      return NextResponse.json({ ok: true })
    }
    if (deliv.status === "installed") {
      return lockConflictResponse()
    }

    const site = await loadSiteAndCheckCompletion(supabase, deliv.to_household_id)
    if (!site) {
      return NextResponse.json({ error: "Site not found." }, { status: 404 })
    }
    if (scope.mode === "sections" && !scope.sectionNames.includes(site.sectionName)) {
      return NextResponse.json(
        { error: `Forbidden: you are not assigned to section "${site.sectionName}".` },
        { status: 403 },
      )
    }
    if (site.installationCompleted) {
      return lockConflictResponse()
    }

    const returnedSerials = Array.isArray(deliv.serial_nos)
      ? deliv.serial_nos.map((s) => String(s).trim()).filter(Boolean)
      : []

    const noteSuffix = `Returned to section "${site.sectionName}" stock by supervisor`
    const nextNotes = deliv.notes ? `${deliv.notes} | ${noteSuffix}` : noteSuffix

    const { error: updErr } = await q(supabase)
      .from("house_material_delivery")
      .update({ status: "returned", notes: nextNotes })
      .eq("id", deliv.id)
    if (updErr) throw updErr

    await recordMovementEvent(supabase, {
      deliveryId: deliv.id,
      eventType: "returned_to_section_stock",
      fromHouseholdId: site.survey.id,
      toHouseholdId: sectionToLocationTag(site.sectionName),
      materialName: deliv.material_name,
      qty: Number(deliv.qty ?? 0),
      serialNos: returnedSerials,
      notes: noteSuffix,
      actorId: actor.userId,
    })

    const updatedBalances = await getSectionCustodyBalances(supabase, site.sectionName)
    return NextResponse.json({ ok: true, balances: updatedBalances })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
