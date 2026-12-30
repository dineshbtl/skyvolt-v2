import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"

function escapeIlike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url)
    const search = (searchParams.get("search") || searchParams.get("q") || "").trim()

    if (search.length < 4) {
      return NextResponse.json({ items: [], message: "Minimum 4 characters required" })
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const client = supabase as unknown as { from: (table: string) => any }

    const term = escapeIlike(search)
    const pattern = `%${term}%`

    // Strictly search by service_no containing the search substring continuously
    const { data, error } = await client
      .from("surveys")
      .select("id, service_no, beneficiary_name, mobile, site_location, site_details, contracted_load, status")
      .ilike("service_no", pattern)
      .limit(20)

    if (error) throw error

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const items = (data || [])
      .filter((row: any) => (row.service_no || "").includes(search))
      .slice(0, 10)
      .map((row: any) => {
        const location = row.site_location || {}
        const details = row.site_details || {}
        return {
          id: row.id,
          serviceNo: row.service_no || "",
          beneficiaryName: row.beneficiary_name || "Unknown Consumer",
          mobile: row.mobile || "",
          district: location.district || location.state || "",
          village: location.mandal || location.village || "",
          capacity: details.proposed_capacity || details.capacity || details.sanctioned_load || row.contracted_load || "2.2 kW",
          status: row.status || "surveyed",
          latestInstallationId: row.latest_installation_id || null,
        }
      })

    return NextResponse.json({ items })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to search survey"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
