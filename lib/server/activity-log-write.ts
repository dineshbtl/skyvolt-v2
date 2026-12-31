import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/lib/supabase/database.types"
import type { ActivityEntityType } from "@/lib/supabase/activity-log"

export type AppendActivityLogInput = {
  entityType: ActivityEntityType
  entityId: string
  action: string
  message: string
  meta?: Record<string, unknown>
  actorId?: string | null
  actorName?: string | null
  /** ISO timestamp; defaults to now() in DB if omitted */
  createdAt?: string
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const e = error as { code?: string; message?: string }
  const msg = (e.message ?? "").toLowerCase()
  return e.code === "PGRST205" || msg.includes("could not find the table") || msg.includes("schema cache")
}

/** Service-role insert into activity_logs (swallows missing-table in legacy DBs). */
export async function appendActivityLogWithServiceRole(
  supabase: SupabaseClient<Database>,
  input: AppendActivityLogInput,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any
  let actorName = input.actorName ?? null
  if (!actorName && input.actorId) {
    try {
      const { data: prof } = await sb
        .from("profiles")
        .select("name")
        .eq("id", input.actorId)
        .maybeSingle()
      if (prof?.name) actorName = String(prof.name)
    } catch {
      // keep null if lookup fails
    }
  }
  const row: Record<string, unknown> = {
    entity_type: input.entityType,
    entity_id: input.entityId,
    action: input.action,
    message: input.message,
    actor_id: input.actorId ?? null,
    actor_name: actorName,
    meta: input.meta ?? null,
  }
  if (input.createdAt) row.created_at = input.createdAt

  const { error } = await sb.from("activity_logs").insert(row)
  if (error && !isMissingTableError(error)) throw error
}
