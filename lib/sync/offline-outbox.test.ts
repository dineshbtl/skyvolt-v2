import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PendingMutation } from '@/lib/sync/types'

vi.mock('@/lib/sync/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/sync/types')>()
  return {
    ...actual,
    dispatchSyncChange: vi.fn(),
  }
})

import {
  groupPendingMutations,
  isAuthSessionError,
  isRetryableNetworkError,
  shouldQueueInsteadOfThrow,
} from '@/lib/sync/offline-outbox'

describe('offline-outbox helpers', () => {
  it('isRetryableNetworkError detects offline and abort', () => {
    vi.stubGlobal('navigator', { onLine: false })
    expect(isRetryableNetworkError(new Error('anything'))).toBe(true)

    vi.stubGlobal('navigator', { onLine: true })
    expect(isRetryableNetworkError(new DOMException('aborted', 'AbortError'))).toBe(true)
    expect(isRetryableNetworkError(new Error('Failed to fetch'))).toBe(true)
    expect(isRetryableNetworkError(new Error('Service number duplicate'))).toBe(false)
  })

  it('isAuthSessionError detects sign-in messages', () => {
    expect(isAuthSessionError(new Error('Please sign in again to continue.'))).toBe(true)
    expect(isAuthSessionError(new Error('validation failed'))).toBe(false)
  })

  it('shouldQueueInsteadOfThrow mirrors retryable errors', () => {
    expect(shouldQueueInsteadOfThrow(new Error('network timeout'))).toBe(true)
    expect(shouldQueueInsteadOfThrow(new Error('validation failed'))).toBe(false)
  })

  it('shouldQueueInsteadOfThrow queues auth errors when cached user exists', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) =>
          key === 'solarepc.currentUser' ? JSON.stringify({ id: 'USR-001' }) : null,
      },
    })
    expect(shouldQueueInsteadOfThrow(new Error('Please sign in again to continue.'))).toBe(true)
    vi.unstubAllGlobals()
  })

  it('groupPendingMutations splits by status', () => {
    const list: PendingMutation[] = [
      {
        id: '1',
        type: 'survey_create',
        payload: {} as PendingMutation['payload'],
        status: 'failed',
        attempts: 3,
        createdAt: 'a',
        updatedAt: 'a',
      },
      {
        id: '2',
        type: 'survey_create',
        payload: {} as PendingMutation['payload'],
        status: 'pending',
        attempts: 0,
        createdAt: 'b',
        updatedAt: 'b',
      },
      {
        id: '3',
        type: 'installation_create',
        payload: {} as PendingMutation['payload'],
        status: 'syncing',
        attempts: 1,
        createdAt: 'c',
        updatedAt: 'c',
      },
    ]
    const grouped = groupPendingMutations(list)
    expect(grouped.failed).toHaveLength(1)
    expect(grouped.waiting).toHaveLength(1)
    expect(grouped.uploading).toHaveLength(1)
  })
})
