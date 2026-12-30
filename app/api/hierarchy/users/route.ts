import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/** Pure V1 user lookup — reads only `profiles` columns that exist in V1. */
export async function GET(request: Request) {
  try {
    await resolveAuthenticatedActor(request)
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const { searchParams } = new URL(request.url)
    const roleFilter = (searchParams.get("role") ?? "").trim()

    let query = q(supabase)
      .from("profiles")
      .select("id, name, email, role, status, assigned_locations")
      .eq("status", "active")
      .order("name", { ascending: true })

    if (roleFilter) query = query.eq("role", roleFilter)

    const { data, error } = await query
    if (error) throw error

    return NextResponse.json({
      users: ((data ?? []) as Array<Record<string, unknown>>).map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        status: u.status,
        assignedLocations: u.assigned_locations ?? [],
      })),
    })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
