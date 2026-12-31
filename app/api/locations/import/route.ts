import { NextResponse } from "next/server"
import { z } from "zod"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import { makeScopedId } from "@/lib/server/location-scope"
import { httpStatusFromError, messageFromError } from "@/lib/server/material-custody-db"
import { getCoordinatorAssignmentMode } from "@/lib/server/project-settings"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const ImportRowSchema = z.object({
  sectionName: z.string().min(1).max(160),
  sectionCode: z.string().max(40).optional(),
  circle: z.string().max(120).optional(),
  division: z.string().max(120).optional(),
  subDivision: z.string().max(120).optional(),
  district: z.string().max(120).optional().default(""),
  mandal: z.string().max(120).optional().default(""),
  villageName: z.string().max(120).optional().default(""),
  serviceNo: z.string().min(1).max(80),
  beneficiaryName: z.string().min(1).max(160),
  mobile: z.string().max(30).optional(),
  address: z.string().max(500).optional(),
  pinCode: z.string().max(20).optional(),
  aadharNo: z.string().max(30).optional(),
  contractedLoad: z.number().nonnegative().optional(),
})

const ImportRequestSchema = z.object({
  rows: z.array(ImportRowSchema).min(1).max(5000),
})

/**
 * Pure V1 Excel importer — batch upserts directly into `public.surveys` ONLY (no extra tables).
 * Missing fields (PAN, bank details, roof type, photos) can be filled later by editing the survey,
 * or the team can start installation directly (`supervisorReadyForEngineer: true`).
 */
export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["surveys.create", "create_surveys"])
    const body = ImportRequestSchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })

    const serviceNos = body.rows.map((r) => r.serviceNo.trim())
    const existingByService = new Map<
      string,
      { id: string; site_location?: Record<string, unknown> | null; site_details?: Record<string, unknown> | null }
    >()

    for (let i = 0; i < serviceNos.length; i += 200) {
      const chunk = serviceNos.slice(i, i + 200)
      const { data } = await q(supabase)
        .from("surveys")
        .select("id, service_no, site_location, site_details")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .in("service_no", chunk)
      for (const s of (data ?? []) as Array<{
        id: string
        service_no: string
        site_location?: Record<string, unknown> | null
        site_details?: Record<string, unknown> | null
      }>) {
        existingByService.set(s.service_no.toLowerCase(), s)
      }
    }

    const sectionSet = new Set<string>()
    const toInsert: Array<{ serviceNo: string; payload: Record<string, unknown> }> = []
    const toUpdate: Array<{ id: string; serviceNo: string; payload: Record<string, unknown> }> = []
    const surveyErrors: Array<{ serviceNo: string; reason: string }> = []
    const nowIso = new Date().toISOString()

    // In Single Coordinator mode, newly imported rows automatically inherit a section's
    // sole existing coordinator (only if that section has exactly 1 distinct coordinator).
    const importedSections = [...new Set(body.rows.map((r) => r.sectionName.trim()).filter(Boolean))]
    const singleCoordinatorBySection = new Map<
      string,
      { id: string; name: string; assignedBySupervisorId?: string }
    >()
    const coordMode = await getCoordinatorAssignmentMode()
    if (coordMode === "single" && importedSections.length > 0) {
      const { data: secSurveys } = await q(supabase)
        .from("surveys")
        .select("site_location, site_details")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .in("site_location->>section", importedSections)
        .limit(10000)
      const coordsBySec = new Map<
        string,
        Map<string, { id: string; name: string; assignedBySupervisorId?: string }>
      >()
      for (const s of (secSurveys ?? []) as Array<{
        site_location?: { section?: string | null } | null
        site_details?: {
          villageSupervisorId?: string | null
          villageSupervisorName?: string | null
          assignedBySupervisorId?: string | null
        } | null
      }>) {
        const sec = String(s.site_location?.section ?? "").trim()
        const vsId = String(s.site_details?.villageSupervisorId ?? "").trim()
        if (!sec || !vsId) continue
        const map = coordsBySec.get(sec) ?? new Map()
        if (!map.has(vsId)) {
          map.set(vsId, {
            id: vsId,
            name: String(s.site_details?.villageSupervisorName ?? "").trim() || vsId,
            assignedBySupervisorId: s.site_details?.assignedBySupervisorId ?? undefined,
          })
        }
        coordsBySec.set(sec, map)
      }
      for (const [sec, map] of coordsBySec.entries()) {
        if (map.size === 1) {
          singleCoordinatorBySection.set(sec, [...map.values()][0])
        }
      }
    }

    for (const r of body.rows) {
      const serviceNo = r.serviceNo.trim()
      const sectionName = r.sectionName.trim()
      sectionSet.add(sectionName)

      const existing = existingByService.get(serviceNo.toLowerCase())
      const siteLocation = {
        ...(existing?.site_location ?? {}),
        section: sectionName,
        circle: r.circle?.trim() || existing?.site_location?.circle || undefined,
        division: r.division?.trim() || existing?.site_location?.division || undefined,
        subDivision: r.subDivision?.trim() || existing?.site_location?.subDivision || undefined,
        district: r.district?.trim() || (existing?.site_location?.district as string) || "",
        mandal: r.mandal?.trim() || existing?.site_location?.mandal || undefined,
        village: r.villageName?.trim() || existing?.site_location?.village || undefined,
        pinCode: r.pinCode?.trim() || (existing?.site_location?.pinCode as string) || "",
        address: r.address?.trim() || existing?.site_location?.address || undefined,
      }

      if (existing) {
        toUpdate.push({
          id: existing.id,
          serviceNo,
          payload: {
            beneficiary_name: r.beneficiaryName.trim(),
            mobile: r.mobile?.trim() || undefined,
            contracted_load: r.contractedLoad ?? undefined,
            site_location: siteLocation,
          },
        })
      } else {
        const inheritedCoord = singleCoordinatorBySection.get(sectionName)
        toInsert.push({
          serviceNo,
          payload: {
            id: makeScopedId("SRV"),
            project_id: ACTIVE_PROJECT_ID,
            beneficiary_name: r.beneficiaryName.trim(),
            service_no: serviceNo,
            aadhar_no: r.aadharNo?.trim() || "",
            mobile: r.mobile?.trim() || null,
            pan_no: "",
            contracted_load: r.contractedLoad ?? null,
            status: "pending",
            upload_date: nowIso,
            submitted_by_id: actor.userId,
            submitted_at: nowIso,
            discom_name: "APSPDCL",
            plant_type: "On Grid",
            building_height: 0,
            total_roofs: "G",
            roof_type: "RCC",
            site_details: {
              supervisorCivilWorkStatus: "pending",
              supervisorSiteConditionStatus: "pending",
              supervisorReadyForEngineer: true,
              importedFromExcel: true,
              ...(inheritedCoord
                ? {
                    villageSupervisorId: inheritedCoord.id,
                    villageSupervisorName: inheritedCoord.name,
                    ...(inheritedCoord.assignedBySupervisorId
                      ? { assignedBySupervisorId: inheritedCoord.assignedBySupervisorId }
                      : {}),
                  }
                : {}),
            },
            site_location: siteLocation,
            bank_details: { bankName: "", accountNo: "", ifsc: "" },
            uploads: {},
            activity: [],
          },
        })
      }
    }

    let surveysCreated = 0
    for (let i = 0; i < toInsert.length; i += 100) {
      const chunk = toInsert.slice(i, i + 100)
      const { error: batchErr } = await q(supabase)
        .from("surveys")
        .insert(chunk.map((c) => c.payload))
      if (!batchErr) {
        surveysCreated += chunk.length
      } else {
        // Fallback row-by-row for just this failed chunk to surface exact row error(s)
        for (const item of chunk) {
          const { error: rowErr } = await q(supabase).from("surveys").insert(item.payload)
          if (rowErr) surveyErrors.push({ serviceNo: item.serviceNo, reason: messageFromError(rowErr) })
          else surveysCreated += 1
        }
      }
    }

    let surveysUpdated = 0
    for (let i = 0; i < toUpdate.length; i += 20) {
      const chunk = toUpdate.slice(i, i + 20)
      const results = await Promise.all(
        chunk.map((item) =>
          q(supabase).from("surveys").update(item.payload).eq("id", item.id).then((res: { error?: unknown }) => ({ item, error: res.error })),
        ),
      )
      for (const { item, error } of results) {
        if (error) surveyErrors.push({ serviceNo: item.serviceNo, reason: messageFromError(error) })
        else surveysUpdated += 1
      }
    }

    return NextResponse.json({
      ok: true,
      sectionsCreated: sectionSet.size,
      locationsCreated: surveysCreated,
      locationsUpdated: surveysUpdated,
      surveysCreated,
      surveysUpdated,
      surveyErrors,
      totalProcessed: body.rows.length,
    })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
