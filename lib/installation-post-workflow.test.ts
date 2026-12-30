import { describe, expect, it } from 'vitest'
import {
  extractPostInstallWorkflow,
  getEffectivePostInstallStage,
  getPostInstallStageMeta,
  mergePostInstallWorkflowIntoQualityCheck,
} from './installation-post-workflow'

describe('installation-post-workflow', () => {
  it('progresses through all stages in exact order', () => {
    expect(getEffectivePostInstallStage('pending', {})).toBe('awaiting_completion')
    expect(getEffectivePostInstallStage('in_progress', {})).toBe('awaiting_completion')
    expect(getEffectivePostInstallStage('completed', {})).toBe('dcr_pending')

    const afterDcr = mergePostInstallWorkflowIntoQualityCheck(
      { systemPerformance: 'normal', notes: 'OK' },
      { stage: 'portal_pending', dcrNumber: 'DCR-2026-001', dcrCompletedAt: '2026-12-29T08:00:00Z' },
    )
    expect(afterDcr.systemPerformance).toBe('normal')
    expect(afterDcr.notes).toBe('OK')
    expect(getEffectivePostInstallStage('completed', afterDcr)).toBe('portal_pending')
    expect(extractPostInstallWorkflow(afterDcr)?.dcrNumber).toBe('DCR-2026-001')

    const afterPortal = mergePostInstallWorkflowIntoQualityCheck(afterDcr, {
      stage: 'otp_pending',
      portalUpdatedAt: '2026-12-29T08:10:00Z',
    })
    expect(extractPostInstallWorkflow(afterPortal)?.dcrNumber).toBe('DCR-2026-001')
    expect(getEffectivePostInstallStage('completed', afterPortal)).toBe('otp_pending')

    const afterOtp = mergePostInstallWorkflowIntoQualityCheck(afterPortal, {
      stage: 'all_done',
      otpCompletedAt: '2026-12-29T08:20:00Z',
    })
    expect(getEffectivePostInstallStage('completed', afterOtp)).toBe('all_done')
    expect(extractPostInstallWorkflow(afterOtp)?.dcrNumber).toBe('DCR-2026-001')
  })

  it('exposes the expected stage labels and button copy', () => {
    expect(getPostInstallStageMeta('awaiting_completion').nextActionLabel).toBe('Mark Completed')
    expect(getPostInstallStageMeta('dcr_pending').label).toBe('Ready to create DCR')
    expect(getPostInstallStageMeta('dcr_pending').nextActionLabel).toBe('DCR Completed')
    expect(getPostInstallStageMeta('portal_pending').label).toBe('Pending in Portal Update')
    expect(getPostInstallStageMeta('portal_pending').nextActionLabel).toBe('Portal Updated')
    expect(getPostInstallStageMeta('otp_pending').label).toBe('OTP Pending')
    expect(getPostInstallStageMeta('otp_pending').nextActionLabel).toBe('OTP Completed')
    expect(getPostInstallStageMeta('all_done').label).toBe('All Done')
    expect(getPostInstallStageMeta('all_done').nextActionLabel).toBeUndefined()
  })
})
