import { NextResponse } from 'next/server'
import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'
import { tryResolveAuthenticatedActor } from '@/lib/server/authz'
import { resolveActorScope } from '@/lib/server/location-scope'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  extractPostInstallWorkflow,
  getActiveStageReason,
  getEffectivePostInstallStage,
  getPostInstallStageMeta,
  type PostInstallStage,
} from '@/lib/installation-post-workflow'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const ALERT_ROLES = new Set(['village_supervisor', 'supervisor', 'manager', 'admin'])

export type InstallationAlertItem = {
  id: string
  surveyId?: string
  customerName: string
  status: string
  stage: PostInstallStage
  stageLabel: string
  nextActionLabel?: string
  dcrNumber?: string
  pendingReason?: string
  pendingReasonBy?: string
  pendingReasonAt?: string
  engineerName?: string
  createdAt: string
}

export type PostInstallStageCounts = {
  awaitingCompletion: number
  dcrPending: number
  portalPending: number
  otpPending: number
  allDone: number
}

const EMPTY_STAGE_COUNTS: PostInstallStageCounts = {
  awaitingCompletion: 0,
  dcrPending: 0,
  portalPending: 0,
  otpPending: 0,
  allDone: 0,
}

const STAGE_PRIORITY: Record<PostInstallStage, number> = {
  awaiting_completion: 0,
  dcr_pending: 1,
  portal_pending: 2,
  otp_pending: 3,
  all_done: 4,
}

export async function GET(request: Request) {
  try {
    const actor = await tryResolveAuthenticatedActor(request)
    if (!actor || !ALERT_ROLES.has(actor.role)) {
      return NextResponse.json(
        { count: 0, pendingCount: 0, stageCounts: EMPTY_STAGE_COUNTS, items: [] },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })
    let scopedSurveyIds: string[] | null = null

    if (actor.role === 'village_supervisor' || actor.role === 'supervisor') {
      const scope = await resolveActorScope(supabase, actor)
      if (scope.mode === 'village_supervisor') {
        const { data: srvRows } = await q(supabase)
          .from('surveys')
          .select('id')
          .eq('project_id', ACTIVE_PROJECT_ID)
          .eq('site_details->>villageSupervisorId', scope.userId)
        scopedSurveyIds = ((srvRows ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)
        if (scopedSurveyIds.length === 0) {
          return NextResponse.json(
            { count: 0, pendingCount: 0, stageCounts: EMPTY_STAGE_COUNTS, items: [] },
            { headers: { 'Cache-Control': 'private, no-store' } },
          )
        }
      } else if (scope.mode === 'sections') {
        if (scope.sectionNames.length === 0) {
          return NextResponse.json(
            { count: 0, pendingCount: 0, stageCounts: EMPTY_STAGE_COUNTS, items: [] },
            { headers: { 'Cache-Control': 'private, no-store' } },
          )
        }
        const { data: srvRows } = await q(supabase)
          .from('surveys')
          .select('id')
          .eq('project_id', ACTIVE_PROJECT_ID)
          .in('site_location->>section', scope.sectionNames)
        scopedSurveyIds = ((srvRows ?? []) as Array<{ id: string }>).map((r) => r.id).filter(Boolean)
        if (scopedSurveyIds.length === 0) {
          return NextResponse.json(
            { count: 0, pendingCount: 0, stageCounts: EMPTY_STAGE_COUNTS, items: [] },
            { headers: { 'Cache-Control': 'private, no-store' } },
          )
        }
      }
    }

    let query = q(supabase)
      .from('installations')
      .select('id, survey_id, customer_name, status, engineer_name, quality_check, created_at')
      .eq('project_id', ACTIVE_PROJECT_ID)
      .order('created_at', { ascending: false })
      .limit(1000)

    if (scopedSurveyIds) {
      query = query.in('survey_id', scopedSurveyIds)
    }

    const { data, error } = await query
    if (error) throw error

    const stageCounts: PostInstallStageCounts = { ...EMPTY_STAGE_COUNTS }
    const items: InstallationAlertItem[] = []
    for (const row of (data ?? []) as Array<{
      id: string
      survey_id?: string | null
      customer_name: string
      status: string
      engineer_name?: string | null
      quality_check?: unknown
      created_at: string
    }>) {
      const stage = getEffectivePostInstallStage(row.status, row.quality_check)
      if (stage === 'awaiting_completion') stageCounts.awaitingCompletion += 1
      else if (stage === 'dcr_pending') stageCounts.dcrPending += 1
      else if (stage === 'portal_pending') stageCounts.portalPending += 1
      else if (stage === 'otp_pending') stageCounts.otpPending += 1
      else if (stage === 'all_done') {
        stageCounts.allDone += 1
        continue
      }
      const meta = getPostInstallStageMeta(stage)
      const wf = extractPostInstallWorkflow(row.quality_check)
      const activeReason = getActiveStageReason(wf, stage)
      items.push({
        id: row.id,
        surveyId: row.survey_id ?? undefined,
        customerName: row.customer_name,
        status: row.status,
        stage,
        stageLabel: meta.label,
        nextActionLabel: meta.nextActionLabel,
        dcrNumber: wf?.dcrNumber,
        pendingReason: activeReason?.reason,
        pendingReasonBy: activeReason?.createdByName,
        pendingReasonAt: activeReason?.createdAt,
        engineerName: row.engineer_name ?? undefined,
        createdAt: row.created_at,
      })
    }

    items.sort((a, b) => {
      const pa = STAGE_PRIORITY[a.stage]
      const pb = STAGE_PRIORITY[b.stage]
      if (pa !== pb) return pa - pb
      return Date.parse(b.createdAt) - Date.parse(a.createdAt)
    })

    const pendingCount = stageCounts.awaitingCompletion
    return NextResponse.json(
      { count: items.length, pendingCount, stageCounts, items: items.slice(0, 200) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load installation alerts'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
