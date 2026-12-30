import { NextResponse } from 'next/server'
import { assertModuleCreateOrEdit } from '@/lib/server/authz'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { recordMovementEvent } from '@/lib/server/material-custody-db'
import { mergePostInstallWorkflowIntoQualityCheck } from '@/lib/installation-post-workflow'
import { finalizeInstallationFromUploadedFiles } from '@/lib/supabase/installations-finalize-server'
import type { CreateInstallationInput, Installation, InstallationPhotoMeta, Material } from '@/lib/store/installations'

type FinalizeBody = {
  installationId: string
  input: CreateInstallationInput
  payload: { materials: Material[]; photos: InstallationPhotoMeta[] }
  uploadedFiles: Record<string, string>
  isUpdate?: boolean
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object') {
    const maybe = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
    const parts = [maybe.message, maybe.details, maybe.hint, maybe.code].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    )
    if (parts.length > 0) return parts.join(' | ')
  }
  return 'Failed to finalize installation'
}

function getErrorStatus(error: unknown): number {
  const message = getErrorMessage(error).toLowerCase()
  if (message.includes('unauthorized')) return 401
  if (message.includes('forbidden')) return 403
  if (message.includes('missing') || message.includes('invalid')) return 400
  return 500
}

export async function POST(request: Request) {
  try {
    const actor = await assertModuleCreateOrEdit(request, 'installations')
    const body = (await request.json()) as FinalizeBody
    if (!body?.installationId || !body?.input || !body?.payload) {
      throw new Error('Missing installationId, input, or payload')
    }
    const inputForFinalize: CreateInstallationInput = { ...body.input }
    if (actor.role === 'installer' && !inputForFinalize.engineerId?.trim()) {
      inputForFinalize.engineerId = actor.userId
      if (!inputForFinalize.engineerName?.trim()) {
        try {
          const supabase = createSupabaseServerClient({ useServiceRole: true })
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const q = (client: any): { from: (table: string) => any } => client as unknown as { from: (table: string) => any }
          const { data: prof } = await q(supabase)
            .from('profiles')
            .select('name')
            .eq('id', actor.userId)
            .maybeSingle()
          if (prof?.name) inputForFinalize.engineerName = String(prof.name).trim()
        } catch {
          // ignore profile name lookup failure
        }
      }
    }
    const installation = await finalizeInstallationFromUploadedFiles({
      installationId: body.installationId,
      input: inputForFinalize,
      payload: body.payload,
      uploadedFiles: body.uploadedFiles ?? {},
      isUpdate: !!body.isUpdate,
      actorId: actor.userId,
    })

    // Mark any mapped site deliveries in house_material_delivery as installed
    if (installation.surveyId) {
      try {
        const supabase = createSupabaseServerClient({ useServiceRole: true })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const q = (client: any): { from: (table: string) => any } => client as unknown as { from: (table: string) => any }
        const { data: mappedRows } = await q(supabase)
          .from('house_material_delivery')
          .select('id, material_name, qty, serial_nos')
          .eq('to_household_id', installation.surveyId)
          .in('status', ['allocated', 'delivered', 'in_transit'])
        const deliveries = (mappedRows ?? []) as Array<{
          id: string
          material_name: string
          qty: number
          serial_nos?: string[] | null
        }>
        if (deliveries.length > 0) {
          await q(supabase)
            .from('house_material_delivery')
            .update({ status: 'installed', installed_ref_id: installation.id })
            .in('id', deliveries.map((d) => d.id))
          for (const d of deliveries) {
            await recordMovementEvent(supabase, {
              deliveryId: d.id,
              eventType: 'installed',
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
        if (!body.isUpdate) {
          const { data: srv } = await q(supabase)
            .from('surveys')
            .select('site_details')
            .eq('id', installation.surveyId)
            .maybeSingle()
          const coordinatorId = String(srv?.site_details?.villageSupervisorId ?? '').trim()
          if (coordinatorId) {
            const alertedAt = new Date().toISOString()
            const nextQualityCheck = mergePostInstallWorkflowIntoQualityCheck(
              installation.qualityCheck,
              { coordinatorId, coordinatorAlertedAt: alertedAt },
            )
            await q(supabase)
              .from('installations')
              .update({ quality_check: nextQualityCheck })
              .eq('id', installation.id)
            installation.qualityCheck = nextQualityCheck as typeof installation.qualityCheck
          }
        }
      } catch (matErr) {
        console.warn('[installations/finalize] material/alert auto-sync skipped:', matErr)
      }
    }

    return NextResponse.json({ installation })
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: getErrorStatus(error) })
  }
}
