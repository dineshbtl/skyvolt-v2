/**
 * Pure V1 post-installation coordinator workflow stored inside
 * `installations.quality_check.postInstallWorkflow` (zero extra DB tables/columns).
 *
 * Stages:
 *   pending/in_progress          -> "awaiting_completion" ("Installation raised" alert -> "Mark Completed")
 *   completed (no DCR yet)       -> "dcr_pending"         ("Ready to create DCR" -> "DCR Completed" + DCR #)
 *   completed + DCR saved        -> "portal_pending"      ("Pending in Portal Update" -> "Portal Updated")
 *   completed + portal updated   -> "otp_pending"         ("OTP Pending" -> "OTP Completed")
 *   completed + OTP completed    -> "all_done"            ("All Done")
 */

export type PostInstallStage =
  | 'awaiting_completion'
  | 'dcr_pending'
  | 'portal_pending'
  | 'otp_pending'
  | 'all_done'

export type StageReasonStage = 'dcr_pending' | 'portal_pending' | 'otp_pending'

export type StageReason = {
  stage: StageReasonStage
  reason: string
  createdAt: string
  createdBy?: string
  createdByName?: string
}

export type PostInstallWorkflowAction =
  | 'mark_completed'
  | 'dcr_completed'
  | 'portal_updated'
  | 'otp_completed'
  | 'add_reason'

export type PostInstallWorkflow = {
  stage?: Exclude<PostInstallStage, 'awaiting_completion'>
  dcrNumber?: string
  dcrCompletedAt?: string
  dcrCompletedBy?: string
  dcrCompletedByName?: string
  portalUpdatedAt?: string
  portalUpdatedBy?: string
  portalUpdatedByName?: string
  otpCompletedAt?: string
  otpCompletedBy?: string
  otpCompletedByName?: string
  completedAt?: string
  completedBy?: string
  completedByName?: string
  coordinatorId?: string
  coordinatorAlertedAt?: string
  pendingReasons?: Partial<Record<StageReasonStage, StageReason>>
  reasonHistory?: StageReason[]
}

export function isReasonableStage(stage: PostInstallStage): stage is StageReasonStage {
  return stage === 'dcr_pending' || stage === 'portal_pending' || stage === 'otp_pending'
}

export function getActiveStageReason(
  wf: PostInstallWorkflow | undefined,
  stage: PostInstallStage,
): StageReason | undefined {
  if (!wf?.pendingReasons || !isReasonableStage(stage)) return undefined
  return wf.pendingReasons[stage]
}

export const ALERTS_REFRESH_EVENT = 'solarepc:alerts-refresh'

export function dispatchAlertsRefresh(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(ALERTS_REFRESH_EVENT))
}

export function extractPostInstallWorkflow(qualityCheck: unknown): PostInstallWorkflow | undefined {
  if (!qualityCheck || typeof qualityCheck !== 'object' || Array.isArray(qualityCheck)) {
    return undefined
  }
  const raw = (qualityCheck as Record<string, unknown>).postInstallWorkflow
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }
  return raw as PostInstallWorkflow
}

export function mergePostInstallWorkflowIntoQualityCheck(
  qualityCheck: unknown,
  patch: Partial<PostInstallWorkflow>,
): Record<string, unknown> {
  const base =
    qualityCheck && typeof qualityCheck === 'object' && !Array.isArray(qualityCheck)
      ? { ...(qualityCheck as Record<string, unknown>) }
      : {}
  const prev = extractPostInstallWorkflow(base) ?? {}
  return {
    ...base,
    postInstallWorkflow: {
      ...prev,
      ...patch,
    },
  }
}

export function getEffectivePostInstallStage(
  installationStatus: string | undefined | null,
  qualityCheck: unknown,
): PostInstallStage {
  const status = String(installationStatus ?? '').trim().toLowerCase()
  if (status === 'pending' || status === 'in_progress' || !status) {
    return 'awaiting_completion'
  }
  const wf = extractPostInstallWorkflow(qualityCheck)
  if (wf?.otpCompletedAt || wf?.stage === 'all_done') return 'all_done'
  if (wf?.portalUpdatedAt || wf?.stage === 'otp_pending') return 'otp_pending'
  if (wf?.dcrCompletedAt || (wf?.dcrNumber && wf.dcrNumber.trim()) || wf?.stage === 'portal_pending') {
    return 'portal_pending'
  }
  return 'dcr_pending'
}

export function getPostInstallStageMeta(stage: PostInstallStage): {
  label: string
  shortLabel: string
  badgeClass: string
  nextActionLabel?: string
} {
  switch (stage) {
    case 'awaiting_completion':
      return {
        label: 'Installation Raised (In Progress)',
        shortLabel: 'In Progress',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
        nextActionLabel: 'Mark Completed',
      }
    case 'dcr_pending':
      return {
        label: 'Ready to create DCR',
        shortLabel: 'DCR Pending',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-200',
        nextActionLabel: 'DCR Completed',
      }
    case 'portal_pending':
      return {
        label: 'Pending in Portal Update',
        shortLabel: 'Portal Pending',
        badgeClass: 'bg-purple-100 text-purple-800 border-purple-200',
        nextActionLabel: 'Portal Updated',
      }
    case 'otp_pending':
      return {
        label: 'OTP Pending',
        shortLabel: 'OTP Pending',
        badgeClass: 'bg-orange-100 text-orange-800 border-orange-200',
        nextActionLabel: 'OTP Completed',
      }
    case 'all_done':
      return {
        label: 'All Done',
        shortLabel: 'All Done',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      }
  }
}
