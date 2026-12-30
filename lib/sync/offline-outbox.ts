'use client'

import { offlineDB } from '@/lib/data/offline-db'
import type {
  GroupedPendingMutations,
  InstallationMutationPayload,
  PendingBlob,
  PendingMutation,
  SurveyCreatePayload,
  SurveyUpdatePayload,
  SyncHistoryEntry,
} from '@/lib/sync/types'
import { dispatchSyncChange } from '@/lib/sync/types'
import type { SurveyUploadKeys } from '@/lib/store/surveys'
import { compressBlobForUpload } from '@/lib/sync/compress-for-upload'

function newId(): string {
  return `mut_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

function newBlobId(): string {
  return `blob_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

export async function listPendingMutations(): Promise<PendingMutation[]> {
  const all = await offlineDB.getAll<PendingMutation>('pendingMutations')
  return all
    .filter((m) => m.status === 'pending' || m.status === 'syncing' || m.status === 'failed')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function countPendingMutations(): Promise<number> {
  return (await listPendingMutations()).length
}

/** Count photo blobs awaiting upload across all pending mutations. */
export async function countPendingPhotoBlobs(): Promise<{ total: number; uploaded: number }> {
  const mutations = await listPendingMutations()
  let total = 0
  let uploaded = 0
  for (const m of mutations) {
    const blobs = await getMutationBlobs(m.id)
    total += blobs.length
    uploaded += blobs.filter((b) => b.uploadedUrl).length
  }
  return { total, uploaded }
}

export function groupPendingMutations(list: PendingMutation[]): GroupedPendingMutations {
  return {
    failed: list.filter((m) => m.status === 'failed'),
    waiting: list.filter((m) => m.status === 'pending'),
    uploading: list.filter((m) => m.status === 'syncing'),
  }
}

const SYNC_HISTORY_MAX = 20

export async function listSyncHistory(): Promise<SyncHistoryEntry[]> {
  const all = await offlineDB.getAll<SyncHistoryEntry>('syncHistory')
  return all.sort((a, b) => b.syncedAt.localeCompare(a.syncedAt)).slice(0, SYNC_HISTORY_MAX)
}

export async function appendSyncHistory(
  entry: Omit<SyncHistoryEntry, 'id'>,
): Promise<void> {
  const id = `hist_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
  await offlineDB.putOne('syncHistory', { id, ...entry })
  const all = await offlineDB.getAll<SyncHistoryEntry>('syncHistory')
  if (all.length <= SYNC_HISTORY_MAX) return
  const sorted = all.sort((a, b) => b.syncedAt.localeCompare(a.syncedAt))
  for (const old of sorted.slice(SYNC_HISTORY_MAX)) {
    await offlineDB.deleteOne('syncHistory', old.id)
  }
}

export function getMutationLabel(mutation: PendingMutation): string {
  if (mutation.type === 'survey_create' || mutation.type === 'survey_update') {
    const p = mutation.payload as SurveyCreatePayload | SurveyUpdatePayload
    return p.input.beneficiaryName?.trim() || p.input.serviceNo?.trim() || mutation.type
  }
  const p = mutation.payload as InstallationMutationPayload
  return p.input.customerName?.trim() || mutation.entityId || mutation.type
}

export async function getMutationBlobs(mutationId: string): Promise<PendingBlob[]> {
  return (await offlineDB.getBlobsByMutationId(mutationId)) as PendingBlob[]
}

export async function enqueueSurveyMutation(
  type: 'survey_create' | 'survey_update',
  payload: SurveyCreatePayload | SurveyUpdatePayload,
  files: Partial<Record<SurveyUploadKeys, File>>,
): Promise<PendingMutation> {
  const now = new Date().toISOString()
  const mutation: PendingMutation = {
    id: newId(),
    type,
    payload,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  }
  await offlineDB.putOne('pendingMutations', mutation)

  for (const [fieldKey, file] of Object.entries(files)) {
    if (!file || file.size === 0) continue
    const compressed = await compressBlobForUpload(file, file.name)
    const blob: PendingBlob = {
      id: newBlobId(),
      mutationId: mutation.id,
      fieldKey,
      blob: compressed,
      fileName: compressed.name,
      mimeType: compressed.type || 'image/jpeg',
    }
    await offlineDB.putOne('pendingBlobs', blob)
  }

  dispatchSyncChange()
  return mutation
}

export async function enqueueInstallationMutation(
  type: 'installation_create' | 'installation_update',
  payload: InstallationMutationPayload,
  fileMap: Record<string, File | Blob>,
): Promise<PendingMutation> {
  const now = new Date().toISOString()
  const mutation: PendingMutation = {
    id: newId(),
    type,
    payload,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    entityId: payload.installationId,
  }
  await offlineDB.putOne('pendingMutations', mutation)

  for (const [fieldKey, file] of Object.entries(fileMap)) {
    if (!file || file.size === 0) continue
    const rawName = file instanceof File ? file.name : 'upload.jpg'
    const compressed = await compressBlobForUpload(file, rawName)
    const blob: PendingBlob = {
      id: newBlobId(),
      mutationId: mutation.id,
      fieldKey,
      blob: compressed,
      fileName: compressed.name,
      mimeType: compressed.type || 'image/jpeg',
    }
    await offlineDB.putOne('pendingBlobs', blob)
  }

  dispatchSyncChange()
  return mutation
}

export async function updateMutation(patch: Partial<PendingMutation> & { id: string }): Promise<void> {
  const existing = await offlineDB.getOne<PendingMutation>('pendingMutations', patch.id)
  if (!existing) return
  const updated: PendingMutation = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  }
  await offlineDB.putOne('pendingMutations', updated)
  dispatchSyncChange()
}

export async function markBlobUploaded(blobId: string, uploadedUrl: string): Promise<void> {
  const blob = await offlineDB.getOne<PendingBlob>('pendingBlobs', blobId)
  if (!blob) return
  await offlineDB.putOne('pendingBlobs', { ...blob, uploadedUrl })
}

export async function removeMutation(mutationId: string): Promise<void> {
  await offlineDB.deleteBlobsByMutationId(mutationId)
  await offlineDB.deleteOne('pendingMutations', mutationId)
  dispatchSyncChange()
}

export async function retryMutation(mutationId: string): Promise<void> {
  await updateMutation({ id: mutationId, status: 'pending', lastError: undefined, attempts: 0 })
}

/** Reset mutations left in `syncing` after a tab crash or killed upload (safe at drain start). */
export async function resetOrphanedSyncingMutations(): Promise<void> {
  const all = await listPendingMutations()
  for (const m of all) {
    if (m.status === 'syncing') {
      await updateMutation({ id: m.id, status: 'pending' })
    }
  }
}

const CURRENT_USER_STORAGE_KEY = 'solarepc.currentUser'

function hasCachedLoggedInUser(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(CURRENT_USER_STORAGE_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw) as { id?: string }
    return !!parsed?.id
  } catch {
    return false
  }
}

export function isAuthSessionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /sign in|session expired|unauthorized|please sign in|invalid auth|missing bearer|401/i.test(msg)
}

export function isRetryableNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const msg = err instanceof Error ? err.message : String(err)
  return (
    /network|failed to fetch|abort|timeout|offline|load failed/i.test(msg) ||
    (err instanceof DOMException && err.name === 'AbortError')
  )
}

export function shouldQueueInsteadOfThrow(err: unknown): boolean {
  if (isRetryableNetworkError(err)) return true
  if (hasCachedLoggedInUser() && isAuthSessionError(err)) return true
  return false
}
