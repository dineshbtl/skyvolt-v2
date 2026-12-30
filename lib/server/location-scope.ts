import type { AuthenticatedActor } from "@/lib/server/authz"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/**
 * Pure V1 scoping using existing `profiles.assigned_locations`, `surveys.site_location`,
 * `surveys.site_details`, and `surveys.installer_id` — NO extra tables required.
 */
export type ActorLocationScope =
  | { mode: "all" }
  | { mode: "sections"; sectionNames: string[] }
  | { mode: "village_supervisor"; userId: string }
  | { mode: "installer"; userId: string; assignedDistricts: string[] }

const GLOBAL_ROLES = new Set([
  "admin",
  "manager",
  "store_manager",
  "state_store_officer",
  "district_store_incharge",
])

export async function resolveActorScope(
  supabase: unknown,
  actor: AuthenticatedActor,
): Promise<ActorLocationScope> {
  if (GLOBAL_ROLES.has(actor.role)) {
    return { mode: "all" }
  }

  if (actor.role === "supervisor") {
    const { data } = await q(supabase)
      .from("profiles")
      .select("assigned_locations")
      .eq("id", actor.userId)
      .maybeSingle()
    const raw = (data as { assigned_locations?: string[] | null } | null)?.assigned_locations ?? []
    const sectionNames = [...new Set(raw.map((s) => String(s).trim()).filter(Boolean))]
    return { mode: "sections", sectionNames }
  }

  if (actor.role === "village_supervisor") {
    return { mode: "village_supervisor", userId: actor.userId }
  }

  if (actor.role === "installer") {
    const { data } = await q(supabase)
      .from("profiles")
      .select("assigned_locations")
      .eq("id", actor.userId)
      .maybeSingle()
    const raw = (data as { assigned_locations?: string[] | null } | null)?.assigned_locations ?? []
    return {
      mode: "installer",
      userId: actor.userId,
      assignedDistricts: [...new Set(raw.map((s) => String(s).trim()).filter(Boolean))],
    }
  }

  return { mode: "all" }
}

/** Generate compact unique IDs without relying on optional DB RPCs. */
export function makeScopedId(prefix: string): string {
  const ts = Date.now().toString(36).toUpperCase()
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()
  return `${prefix}-${ts}${rand}`
}

export function sectionToLocationTag(sectionName: string): string {
  return `SECTION:${sectionName.trim()}`
}

export function villageSupToLocationTag(userId: string): string {
  return `VS:${userId.trim()}`
}

export function villageBlockToLocationTag(villageName: string): string {
  return `VILLAGE:${villageName.trim()}`
}

export function installerToLocationTag(userId: string): string {
  return `INSTALLER:${userId.trim()}`
}

export function parseSectionTag(value: unknown): string | null {
  if (typeof value !== "string") return null
  const s = value.trim()
  if (!s.startsWith("SECTION:")) return null
  return s.slice("SECTION:".length).trim() || null
}

export function parseVillageSupTag(value: unknown): string | null {
  if (typeof value !== "string") return null
  const s = value.trim()
  if (!s.startsWith("VS:")) return null
  return s.slice("VS:".length).trim() || null
}

export function parseVillageBlockTag(value: unknown): string | null {
  if (typeof value !== "string") return null
  const s = value.trim()
  if (!s.startsWith("VILLAGE:")) return null
  return s.slice("VILLAGE:".length).trim() || null
}

export function parseInstallerTag(value: unknown): string | null {
  if (typeof value !== "string") return null
  const s = value.trim()
  if (!s.startsWith("INSTALLER:")) return null
  return s.slice("INSTALLER:".length).trim() || null
}
