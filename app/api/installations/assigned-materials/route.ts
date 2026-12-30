import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/**
 * Pure V1 lookup of mapped site materials from `house_material_delivery`
 * using `to_household_id = surveyId` (NO extra tables/columns).
 */
export async function GET(request: Request) {
  try {
    await resolveAuthenticatedActor(request)
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const { searchParams } = new URL(request.url)
    const surveyId = (searchParams.get("surveyId") ?? "").trim()
    if (!surveyId) {
      return NextResponse.json({ error: "Provide surveyId." }, { status: 400 })
    }

    const { data, error } = await q(supabase)
      .from("house_material_delivery")
      .select("id, to_household_id, material_name, qty, unit, serial_nos, status, notes, created_at")
      .eq("to_household_id", surveyId)
      .in("status", ["allocated", "delivered", "in_transit"])
      .order("created_at", { ascending: true })
    if (error) throw error

    const items = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      deliveryId: String(r.id),
      materialName: String(r.material_name ?? ""),
      qty: Number(r.qty ?? 0),
      unit: typeof r.unit === "string" ? r.unit : "Nos",
      serialNos: Array.isArray(r.serial_nos) ? r.serial_nos.map((s) => String(s)) : [],
      status: String(r.status ?? "allocated"),
      notes: typeof r.notes === "string" ? r.notes : null,
      assignedAt: r.created_at ?? null,
    }))

    return NextResponse.json({ locationId: surveyId, items })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
