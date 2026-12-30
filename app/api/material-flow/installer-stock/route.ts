import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import {
  getInstallerCustodyBalances,
  httpStatusFromError,
  messageFromError,
} from "@/lib/server/material-custody-db"

/**
 * Pure V1 Installer Stock API (Hybrid mode):
 * Returns issued stock balances & unused serial numbers held by the installer.
 */
export async function GET(request: Request) {
  try {
    const actor = await resolveAuthenticatedActor(request)
    const { searchParams } = new URL(request.url)
    const requestedInstallerId = (searchParams.get("installerId") ?? "").trim()

    let targetInstallerId = actor.userId
    if (actor.role !== "installer") {
      if (!requestedInstallerId) {
        return NextResponse.json({ items: [] })
      }
      targetInstallerId = requestedInstallerId
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const balances = await getInstallerCustodyBalances(supabase, targetInstallerId)
    return NextResponse.json(
      { items: balances },
      { headers: { "Cache-Control": "private, no-store" } },
    )
  } catch (error) {
    return NextResponse.json(
      { error: messageFromError(error) },
      { status: httpStatusFromError(error) },
    )
  }
}
