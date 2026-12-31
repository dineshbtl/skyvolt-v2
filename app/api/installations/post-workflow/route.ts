import { NextResponse } from 'next/server'
import { assertAnyPermission } from '@/lib/server/authz'
import { resolveActorScope } from '@/lib/server/location-scope'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { syncInstallationActivityLogServer } from '@/lib/supabase/installations-server'
import {
  extractPostInstallWorkflow,
  getEffectivePostInstallStage,
  getPostInstallStageMeta,
  isReasonableStage,
  mergePostInstallWorkflowIntoQualityCheck,
  type PostInstallWorkflowAction,
  type StageReason,
  type StageReasonStage,
} from '@/lib/installation-post-workflow'
import type { Installation, InstallationActivityEvent } from '@/lib/store/installations'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const ALLOWED_ROLES = new Set(['admin', 'manager', 'supervisor', 'village_supervisor'])

const VALID_ACTIONS = new Set<PostInstallWorkflowAction>([
  'mark_completed',
  'dcr_completed',
  'portal_updated',
  'otp_completed',
  'add_reason',
])

export async function POST(request: Request) {
  try {
    const actor = await assertAnyPermission(request, ['installations.edit', 'update_installations'])
    if (!ALLOWED_ROLES.has(actor.role)) {
      return NextResponse.json(
        { error: 'Forbidden: only coordinator, section supervisor, manager, or admin can update post-installation workflow.' },
        { status: 403 },
      )
    }

    const body = (await request.json().catch(() => ({}))) as {
      installationId?: string
      action?: PostInstallWorkflowAction
      dcrNumber?: string
      reason?: string
      stage?: StageReasonStage
    }

    const installationId = String(body.installationId ?? '').trim()
    const action = body.action
    const dcrNumber = String(body.dcrNumber ?? '').trim()
    const reasonText = String(body.reason ?? '').trim()

    if (!installationId || !action || !VALID_ACTIONS.has(action)) {
      return NextResponse.json(
        { error: 'Valid installationId and action are required.' },
        { status: 400 },
      )
    }

    if (action === 'dcr_completed' && !dcrNumber) {
      return NextResponse.json(
        { error: 'DCR number is required to mark DCR as completed.' },
        { status: 400 },
      )
    }

    if (action === 'add_reason' && !reasonText) {
      return NextResponse.json(
        { error: 'Please enter the reason why this stage is pending.' },
        { status: 400 },
      )
    }

    if (action === 'add_reason' && reasonText.length > 500) {
      return NextResponse.json(
        { error: 'Reason must be 500 characters or fewer.' },
        { status: 400 },
      )
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })

    const { data: current, error: fetchErr } = await q(supabase)
      .from('installations')
      .select('*')
      .eq('id', installationId)
      .maybeSingle()
    if (fetchErr) throw fetchErr
    if (!current) {
      return NextResponse.json({ error: 'Installation not found.' }, { status: 404 })
    }

    // Scope check for village_supervisor & section supervisor
    if (actor.role === 'village_supervisor' || actor.role === 'supervisor') {
      if (!current.survey_id) {
        return NextResponse.json({ error: 'Forbidden: installation has no linked survey.' }, { status: 403 })
      }
      const { data: survey } = await q(supabase)
        .from('surveys')
        .select('site_location, site_details')
        .eq('id', current.survey_id)
        .maybeSingle()
      const scope = await resolveActorScope(supabase, actor)
      if (scope.mode === 'village_supervisor') {
        const assignedCoordId = String(survey?.site_details?.villageSupervisorId ?? '').trim()
        if (assignedCoordId !== actor.userId) {
          return NextResponse.json(
            { error: 'Forbidden: this installation is not assigned to you.' },
            { status: 403 },
          )
        }
      } else if (scope.mode === 'sections') {
        const sectionName = String(survey?.site_location?.section ?? '').trim()
        if (!sectionName || !scope.sectionNames.includes(sectionName)) {
          return NextResponse.json(
            { error: 'Forbidden: this installation is outside your assigned section.' },
            { status: 403 },
          )
        }
      }
    }

    let actorName = actor.userId
    try {
      const { data: prof } = await q(supabase)
        .from('profiles')
        .select('name')
        .eq('id', actor.userId)
        .maybeSingle()
      if (prof?.name) actorName = String(prof.name).trim()
    } catch {
      // fallback to id
    }

    const now = new Date().toISOString()
    const prevWf = extractPostInstallWorkflow(current.quality_check) ?? {}
    const updates: Record<string, unknown> = {}
    let message = ''
    let eventAction: InstallationActivityEvent['action'] = 'status_changed'
    let meta: Record<string, unknown> = { action }

    if (action === 'mark_completed') {
      updates.status = 'completed'
      if (!current.completed_at) updates.completed_at = now
      updates.quality_check = mergePostInstallWorkflowIntoQualityCheck(current.quality_check, {
        stage: prevWf.stage && prevWf.stage !== 'dcr_pending' ? prevWf.stage : 'dcr_pending',
        completedAt: now,
        completedBy: actor.userId,
        completedByName: actorName,
      })
      message = `Marked completed by ${actorName}. Ready to create DCR.`
      meta = { from: current.status, to: 'completed', stage: 'dcr_pending' }
    } else if (action === 'dcr_completed') {
      if (current.status !== 'completed' && current.status !== 'inspection_pending') {
        return NextResponse.json(
          { error: 'Mark the installation as completed before recording DCR.' },
          { status: 400 },
        )
      }
      updates.quality_check = mergePostInstallWorkflowIntoQualityCheck(current.quality_check, {
        stage: 'portal_pending',
        dcrNumber,
        dcrCompletedAt: now,
        dcrCompletedBy: actor.userId,
        dcrCompletedByName: actorName,
      })
      message = `DCR completed (${dcrNumber}) by ${actorName}. Pending in portal update.`
      eventAction = 'quality_checked'
      meta = { stage: 'portal_pending', dcrNumber }
    } else if (action === 'portal_updated') {
      if (!prevWf.dcrNumber && prevWf.stage !== 'portal_pending' && prevWf.stage !== 'otp_pending') {
        return NextResponse.json(
          { error: 'Complete DCR before marking portal as updated.' },
          { status: 400 },
        )
      }
      updates.quality_check = mergePostInstallWorkflowIntoQualityCheck(current.quality_check, {
        stage: 'otp_pending',
        portalUpdatedAt: now,
        portalUpdatedBy: actor.userId,
        portalUpdatedByName: actorName,
      })
      message = `Portal updated by ${actorName}. OTP pending.`
      eventAction = 'quality_checked'
      meta = { stage: 'otp_pending', dcrNumber: prevWf.dcrNumber }
    } else if (action === 'add_reason') {
      const effectiveStage = getEffectivePostInstallStage(current.status, current.quality_check)
      const targetStage =
        body.stage && isReasonableStage(body.stage)
          ? body.stage
          : isReasonableStage(effectiveStage)
            ? effectiveStage
            : null
      if (!targetStage) {
        return NextResponse.json(
          { error: 'Pending reasons can only be added for DCR Pending, Portal Pending, or OTP Pending stages.' },
          { status: 400 },
        )
      }
      const reasonEntry: StageReason = {
        stage: targetStage,
        reason: reasonText,
        createdAt: now,
        createdBy: actor.userId,
        createdByName: actorName,
      }
      const prevReasons = prevWf.pendingReasons ?? {}
      const prevHistory = Array.isArray(prevWf.reasonHistory) ? prevWf.reasonHistory : []
      updates.quality_check = mergePostInstallWorkflowIntoQualityCheck(current.quality_check, {
        pendingReasons: {
          ...prevReasons,
          [targetStage]: reasonEntry,
        },
        reasonHistory: [...prevHistory, reasonEntry],
      })
      const stageLabel = getPostInstallStageMeta(targetStage).shortLabel
      message = `${stageLabel} pending reason added by ${actorName}: ${reasonText}`
      eventAction = 'quality_checked'
      meta = { stage: targetStage, pendingReason: reasonText }
    } else if (action === 'otp_completed') {
      if (!prevWf.portalUpdatedAt && prevWf.stage !== 'otp_pending' && prevWf.stage !== 'all_done') {
        return NextResponse.json(
          { error: 'Mark portal updated before completing OTP.' },
          { status: 400 },
        )
      }
      updates.status = 'completed'
      if (!current.completed_at) updates.completed_at = now
      updates.quality_check = mergePostInstallWorkflowIntoQualityCheck(current.quality_check, {
        stage: 'all_done',
        otpCompletedAt: now,
        otpCompletedBy: actor.userId,
        otpCompletedByName: actorName,
      })
      message = `OTP completed by ${actorName}. All done for this house.`
      eventAction = 'quality_checked'
      meta = { stage: 'all_done', dcrNumber: prevWf.dcrNumber }
    }

    const event: InstallationActivityEvent = {
      at: now,
      actorId: actor.userId,
      actorName,
      action: eventAction,
      message,
      meta,
    }
    const prevActivity = Array.isArray(current.activity) ? (current.activity as InstallationActivityEvent[]) : []
    updates.activity = [...prevActivity, event]

    const { data: updatedRow, error: updErr } = await q(supabase)
      .from('installations')
      .update(updates)
      .eq('id', installationId)
      .select()
      .single()
    if (updErr) throw updErr

    const installation: Installation = {
      id: updatedRow.id,
      projectId: updatedRow.project_id ?? undefined,
      surveyId: updatedRow.survey_id ?? undefined,
      customerName: updatedRow.customer_name,
      address: updatedRow.address,
      engineerName: updatedRow.engineer_name ?? undefined,
      engineerId: updatedRow.engineer_id ?? undefined,
      status: updatedRow.status,
      startedAt: updatedRow.started_at ?? undefined,
      completedAt: updatedRow.completed_at ?? undefined,
      materials: updatedRow.materials ?? [],
      photos: updatedRow.photos ?? [],
      createdAt: updatedRow.created_at,
      visitType: updatedRow.visit_type ?? undefined,
      arrivalTime: updatedRow.arrival_time ?? undefined,
      departureTime: updatedRow.departure_time ?? undefined,
      siteAccessible: updatedRow.site_accessible ?? undefined,
      siteGps: updatedRow.site_gps ?? undefined,
      installationChecklist: updatedRow.installation_checklist ?? undefined,
      commissioningData: updatedRow.commissioning_data ?? undefined,
      qualityCheck: updatedRow.quality_check ?? undefined,
      faultReport: updatedRow.fault_report ?? undefined,
      signatureUrl: updatedRow.signature_url ?? undefined,
      declarationConfirmed: updatedRow.declaration_confirmed ?? undefined,
      submittedAt: updatedRow.submitted_at ?? undefined,
      activity: updatedRow.activity ?? [],
    }

    try {
      await syncInstallationActivityLogServer(supabase, installation, event)
    } catch {
      // non-blocking
    }

    return NextResponse.json({ installation })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to update post-installation workflow'
    const lower = message.toLowerCase()
    const status = lower.includes('unauthorized') ? 401 : lower.includes('forbidden') ? 403 : 500
    return NextResponse.json({ error: message }, { status })
  }
}
