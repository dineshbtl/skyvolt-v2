import { NextResponse } from "next/server"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveAuthenticatedActor } from "@/lib/server/authz"
import {
  parseInstallerTag,
  parseSectionTag,
  parseVillageBlockTag,
  parseVillageSupTag,
  resolveActorScope,
  sectionToLocationTag,
  villageSupToLocationTag,
} from "@/lib/server/location-scope"
import {
  getSectionCustodyBalances,
  getVillageNamesForSupervisor,
  getVillageSupervisorCustodyBalances,
  httpStatusFromError,
  messageFromError,
} from "@/lib/server/material-custody-db"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

/**
 * Pure V1 material flow overview — reads ONLY existing V1 tables:
 * `material_dispatch`, `house_material_delivery`, `surveys`, `profiles`.
 */
export async function GET(request: Request) {
  try {
    const actor = await resolveAuthenticatedActor(request)
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)
    const { searchParams } = new URL(request.url)
    const sectionFilter = (searchParams.get("sectionId") ?? "").trim()

    if (scope.mode === "installer") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const { data: dispatchRows, error: dispErr } = await q(supabase)
      .from("material_dispatch")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(300)
    if (dispErr) throw dispErr

    const allTagged = ((dispatchRows ?? []) as Array<Record<string, unknown>>).filter(
      (d) =>
        parseSectionTag(d.to_location) !== null ||
        parseVillageBlockTag(d.to_location) !== null ||
        parseVillageSupTag(d.to_location) !== null ||
        parseInstallerTag(d.to_location) !== null,
    )

    const myVillages =
      scope.mode === "village_supervisor"
        ? await getVillageNamesForSupervisor(supabase, scope.userId)
        : []
    const myVillagesLower = new Set(myVillages.map((v) => v.trim().toLowerCase()))

    const scopedDispatches = allTagged.filter((d) => {
      const toSec = parseSectionTag(d.to_location)
      const fromSec = parseSectionTag(d.from_location)
      const toVs = parseVillageSupTag(d.to_location)
      const toVillage = parseVillageBlockTag(d.to_location)

      if (scope.mode === "sections") {
        const sec = toSec ?? fromSec
        if (!sec || !scope.sectionNames.includes(sec)) return false
        if (sectionFilter && sec !== sectionFilter) return false
        return true
      }
      if (scope.mode === "village_supervisor") {
        const fromVillage = parseVillageBlockTag(d.from_location)
        const toInstaller = parseInstallerTag(d.to_location)
        if (toInstaller && (fromVillage && myVillagesLower.has(fromVillage.trim().toLowerCase()) || d.dispatched_by === scope.userId)) {
          return true
        }
        if (toVillage && myVillagesLower.has(toVillage.trim().toLowerCase())) return true
        return toVs === scope.userId
      }
      if (sectionFilter) {
        return toSec === sectionFilter || fromSec === sectionFilter
      }
      return true
    })

    // Load mapped site deliveries from V1 `house_material_delivery`
    let delivQuery = q(supabase)
      .from("house_material_delivery")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(2000)
    let deliveriesRaw: Array<Record<string, unknown>> = []
    if (scope.mode === "village_supervisor") {
      // Show ALL deliveries mapped to houses assigned to this coordinator (including Excel uploads by Section Supervisor)
      const { data: mySrvRows } = await q(supabase)
        .from("surveys")
        .select("id")
        .eq("site_details->>villageSupervisorId", scope.userId)
        .limit(5000)
      const mySrvIds = ((mySrvRows ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)
      if (mySrvIds.length > 0) {
        const { data: delivRows } = await delivQuery.in("to_household_id", mySrvIds)
        deliveriesRaw = (delivRows ?? []) as Array<Record<string, unknown>>
      }
    } else {
      const { data: delivRows } = await delivQuery
      deliveriesRaw = (delivRows ?? []) as Array<Record<string, unknown>>
    }

    const userIds = new Set<string>()
    const surveyIds = new Set<string>()
    for (const d of scopedDispatches) {
      const toVs = parseVillageSupTag(d.to_location)
      const toInst = parseInstallerTag(d.to_location)
      if (toVs) userIds.add(toVs)
      if (toInst) userIds.add(toInst)
      if (typeof d.dispatched_by === "string") userIds.add(d.dispatched_by)
    }
    for (const h of deliveriesRaw) {
      if (typeof h.from_entity_id === "string" && h.from_entity_type === "village_supervisor") {
        userIds.add(h.from_entity_id)
      }
      if (typeof h.to_household_id === "string") surveyIds.add(h.to_household_id)
    }

    const [profRes, srvRes, instRes] = await Promise.all([
      userIds.size > 0
        ? q(supabase).from("profiles").select("id, name, role").in("id", [...userIds])
        : Promise.resolve({ data: [] }),
      surveyIds.size > 0
        ? q(supabase)
            .from("surveys")
            .select("id, service_no, beneficiary_name, site_location, latest_installation_status")
            .in("id", [...surveyIds])
        : Promise.resolve({ data: [] }),
      surveyIds.size > 0
        ? q(supabase)
            .from("installations")
            .select("survey_id, status")
            .in("survey_id", [...surveyIds])
        : Promise.resolve({ data: [] }),
    ])

    const userMap = new Map<string, { id: string; name: string; role: string }>()
    for (const u of (profRes.data ?? []) as Array<{ id: string; name: string; role: string }>) userMap.set(u.id, u)

    const surveyMap = new Map<
      string,
      {
        id: string
        service_no: string
        beneficiary_name: string
        site_location?: { section?: string; village?: string }
        latest_installation_status?: string | null
      }
    >()
    for (const s of (srvRes.data ?? []) as Array<{
      id: string
      service_no: string
      beneficiary_name: string
      site_location?: { section?: string; village?: string }
      latest_installation_status?: string | null
    }>) {
      surveyMap.set(s.id, s)
    }

    const completedSurveyIds = new Set<string>()
    const latestInstStatusBySurvey = new Map<string, string>()
    for (const inst of (instRes.data ?? []) as Array<{ survey_id?: string | null; status?: string | null }>) {
      const sid = String(inst.survey_id ?? "").trim()
      if (!sid) continue
      const st = String(inst.status ?? "").trim()
      if (st) latestInstStatusBySurvey.set(sid, st)
      if (st.toLowerCase() === "completed") completedSurveyIds.add(sid)
    }

    // Compute held stock balances
    const sectionBalances: Array<{
      sectionId: string
      sectionName: string
      balances: Awaited<ReturnType<typeof getSectionCustodyBalances>>
    }> = []
    if (scope.mode === "sections") {
      const targets =
        sectionFilter && scope.sectionNames.includes(sectionFilter) ? [sectionFilter] : scope.sectionNames
      for (const secName of targets) {
        sectionBalances.push({
          sectionId: secName,
          sectionName: secName,
          balances: await getSectionCustodyBalances(supabase, secName),
        })
      }
    } else if (scope.mode === "all" && sectionFilter) {
      sectionBalances.push({
        sectionId: sectionFilter,
        sectionName: sectionFilter,
        balances: await getSectionCustodyBalances(supabase, sectionFilter),
      })
    }

    const villageBalances =
      scope.mode === "village_supervisor" || actor.role === "village_supervisor"
        ? await getVillageSupervisorCustodyBalances(supabase, actor.userId)
        : []

    // Filter deliveries for Section Supervisor
    const filteredDeliveries = deliveriesRaw.filter((h) => {
      if (scope.mode !== "sections") return true
      const srv = typeof h.to_household_id === "string" ? surveyMap.get(h.to_household_id) : undefined
      const sec = String(srv?.site_location?.section ?? "").trim()
      return Boolean(sec) && scope.sectionNames.includes(sec)
    })

    // Ensure tag helpers stay referenced in module
    void sectionToLocationTag
    void villageSupToLocationTag

    return NextResponse.json({
      dispatches: scopedDispatches.map((d) => {
        const toSec = parseSectionTag(d.to_location)
        const fromSec = parseSectionTag(d.from_location)
        const toVs = parseVillageSupTag(d.to_location)
        const toVillage = parseVillageBlockTag(d.to_location)
        const toInstaller = parseInstallerTag(d.to_location)
        const fromVillage = parseVillageBlockTag(d.from_location)
        return {
          id: d.id,
          dcNumber: d.dc_number,
          dispatchTier: toInstaller
            ? "village_to_installer"
            : toVillage || toVs
              ? "section_to_village"
              : "store_to_section",
          dispatchDate: d.dispatch_date,
          status: d.status,
          fromWarehouseId: d.from_warehouse_id,
          sectionId: toSec ?? fromSec ?? null,
          sectionName: toSec ?? fromSec ?? fromVillage ?? null,
          villageBlock: toVillage ?? fromVillage ?? null,
          toUserId: toInstaller ?? toVs ?? null,
          toUserName: toInstaller
            ? userMap.get(toInstaller)?.name ?? toInstaller
            : toVillage
              ? `Village Block: ${toVillage}`
              : toVs
                ? userMap.get(toVs)?.name ?? toVs
                : null,
          dispatchedByName: typeof d.dispatched_by === "string" ? userMap.get(d.dispatched_by)?.name ?? d.dispatched_by : null,
          vehicleNo: d.vehicle_no ?? null,
          driverName: d.driver_name ?? null,
          driverMobile: d.driver_mobile ?? null,
          items: d.items ?? [],
          notes: d.notes ?? null,
          createdAt: d.created_at,
        }
      }),
      deliveries: filteredDeliveries.map((h) => {
        const sid = typeof h.to_household_id === "string" ? h.to_household_id : ""
        const srv = sid ? surveyMap.get(sid) : undefined
        const instStatus =
          (sid ? latestInstStatusBySurvey.get(sid) : undefined) ??
          (srv?.latest_installation_status ? String(srv.latest_installation_status) : null)
        const installationCompleted =
          h.status === "installed" ||
          (sid ? completedSurveyIds.has(sid) : false) ||
          String(srv?.latest_installation_status ?? "").toLowerCase() === "completed"
        return {
          id: h.id,
          locationId: h.to_household_id,
          serviceNo: srv?.service_no ?? null,
          beneficiaryName: srv?.beneficiary_name ?? null,
          villageName: srv?.site_location?.village ?? null,
          sectionName: srv?.site_location?.section ?? null,
          villageSupervisorId: h.from_entity_type === "village_supervisor" ? h.from_entity_id : null,
          villageSupervisorName:
            h.from_entity_type === "village_supervisor" && typeof h.from_entity_id === "string"
              ? userMap.get(h.from_entity_id)?.name ?? h.from_entity_id
              : null,
          materialName: h.material_name,
          qty: h.qty,
          unit: h.unit,
          serialNos: h.serial_nos ?? [],
          status: h.status,
          installedRefId: h.installed_ref_id ?? null,
          installationStatus: instStatus,
          installationCompleted,
          notes: h.notes ?? null,
          createdAt: h.created_at,
        }
      }),
      sectionBalances,
      villageBalances,
    })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
