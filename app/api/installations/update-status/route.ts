import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { id, status } = body

    if (!id || !status) {
      return NextResponse.json({ error: "ID and status are required" }, { status: 400 })
    }

    const newStatus = status === "completed" ? "completed" : "pending"
    const supabase = createSupabaseServerClient({ useServiceRole: true })

    // Update status column in Supabase installations table
    const { error } = await (supabase as any)
      .from("installations")
      .update({ status: newStatus })
      .eq("id", id)

    if (error) {
      console.error("[update-status] Supabase error:", error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    console.info(`[update-status] Updated installation ${id} status to ${newStatus} in database`)
    return NextResponse.json({ success: true, id, status: newStatus })
  } catch (err: any) {
    console.error("[update-status] Server error:", err)
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 })
  }
}
