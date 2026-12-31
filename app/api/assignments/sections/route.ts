import { NextResponse } from "next/server"
import { z } from "zod"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const AssignSectionSchema = z.object({
  sectionId: z.string().min(1),
  supervisorId: z.string().min(1),
  action: z.enum(["assign", "unassign"]).optional().default("assign"),
})

/**
 * Pure V1 section assignment — stores assigned section names directly
 * in the existing `profiles.assigned_locations text[]` column (NO extra tables).
 */
export async function POST(request: Request) {
  try {
    await assertAnyPermission(request, ["manage_projects"])
    const body = AssignSectionSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })

    const { data: profile, error: profErr } = await q(supabase)
      .from("profiles")
      .select("id, role, name, assigned_locations")
      .eq("id", body.supervisorId)
      .maybeSingle()
    if (profErr) throw profErr

    const p = profile as { id?: string; role?: string; assigned_locations?: string[] | null } | null
    if (!p || p.role !== "supervisor") {
      return NextResponse.json(
        { error: "Target user must have role 'supervisor' (Section Supervisor)." },
        { status: 400 },
      )
    }

    const sectionName = body.sectionId.trim()
    const current = [...new Set((p.assigned_locations ?? []).map((s) => String(s).trim()).filter(Boolean))]
    const next =
      body.action === "unassign"
        ? current.filter((s) => s !== sectionName)
        : [...new Set([...current, sectionName])]

    const { error: updErr } = await q(supabase)
      .from("profiles")
      .update({ assigned_locations: next })
      .eq("id", body.supervisorId)
    if (updErr) throw updErr

    return NextResponse.json({ ok: true, action: body.action, assignedSections: next })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
