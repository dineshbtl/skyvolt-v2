import { formatAdminApiError } from "@/lib/data/admin-api-errors"
import { buildAuthHeaders, refreshSupabaseSession } from "@/lib/data/auth-headers"
import { waitForSessionReady } from "@/lib/supabase/auth"
import type { ActivityLogListItem } from "@/lib/server/activity-log-list"

export type { ActivityLogListItem }

export type ListActivityLogsParams = {
  actorId?: string
  from?: string
  to?: string
  entityType?: string
  entityId?: string
  surveyId?: string
  search?: string
  limit?: number
  offset?: number
}

export type ListActivityLogsResult = {
  items: ActivityLogListItem[]
  total: number
  summary?: { installationsCreatedToday: number }
}

export async function listActivityLogsPaginated(
  params: ListActivityLogsParams,
): Promise<ListActivityLogsResult> {
  await waitForSessionReady()
  await refreshSupabaseSession()

  const sp = new URLSearchParams()
  sp.set("limit", String(params.limit ?? 25))
  sp.set("offset", String(params.offset ?? 0))
  if (params.actorId) sp.set("actorId", params.actorId)
  if (params.from) sp.set("from", params.from)
  if (params.to) sp.set("to", params.to)
  if (params.entityType) sp.set("entityType", params.entityType)
  if (params.entityId) sp.set("entityId", params.entityId)
  if (params.surveyId) sp.set("surveyId", params.surveyId)
  if (params.search) sp.set("search", params.search)

  let headers = await buildAuthHeaders(true)
  let res = await fetch(`/api/activity-logs/list?${sp.toString()}`, {
    method: "GET",
    headers,
    cache: "no-store",
  })
  if (res.status === 401) {
    const refreshed = await refreshSupabaseSession()
    if (refreshed) {
      headers = await buildAuthHeaders(true)
      res = await fetch(`/api/activity-logs/list?${sp.toString()}`, {
        method: "GET",
        headers,
        cache: "no-store",
      })
    }
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const serverMsg = typeof json?.error === "string" ? json.error : undefined
    throw new Error(formatAdminApiError(res.status, serverMsg))
  }
  return {
    items: (json.items ?? []) as ActivityLogListItem[],
    total: typeof json.total === "number" ? json.total : 0,
    summary: json.summary,
  }
}
