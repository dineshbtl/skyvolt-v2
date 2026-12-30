import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/supabase/database.types"
import type { ActivityEntityType } from "@/lib/supabase/activity-log"
import type { Role } from "@/lib/rbac"

export type ActivityLogListItem = {
  id: string
  createdAt: string
  action: string
  message: string
  entityType: string
  entityId: string
  actorId?: string
  actorName?: string
  actorRole?: string
  meta?: Record<string, unknown>
  href?: string
}

export type ActivityLogListParams = {
  actorId?: string
  from?: string
  to?: string
  entityType?: string
  entityId?: string
  surveyId?: string
  search?: string
  limit: number
  offset: number
}

export type ActivityLogListResult = {
  items: ActivityLogListItem[]
  total: number
  summary?: { installationsCreatedToday: number }
}

const WAREHOUSE_PREFIX = "warehouse_"

function escapeIlike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}

function entityHref(entityType: string, entityId: string): string | undefined {
  if (entityType === "survey") return `/surveys/${entityId}`
  if (entityType === "installation") return `/installations/${entityId}`
  if (entityType === "warehouse_inward") return `/warehouse/inward/${entityId}`
  if (entityType === "warehouse_dispatch") return `/warehouse/dispatch/${entityId}`
  if (entityType === "warehouse_return") return `/warehouse/returns/${entityId}`
  if (entityType === "warehouse_allocation") return `/warehouse/reallocation/allocations/${entityId}`
  return undefined
}

function startOfTodayIso(): string {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

export async function listActivityLogsAdmin(
  supabase: SupabaseClient<Database>,
  params: ActivityLogListParams,
): Promise<ActivityLogListResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any

  let query = sb.from("activity_logs").select("*", { count: "exact", head: false })

  if (params.actorId) query = query.eq("actor_id", params.actorId)
  if (params.from) query = query.gte("created_at", params.from)
  if (params.to) query = query.lte("created_at", params.to)

  const entityType = (params.entityType ?? "").trim()
  if (entityType === "warehouse") {
    query = query.like("entity_type", `${WAREHOUSE_PREFIX}%`)
  } else if (entityType) {
    query = query.eq("entity_type", entityType)
  }

  const entityId = (params.entityId ?? "").trim()
  const surveyId = (params.surveyId ?? "").trim()
  if (entityId) {
    query = query.eq("entity_id", entityId)
  } else if (surveyId) {
    query = query.or(`entity_id.eq.${surveyId},meta->>surveyId.eq.${surveyId}`)
  }

  if (params.search) {
    const term = escapeIlike(params.search.trim())
    query = query.ilike("message", `%${term}%`)
  }

  query = query.order("created_at", { ascending: false }).range(params.offset, params.offset + params.limit - 1)

  const { data, error, count } = await query
  if (error) throw error

  const rows = (data ?? []) as Array<Record<string, unknown>>
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter(Boolean) as string[])]

  const profileMap = new Map<string, { name: string; role: Role }>()
  if (actorIds.length > 0) {
    const { data: profiles, error: profErr } = await sb
      .from("profiles")
      .select("id, name, email, role")
      .in("id", actorIds)
    if (profErr) throw profErr
    for (const p of profiles ?? []) {
      profileMap.set(p.id, {
        name: (p.name || p.email || p.id) as string,
        role: p.role as Role,
      })
    }
  }

  const items: ActivityLogListItem[] = rows.map((r) => {
    const actorId = (r.actor_id as string) ?? undefined
    const prof = actorId ? profileMap.get(actorId) : undefined
    const entityTypeRow = String(r.entity_type ?? "")
    const entityIdRow = String(r.entity_id ?? "")
    return {
      id: String(r.id ?? ""),
      createdAt: String(r.created_at ?? ""),
      action: String(r.action ?? ""),
      message: String(r.message ?? ""),
      entityType: entityTypeRow,
      entityId: entityIdRow,
      actorId,
      actorName: (r.actor_name as string) ?? prof?.name,
      actorRole: prof?.role,
      meta: (r.meta as Record<string, unknown>) ?? undefined,
      href: entityHref(entityTypeRow, entityIdRow),
    }
  })

  let summary: ActivityLogListResult["summary"]
  if (params.actorId && params.from && params.from >= startOfTodayIso()) {
    const { count: todayCount, error: sumErr } = await sb
      .from("activity_logs")
      .select("id", { count: "exact", head: true })
      .eq("actor_id", params.actorId)
      .eq("entity_type", "installation")
      .eq("action", "created")
      .gte("created_at", startOfTodayIso())
    if (!sumErr) {
      summary = { installationsCreatedToday: todayCount ?? 0 }
    }
  }

  return { items, total: count ?? items.length, summary }
}

export function isActivityLogAdminRole(role: Role): boolean {
  return role === "admin" || role === "manager"
}
