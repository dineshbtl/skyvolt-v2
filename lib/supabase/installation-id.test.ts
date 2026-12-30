import { describe, expect, it } from 'vitest'
import {
  installationIdForInsertAttempt,
  maxPureInstallationSequence,
  nextPureInstallationIdFromExisting,
} from '@/lib/supabase/installation-id'

describe('installation-id', () => {
  it('ignores timestamp-suffixed legacy ids when computing the next pure sequence', () => {
    const ids = ['INST-99_20260609-122846', 'INST-015', 'INST-001', 'INST-84729']
    expect(maxPureInstallationSequence(ids)).toBe(84729)
    expect(nextPureInstallationIdFromExisting(ids)).toBe('INST-84730')
  })

  it('uses timestamp suffix on retry attempts', () => {
    const id = installationIdForInsertAttempt('INST-100', 1, new Date('2026-06-12T12:30:45Z'))
    expect(id).toMatch(/^INST-100_20260612-123045$/)
  })
})
