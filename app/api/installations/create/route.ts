import { NextResponse } from "next/server"
import { createInstallationWithServiceRoleFromFormData } from "@/lib/supabase/installations-server"
import {
  isSelfServiceInstallationMode,
  supervisorWorkflowCompleted,
} from "@/lib/installation-workflow"
import { assertAnyPermission } from "@/lib/server/authz"
import { getInstallationWorkflowMode } from "@/lib/server/project-settings"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { recordMovementEvent } from "@/lib/server/material-custody-db"
import { mergePostInstallWorkflowIntoQualityCheck } from "@/lib/installation-post-workflow"

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === "object") {
    const maybe = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
    const parts = [maybe.message, maybe.details, maybe.hint, maybe.code].filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0
    )
    if (parts.length > 0) return parts.join(" | ")
  }
  return "Failed to create installation"
}

function getErrorStatus(error: unknown): number {
  const message = getErrorMessage(error).toLowerCase()
  if (message.includes("unauthorized")) return 401
  if (message.includes("forbidden")) return 403
  if (
    message.includes("content-type") ||
    message.includes("form-data") ||
    message.includes("missing ")
  ) {
    return 400
  }
  return 500
}

type InstallationCreateRequestInput = {
  engineerId?: string | null
  engineerName?: string | null
  surveyId?: string | null
  supervisorCivilWorkCompleted?: boolean
  supervisorSiteConditionCompleted?: boolean
}

export async function POST(request: Request) {
  const startedAt = Date.now()
  const reqId = `ins_create_${crypto.randomUUID().slice(0, 12)}`
  const contentLength = request.headers.get("content-length")
  console.info("[installations/create] inbound", {
    reqId,
    contentLength,
    contentType: request.headers.get("content-type")?.slice(0, 120) ?? null,
    ua: request.headers.get("user-agent")?.slice(0, 160) ?? null,
  })
  try {
    const actor = await assertAnyPermission(request, ["installations.create", "create_installations"])
    const workflowMode = await getInstallationWorkflowMode()
    const selfService = isSelfServiceInstallationMode(workflowMode)
    console.info("[installations/create] auth_ok", {
      reqId,
      actorRole: actor.role,
      workflowMode,
      elapsedMs: Date.now() - startedAt,
    })
    const formData = await request.formData()
    let fileCount = 0
    let totalBytes = 0
    for (const [, value] of formData.entries()) {
      if (value instanceof Blob) {
        fileCount += 1
        totalBytes += value.size
      } else if (typeof value === "string") {
        totalBytes += value.length
      }
    }
    console.info("[installations/create] body_received", {
      reqId,
      actorRole: actor.role,
      actorId: actor.userId,
      fileCount,
      approxMb: Math.round((totalBytes / (1024 * 1024)) * 10) / 10,
      elapsedMsSinceStart: Date.now() - startedAt,
    })
    const inputJson = formData.get("input")
    if (typeof inputJson === "string") {
      const input = JSON.parse(inputJson) as InstallationCreateRequestInput
      if (actor.role === "engineer" && input.engineerId && input.engineerId !== actor.userId) {
        throw new Error("Forbidden: engineers can create installations only for self-assigned sites")
      }
      if (actor.role === "installer" && !input.surveyId) {
        throw new Error("Forbidden: installers can create installations only for assigned surveys")
      }
      if (input.surveyId) {
        const supabase = createSupabaseServerClient({ useServiceRole: true })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const q = (client: any): { from: (table: string) => any } => client as unknown as { from: (table: string) => any }
        const { data: survey, error } = await q(supabase)
          .from("surveys")
          .select("site_details, installer_id, site_location")
          .eq("id", input.surveyId)
          .maybeSingle() as { data: { site_details?: unknown; installer_id?: string | null; site_location?: { district?: string } } | null; error: unknown }
        if (error) throw new Error("Could not validate survey workflow status")
        if (!survey) throw new Error("Survey not found")

        const siteDetails =
          survey.site_details && typeof survey.site_details === "object" && !Array.isArray(survey.site_details)
            ? { ...(survey.site_details as Record<string, unknown>) }
            : {}
        let shouldPatchSurveyReadiness = false
        if (input.supervisorCivilWorkCompleted) {
          siteDetails.supervisorCivilWorkStatus = "completed"
          shouldPatchSurveyReadiness = true
        }
        if (input.supervisorSiteConditionCompleted) {
          siteDetails.supervisorSiteConditionStatus = "completed"
          shouldPatchSurveyReadiness = true
        }
        if (input.supervisorCivilWorkCompleted && input.supervisorSiteConditionCompleted) {
          siteDetails.supervisorReadyForEngineer = true
          siteDetails.supervisorReadinessConfirmedAt = new Date().toISOString()
          shouldPatchSurveyReadiness = true
        }

        if (!supervisorWorkflowCompleted(siteDetails)) {
          throw new Error("Forbidden: supervisor must complete civil work and site condition before installation creation")
        }
        if (shouldPatchSurveyReadiness) {
          const { error: readinessErr } = await q(supabase)
            .from("surveys")
            .update({ site_details: siteDetails })
            .eq("id", input.surveyId)
          if (readinessErr) throw new Error("Could not save supervisor readiness")
        }

        let installerName: string | undefined
        if (selfService) {
          const { data: existingRows, error: existingErr } = await q(supabase)
            .from("installations")
            .select("id, engineer_id, status")
            .eq("survey_id", input.surveyId)
            .neq("status", "completed")
            .order("created_at", { ascending: false })
            .limit(1) as {
            data: { id: string; engineer_id?: string | null; status?: string }[] | null
            error: unknown
          }
          if (existingErr) throw new Error("Could not validate existing installation")
          const active = existingRows?.[0]
          if (active?.engineer_id && active.engineer_id !== actor.userId) {
            throw new Error("Forbidden: another installer is already working on this household")
          }

          if (actor.role === "installer") {
            const { data: actorProfile } = await q(supabase)
              .from("profiles")
              .select("name")
              .eq("id", actor.userId)
              .maybeSingle() as { data: { name?: string | null } | null }
            installerName = actorProfile?.name?.trim() || undefined
          }

          if (!survey.installer_id && actor.role === "installer") {
            const { error: claimErr } = await q(supabase)
              .from("surveys")
              .update({ installer_id: actor.userId })
              .eq("id", input.surveyId)
            if (claimErr) throw new Error("Could not claim household for installation")
          }
        } else {
          if (!survey.installer_id) {
            throw new Error("Assign installer before creating installation")
          }
          if (actor.role === "installer" && survey.installer_id !== actor.userId) {
            throw new Error("Forbidden: installers can create installations only for assigned surveys")
          }
          let assignedLocations: string[] = []
          try {
            const { data: installerProfile, error: profileErr } = await q(supabase)
              .from("profiles")
              .select("name, assigned_locations")
              .eq("id", survey.installer_id)
              .maybeSingle() as { data: { name?: string | null; assigned_locations?: string[] | null } | null; error: unknown }
            const profileErrMsg =
              profileErr && typeof profileErr === "object" && profileErr !== null && "message" in profileErr
                ? String((profileErr as { message?: unknown }).message ?? "")
                : ""
            if (profileErr && !profileErrMsg.toLowerCase().includes("column")) {
              throw profileErr
            }
            installerName = installerProfile?.name?.trim() || undefined
            assignedLocations = installerProfile?.assigned_locations ?? []
          } catch {
            assignedLocations = []
          }
          if (assignedLocations.length > 0) {
            const surveyDistrict = survey.site_location?.district
            if (!surveyDistrict || !assignedLocations.includes(surveyDistrict)) {
              throw new Error(`Forbidden: installer is not assigned to location "${surveyDistrict || "unknown"}". Assigned locations: ${assignedLocations.join(", ")}`)
            }
          }
        }

        if (actor.role === "installer") {
          formData.set("input", JSON.stringify({
            ...input,
            engineerId: actor.userId,
            engineerName: input.engineerName?.trim() || installerName,
          }))
        }
      }
    }
    const installation = await createInstallationWithServiceRoleFromFormData(formData, actor.userId)

    // Pure V1: auto-attach mapped site materials from `house_material_delivery` and mark them installed
    if (installation.surveyId) {
      try {
        const supabase = createSupabaseServerClient({ useServiceRole: true })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const q = (client: any): { from: (table: string) => any } => client as unknown as { from: (table: string) => any }

        const { data: mappedRows } = await q(supabase)
          .from("house_material_delivery")
          .select("id, material_name, qty, unit, serial_nos")
          .eq("to_household_id", installation.surveyId)
          .in("status", ["allocated", "delivered", "in_transit"])

        const deliveries = (mappedRows ?? []) as Array<{
          id: string
          material_name: string
          qty: number
          unit?: string | null
          serial_nos?: string[] | null
        }>

        if (deliveries.length > 0) {
          await q(supabase)
            .from("house_material_delivery")
            .update({ status: "installed", installed_ref_id: installation.id })
            .in("id", deliveries.map((d) => d.id))

          const hasExistingMats = Array.isArray(installation.materials) && installation.materials.length > 0
          if (!hasExistingMats) {
            const snapshot = deliveries.flatMap((d) => {
              const serials = Array.isArray(d.serial_nos) ? d.serial_nos.map((s) => String(s)) : []
              if (serials.length === 0) {
                return [
                  {
                    id: d.id,
                    name: d.material_name,
                    serialNumber: "",
                    barcode: "",
                    qty: d.qty,
                    unit: d.unit ?? "Nos",
                  },
                ]
              }
              return serials.map((sn, idx) => ({
                id: `${d.id}-${idx + 1}`,
                name: d.material_name,
                serialNumber: sn,
                barcode: sn,
                unit: d.unit ?? "Nos",
              }))
            })
            await q(supabase)
              .from("installations")
              .update({ materials: snapshot })
              .eq("id", installation.id)
          }

          for (const d of deliveries) {
            await recordMovementEvent(supabase, {
              deliveryId: d.id,
              eventType: "installed",
              fromHouseholdId: installation.surveyId,
              toHouseholdId: installation.id,
              materialName: d.material_name,
              qty: Number(d.qty ?? 0),
              serialNos: Array.isArray(d.serial_nos) ? d.serial_nos.map((s) => String(s)) : [],
              notes: `Installed under ${installation.id}`,
              actorId: actor.userId,
            })
          }
        }

        // Alert assigned coordinator (village_supervisor) when a new installation is raised
        const { data: srv } = await q(supabase)
          .from("surveys")
          .select("site_details")
          .eq("id", installation.surveyId)
          .maybeSingle()
        const coordinatorId = String(srv?.site_details?.villageSupervisorId ?? "").trim()
        if (coordinatorId) {
          const alertedAt = new Date().toISOString()
          const nextQualityCheck = mergePostInstallWorkflowIntoQualityCheck(
            installation.qualityCheck,
            { coordinatorId, coordinatorAlertedAt: alertedAt },
          )
          await q(supabase)
            .from("installations")
            .update({ quality_check: nextQualityCheck })
            .eq("id", installation.id)
          installation.qualityCheck = nextQualityCheck as typeof installation.qualityCheck
        }
      } catch (matErr) {
        console.warn("[installations/create] material/alert auto-sync skipped:", matErr)
      }
    }

    console.info("[installations/create] success", {
      reqId,
      installationId: installation.id,
      elapsedMs: Date.now() - startedAt,
    })
    return NextResponse.json({ installation })
  } catch (error) {
    const message = getErrorMessage(error)
    const status = getErrorStatus(error)
    console.error("[installations/create] failed", {
      reqId,
      status,
      message,
      elapsedMs: Date.now() - startedAt,
    })
    return NextResponse.json({ error: message }, { status })
  }
}
