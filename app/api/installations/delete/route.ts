import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const instId = searchParams.get("id")

    if (!instId) {
      return NextResponse.json({ error: "Installation ID is required" }, { status: 400 })
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const client = supabase as unknown as { from: (table: string) => any }

    // 1. Get survey_id from installation
    const { data: instData } = await client
      .from("installations")
      .select("survey_id")
      .eq("id", instId)
      .limit(1)

    const surveyId = instData && instData[0] ? instData[0].survey_id : null

    // 2. Delete installation row
    const { error: delError } = await client
      .from("installations")
      .delete()
      .eq("id", instId)

    if (delError) throw delError

    // 3. Revert survey status to pending if surveyId exists
    if (surveyId) {
      await client
        .from("surveys")
        .update({ status: "pending", latest_installation_id: null })
        .eq("id", surveyId)
    }

    return NextResponse.json({ success: true, message: `Installation ${instId} deleted successfully.` })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete installation"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
