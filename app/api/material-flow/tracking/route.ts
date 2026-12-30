import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import { parseSectionTag, parseVillageSupTag } from "@/lib/server/location-scope"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/**
 * Pure V1 serial/site tracking — reads directly from `house_material_movement_events`
 * and hydrates labels from `profiles` and `surveys` (NO extra tables).
 */
export async function GET(request: Request) {
  try {
    await resolveAuthenticatedActor(request)
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const { searchParams } = new URL(request.url)
    const serial = (searchParams.get("serial") ?? "").trim().toLowerCase()
    const serviceNo = (searchParams.get("serviceNo") ?? "").trim()

    let surveyIdFilter: string | null = null
    if (serviceNo) {
      const { data: srv } = await q(supabase)
        .from("surveys")
        .select("id")
        .ilike("service_no", serviceNo)
        .maybeSingle()
      if (!srv) return NextResponse.json({ events: [] })
      surveyIdFilter = String((srv as { id: string }).id)
    }

    let query = q(supabase)
      .from("house_material_movement_events")
      .select("*")
      .order("created_at", { ascending: true })
      .limit(300)

    if (surveyIdFilter) {
      query = query.eq("to_household_id", surveyIdFilter)
    }

    const { data, error } = await query
    if (error) throw error

    let events = (data ?? []) as Array<Record<string, unknown>>
    if (serial) {
      events = events.filter((e) => {
        const list = Array.isArray(e.serial_nos) ? e.serial_nos : []
        return list.some((s) => String(s).toLowerCase().includes(serial))
      })
    }

    const actorIds = [...new Set(events.map((e) => e.actor_id).filter((v): v is string => typeof v === "string"))]
    const profRes = actorIds.length > 0
      ? await q(supabase).from("profiles").select("id, name, role").in("id", actorIds)
      : { data: [] }

    const actorMap = new Map<string, { name: string; role: string }>()
    for (const p of (profRes.data ?? []) as Array<{ id: string; name: string; role: string }>) {
      actorMap.set(p.id, { name: p.name, role: p.role })
    }

    return NextResponse.json({
      events: events.map((e) => {
        const actorInfo = typeof e.actor_id === "string" ? actorMap.get(e.actor_id) : undefined
        const toRaw = typeof e.to_household_id === "string" ? e.to_household_id : null
        const sec = parseSectionTag(toRaw) ?? parseSectionTag(e.from_household_id)
        const vs = parseVillageSupTag(toRaw)
        return {
          id: e.id,
          eventType: e.event_type,
          materialName: e.material_name,
          qty: e.qty,
          unit: "Nos",
          serialNos: e.serial_nos ?? [],
          dispatchId: null,
          deliveryId: e.delivery_id ?? null,
          installationId: null,
          sectionName: sec,
          locationLabel: vs ? `Village Sup: ${vs}` : sec ? `Section: ${sec}` : toRaw,
          actorName: actorInfo?.name ?? null,
          actorRole: actorInfo?.role ?? null,
          notes: e.notes ?? null,
          createdAt: e.created_at,
        }
      }),
    })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
