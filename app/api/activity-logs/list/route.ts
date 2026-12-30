import { NextResponse } from "next/server"

import { resolveAuthenticatedActor } from "@/lib/server/authz"
import { isActivityLogAdminRole, listActivityLogsAdmin } from "@/lib/server/activity-log-list"
import { createSupabaseServerClient } from "@/lib/supabase/server"

const PRIVATE_JSON_HEADERS = { "Cache-Control": "private, no-store" }

export async function GET(req: Request) {
  try {
    const actor = await resolveAuthenticatedActor(req)
    if (!isActivityLogAdminRole(actor.role)) {
      return NextResponse.json({ error: "Forbidden: admin or manager only" }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const limitRaw = Number(searchParams.get("limit") ?? 25)
    const offsetRaw = Number(searchParams.get("offset") ?? 0)
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 25
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0

    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const result = await listActivityLogsAdmin(supabase, {
      actorId: (searchParams.get("actorId") ?? "").trim() || undefined,
      from: (searchParams.get("from") ?? "").trim() || undefined,
      to: (searchParams.get("to") ?? "").trim() || undefined,
      entityType: (searchParams.get("entityType") ?? "").trim() || undefined,
      entityId: (searchParams.get("entityId") ?? "").trim() || undefined,
      surveyId: (searchParams.get("surveyId") ?? "").trim() || undefined,
      search: (searchParams.get("search") ?? "").trim() || undefined,
      limit,
      offset,
    })

    return NextResponse.json(result, { headers: PRIVATE_JSON_HEADERS })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load activity log"
    const status = message.toLowerCase().includes("unauthorized") ? 401 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
