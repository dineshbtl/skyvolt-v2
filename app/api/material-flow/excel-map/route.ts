import { NextResponse } from "next/server"
import { z } from "zod"
import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { assertAnyPermission } from "@/lib/server/authz"
import { makeScopedId, resolveActorScope } from "@/lib/server/location-scope"
import {
  getSectionCustodyBalances,
  httpStatusFromError,
  messageFromError,
  recordMovementEvent,
} from "@/lib/server/material-custody-db"
import type { CustodyBalance } from "@/lib/server/material-custody"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

function isPanelMat(name: string): boolean {
  const n = name.trim().toLowerCase()
  return n.includes("solar pv module") || n.includes("panel")
}

function isInverterMat(name: string): boolean {
  return name.trim().toLowerCase().includes("inverter")
}

function isStructureMat(name: string): boolean {
  return name.trim().toLowerCase().includes("structure")
}

function norm(s: string): string {
  return s.trim().toLowerCase()
}

export async function GET(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.view"])
    if (actor.role === "village_supervisor" || actor.role === "installer") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)
    const { searchParams } = new URL(request.url)
    const requestedSection = (searchParams.get("sectionName") ?? "").trim()

    let sections: string[] = []
    if (scope.mode === "sections") {
      sections = scope.sectionNames
    } else {
      const { data: secRows } = await q(supabase)
        .from("surveys")
        .select("site_location")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .limit(5000)
      const set = new Set<string>()
      for (const r of (secRows ?? []) as Array<{ site_location?: { section?: string } | null }>) {
        const s = String(r.site_location?.section ?? "").trim()
        if (s) set.add(s)
      }
      sections = [...set].sort((a, b) => a.localeCompare(b))
    }

    const activeSection =
      requestedSection && sections.includes(requestedSection)
        ? requestedSection
        : sections[0] ?? ""

    if (!activeSection) {
      return NextResponse.json({ sections, sectionName: "", sites: [], balances: [] })
    }

    const [srvRes, balances] = await Promise.all([
      q(supabase)
        .from("surveys")
        .select("id, service_no, beneficiary_name, site_location, site_details")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .eq("site_location->>section", activeSection)
        .order("created_at", { ascending: true })
        .limit(5000),
      getSectionCustodyBalances(supabase, activeSection),
    ])
    if (srvRes.error) throw srvRes.error

    const surveyRows = (srvRes.data ?? []) as Array<{
      id: string
      service_no?: string | null
      beneficiary_name?: string | null
      site_location?: { village?: string } | null
      site_details?: { villageBlock?: string | null; villageSupervisorName?: string | null } | null
    }>
    const surveyIds = surveyRows.map((s) => s.id)
    const mappedBySurvey = new Map<string, string[]>()
    if (surveyIds.length > 0) {
      for (let i = 0; i < surveyIds.length; i += 300) {
        const chunk = surveyIds.slice(i, i + 300)
        const { data: delivRows } = await q(supabase)
          .from("house_material_delivery")
          .select("to_household_id, material_name, qty, serial_nos, status")
          .in("to_household_id", chunk)
          .neq("status", "returned")
        for (const d of (delivRows ?? []) as Array<{
          to_household_id?: string
          material_name?: string
          qty?: number
          serial_nos?: string[]
        }>) {
          const sid = String(d.to_household_id ?? "")
          if (!sid) continue
          const list = mappedBySurvey.get(sid) ?? []
          const snCount = Array.isArray(d.serial_nos) ? d.serial_nos.length : 0
          list.push(
            snCount > 0
              ? `${d.material_name} (${d.serial_nos!.join(", ")})`
              : `${d.material_name} × ${d.qty ?? 0}`,
          )
          mappedBySurvey.set(sid, list)
        }
      }
    }

    const sites = surveyRows.map((s) => ({
      id: s.id,
      serviceNo: String(s.service_no ?? "").trim(),
      beneficiaryName: String(s.beneficiary_name ?? "").trim() || s.id,
      village: String(s.site_location?.village ?? "").trim(),
      villageBlock: String(s.site_details?.villageBlock ?? "").trim(),
      mappedSummary: mappedBySurvey.get(s.id) ?? [],
    }))

    return NextResponse.json({
      sections,
      sectionName: activeSection,
      sites,
      balances,
    })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}

const BodySchema = z.object({
  sectionName: z.string().min(1),
  dryRun: z.boolean().optional(),
  rows: z
    .array(
      z.object({
        rowNumber: z.number(),
        surveyId: z.string().optional(),
        serviceNo: z.string().optional(),
        panelSerials: z.array(z.string()).default([]),
        inverterSerial: z.string().default(""),
        structureSerial: z.string().default(""),
        otherItems: z
          .array(
            z.object({
              materialName: z.string().min(1),
              qty: z.number().positive(),
              unit: z.string().optional(),
            }),
          )
          .default([]),
      }),
    )
    .min(1),
})

type ValidatedRowResult = {
  rowNumber: number
  surveyId: string | null
  serviceNo: string
  beneficiaryName: string
  village: string
  panelSerials: string[]
  inverterSerial: string
  structureSerial: string
  otherItems: Array<{ materialName: string; qty: number; unit: string }>
  errors: string[]
}

export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ["warehouse.create", "warehouse.edit"])
    if (actor.role === "village_supervisor" || actor.role === "installer") {
      return NextResponse.json(
        { error: "Forbidden: only section supervisors, managers, or admins can run Excel site mapping." },
        { status: 403 },
      )
    }
    const body = BodySchema.parse(await request.json())
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const scope = await resolveActorScope(supabase, actor)
    const sectionName = body.sectionName.trim()

    if (scope.mode === "sections" && !scope.sectionNames.includes(sectionName)) {
      return NextResponse.json(
        { error: `Forbidden: you are not assigned to section "${sectionName}".` },
        { status: 403 },
      )
    }

    const [srvRes, balances] = await Promise.all([
      q(supabase)
        .from("surveys")
        .select("id, service_no, beneficiary_name, site_location")
        .eq("project_id", ACTIVE_PROJECT_ID)
        .eq("site_location->>section", sectionName)
        .limit(5000),
      getSectionCustodyBalances(supabase, sectionName),
    ])
    if (srvRes.error) throw srvRes.error

    const surveys = (srvRes.data ?? []) as Array<{
      id: string
      service_no?: string | null
      beneficiary_name?: string | null
      site_location?: { village?: string } | null
    }>
    const byId = new Map<string, (typeof surveys)[number]>()
    const byServiceNo = new Map<string, (typeof surveys)[number]>()
    for (const s of surveys) {
      byId.set(norm(s.id), s)
      if (s.service_no) byServiceNo.set(norm(s.service_no), s)
    }

    // Build available serial & qty pools from this section's received inward stock
    const panelBal = balances.find((b) => isPanelMat(b.materialName))
    const inverterBal = balances.find((b) => isInverterMat(b.materialName))
    const structureBal = balances.find((b) => isStructureMat(b.materialName))
    const panelAvailSet = new Set((panelBal?.availableSerials ?? []).map(norm))
    const inverterAvailSet = new Set((inverterBal?.availableSerials ?? []).map(norm))
    const structureAvailSet = new Set((structureBal?.availableSerials ?? []).map(norm))
    const nonSerialBalByKey = new Map<string, CustodyBalance>()
    for (const b of balances) {
      if (!isPanelMat(b.materialName) && !isInverterMat(b.materialName) && !isStructureMat(b.materialName)) {
        nonSerialBalByKey.set(norm(b.materialName), b)
      }
    }

    const panelUsedInBatch = new Map<string, number>()
    const inverterUsedInBatch = new Map<string, number>()
    const structureUsedInBatch = new Map<string, number>()
    const nonSerialUsedQty = new Map<string, number>()
    const surveyUsedInBatch = new Map<string, number>()

    const validatedRows: ValidatedRowResult[] = []

    for (const r of body.rows) {
      const errors: string[] = []
      const srv =
        (r.surveyId ? byId.get(norm(r.surveyId)) : undefined) ??
        (r.serviceNo ? byServiceNo.get(norm(r.serviceNo)) : undefined)

      if (!srv) {
        errors.push(
          `Location "${r.surveyId || r.serviceNo || "—"}" not found in section "${sectionName}".`,
        )
      } else {
        const prevRow = surveyUsedInBatch.get(srv.id)
        if (prevRow) {
          errors.push(`Duplicate location in upload (also on row ${prevRow}).`)
        } else {
          surveyUsedInBatch.set(srv.id, r.rowNumber)
        }
      }

      const cleanPanels = [...new Set(r.panelSerials.map((s) => s.trim()).filter(Boolean))]
      if (cleanPanels.length === 0) {
        errors.push("At least 1 Panel serial is required.")
      }
      if (!panelBal) {
        errors.push(`No received "${"Solar PV Module"}" stock in section "${sectionName}".`)
      } else {
        for (const sn of cleanPanels) {
          const k = norm(sn)
          if (!panelAvailSet.has(k)) {
            errors.push(`Panel serial "${sn}" is not available in section "${sectionName}" inward stock.`)
          } else if (panelUsedInBatch.has(k)) {
            errors.push(`Duplicate panel serial "${sn}" (also on row ${panelUsedInBatch.get(k)}).`)
          } else {
            panelUsedInBatch.set(k, r.rowNumber)
          }
        }
      }

      const cleanInv = r.inverterSerial.trim()
      if (!cleanInv) {
        errors.push("Inverter serial is required.")
      } else if (!inverterBal) {
        errors.push(`No received "Inverter" stock in section "${sectionName}".`)
      } else {
        const k = norm(cleanInv)
        if (!inverterAvailSet.has(k)) {
          errors.push(`Inverter serial "${cleanInv}" is not available in section "${sectionName}" inward stock.`)
        } else if (inverterUsedInBatch.has(k)) {
          errors.push(`Duplicate inverter serial "${cleanInv}" (also on row ${inverterUsedInBatch.get(k)}).`)
        } else {
          inverterUsedInBatch.set(k, r.rowNumber)
        }
      }

      const cleanStr = r.structureSerial.trim()
      if (!cleanStr) {
        errors.push("Structure serial is required.")
      } else if (!structureBal) {
        errors.push(`No received "Structure" stock in section "${sectionName}".`)
      } else {
        const k = norm(cleanStr)
        if (!structureAvailSet.has(k)) {
          errors.push(`Structure serial "${cleanStr}" is not available in section "${sectionName}" inward stock.`)
        } else if (structureUsedInBatch.has(k)) {
          errors.push(`Duplicate structure serial "${cleanStr}" (also on row ${structureUsedInBatch.get(k)}).`)
        } else {
          structureUsedInBatch.set(k, r.rowNumber)
        }
      }

      // Non-serialized items: NO serial check — validate qty only against available balance if tracked
      const cleanOthers = r.otherItems.map((it) => ({
        materialName: it.materialName.trim(),
        qty: Number(it.qty),
        unit: it.unit?.trim() || "Nos",
      }))
      for (const it of cleanOthers) {
        const key = norm(it.materialName)
        const bal = nonSerialBalByKey.get(key)
        if (bal) {
          const nextTotal = (nonSerialUsedQty.get(key) ?? 0) + it.qty
          if (nextTotal > bal.availableQty) {
            errors.push(
              `Insufficient "${bal.materialName}" stock in section (need ${nextTotal}, available ${bal.availableQty} ${bal.unit}).`,
            )
          } else {
            nonSerialUsedQty.set(key, nextTotal)
          }
        }
      }

      validatedRows.push({
        rowNumber: r.rowNumber,
        surveyId: srv?.id ?? null,
        serviceNo: String(srv?.service_no ?? r.serviceNo ?? ""),
        beneficiaryName: String(srv?.beneficiary_name ?? "").trim(),
        village: String(srv?.site_location?.village ?? "").trim(),
        panelSerials: cleanPanels,
        inverterSerial: cleanInv,
        structureSerial: cleanStr,
        otherItems: cleanOthers,
        errors,
      })
    }

    const errorCount = validatedRows.filter((r) => r.errors.length > 0).length
    if (body.dryRun) {
      return NextResponse.json({
        ok: errorCount === 0,
        sectionName,
        totalRows: validatedRows.length,
        validRows: validatedRows.length - errorCount,
        errorCount,
        rows: validatedRows,
      })
    }

    if (errorCount > 0) {
      return NextResponse.json(
        {
          error: `Fix ${errorCount} invalid row(s) before confirming import.`,
          errorCount,
          rows: validatedRows,
        },
        { status: 400 },
      )
    }

    const panelMatName = panelBal?.materialName ?? "Solar PV Module"
    const panelUnit = panelBal?.unit ?? "Nos"
    const invMatName = inverterBal?.materialName ?? "Inverter"
    const invUnit = inverterBal?.unit ?? "Nos"
    const strMatName = structureBal?.materialName ?? "Structure"
    const strUnit = structureBal?.unit ?? "Nos"

    const deliveryRows: Array<Record<string, unknown>> = []
    const movementEvents: Array<{
      deliveryId: string
      surveyId: string
      materialName: string
      qty: number
      serialNos: string[]
    }> = []

    for (const r of validatedRows) {
      if (!r.surveyId) continue

      const pnlId = makeScopedId("HDL")
      deliveryRows.push({
        id: pnlId,
        from_entity_type: "section_supervisor",
        from_entity_id: actor.userId,
        to_household_id: r.surveyId,
        material_name: panelMatName,
        qty: r.panelSerials.length,
        unit: panelUnit,
        serial_nos: r.panelSerials,
        status: "allocated",
        notes: `Excel mapped from section "${sectionName}"`,
      })
      movementEvents.push({
        deliveryId: pnlId,
        surveyId: r.surveyId,
        materialName: panelMatName,
        qty: r.panelSerials.length,
        serialNos: r.panelSerials,
      })

      const invId = makeScopedId("HDL")
      deliveryRows.push({
        id: invId,
        from_entity_type: "section_supervisor",
        from_entity_id: actor.userId,
        to_household_id: r.surveyId,
        material_name: invMatName,
        qty: 1,
        unit: invUnit,
        serial_nos: [r.inverterSerial],
        status: "allocated",
        notes: `Excel mapped from section "${sectionName}"`,
      })
      movementEvents.push({
        deliveryId: invId,
        surveyId: r.surveyId,
        materialName: invMatName,
        qty: 1,
        serialNos: [r.inverterSerial],
      })

      const strId = makeScopedId("HDL")
      deliveryRows.push({
        id: strId,
        from_entity_type: "section_supervisor",
        from_entity_id: actor.userId,
        to_household_id: r.surveyId,
        material_name: strMatName,
        qty: 1,
        unit: strUnit,
        serial_nos: [r.structureSerial],
        status: "allocated",
        notes: `Excel mapped from section "${sectionName}"`,
      })
      movementEvents.push({
        deliveryId: strId,
        surveyId: r.surveyId,
        materialName: strMatName,
        qty: 1,
        serialNos: [r.structureSerial],
      })

      for (const it of r.otherItems) {
        const oid = makeScopedId("HDL")
        const bal = nonSerialBalByKey.get(norm(it.materialName))
        deliveryRows.push({
          id: oid,
          from_entity_type: "section_supervisor",
          from_entity_id: actor.userId,
          to_household_id: r.surveyId,
          material_name: bal?.materialName ?? it.materialName,
          qty: it.qty,
          unit: bal?.unit ?? it.unit,
          serial_nos: [],
          status: "allocated",
          notes: `Excel mapped from section "${sectionName}" (no serial)`,
        })
        movementEvents.push({
          deliveryId: oid,
          surveyId: r.surveyId,
          materialName: bal?.materialName ?? it.materialName,
          qty: it.qty,
          serialNos: [],
        })
      }
    }

    // Batch insert deliveries into pure V1 `house_material_delivery`
    for (let i = 0; i < deliveryRows.length; i += 100) {
      const chunk = deliveryRows.slice(i, i + 100)
      const { error: insErr } = await q(supabase).from("house_material_delivery").insert(chunk)
      if (insErr) throw insErr
    }

    for (const ev of movementEvents) {
      await recordMovementEvent(supabase, {
        deliveryId: ev.deliveryId,
        eventType: "allocated_to_site",
        fromHouseholdId: `SECTION:${sectionName}`,
        toHouseholdId: ev.surveyId,
        materialName: ev.materialName,
        qty: ev.qty,
        serialNos: ev.serialNos,
        notes: `Excel mapping from section "${sectionName}"`,
        actorId: actor.userId,
      })
    }

    return NextResponse.json({
      ok: true,
      sectionName,
      mappedSites: validatedRows.length,
      createdDeliveries: deliveryRows.length,
    })
  } catch (error) {
    return NextResponse.json({ error: messageFromError(error) }, { status: httpStatusFromError(error) })
  }
}
