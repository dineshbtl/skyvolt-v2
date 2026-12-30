import type { CreateSurveyInput, FileMeta, Survey, SurveyUploadKeys } from '@/lib/store/surveys'
import type { CreateInstallationInput, InstallationPhotoMeta, Material } from '@/lib/store/installations'

export type MutationType =
  | 'survey_create'
  | 'survey_update'
  | 'installation_create'
  | 'installation_update'

export type MutationStatus = 'pending' | 'syncing' | 'failed'

export type SurveyCreatePayload = {
  input: CreateSurveyInput
  siteDetails: Survey['siteDetails']
  meta: Partial<Record<SurveyUploadKeys, FileMeta>>
  submittedById?: string
}

export type SurveyUpdatePayload = SurveyCreatePayload & {
  surveyId: string
}

export type InstallationMutationPayload = {
  input: CreateInstallationInput
  payload: { materials: Material[]; photos: InstallationPhotoMeta[] }
  installationId?: string
}

export type PendingMutation = {
  id: string
  type: MutationType
  payload: SurveyCreatePayload | SurveyUpdatePayload | InstallationMutationPayload
  status: MutationStatus
  attempts: number
  lastError?: string
  createdAt: string
  updatedAt: string
  entityId?: string
}

export type PendingBlob = {
  id: string
  mutationId: string
  fieldKey: string
  blob: Blob
  fileName: string
  mimeType: string
  uploadedUrl?: string
}

export type SyncHistoryEntry = {
  id: string
  type: MutationType
  label: string
  entityId: string
  syncedAt: string
}

export type GroupedPendingMutations = {
  failed: PendingMutation[]
  waiting: PendingMutation[]
  uploading: PendingMutation[]
}

export const SYNC_EVENT = 'skyvolt-sync-change'
export const UPLOAD_PROGRESS_EVENT = 'skyvolt-upload-progress'

export type UploadProgressDetail = { done: number; total: number }

export function dispatchSyncChange(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(SYNC_EVENT))
}

export function dispatchUploadProgress(done: number, total: number): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<UploadProgressDetail>(UPLOAD_PROGRESS_EVENT, { detail: { done, total } }))
}
