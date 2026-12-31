'use client'

import { buildAuthHeaders, refreshSupabaseSession } from '@/lib/data/auth-headers'
import { fetchWithTimeout } from '@/lib/data/fetch-with-timeout'
import { offlineDB } from '@/lib/data/offline-db'
import {
  appendSyncHistory,
  getMutationBlobs,
  getMutationLabel,
  listPendingMutations,
  markBlobUploaded,
  removeMutation,
  resetOrphanedSyncingMutations,
  updateMutation,
} from '@/lib/sync/offline-outbox'
import type {
  InstallationMutationPayload,
  PendingBlob,
  PendingMutation,
  SurveyCreatePayload,
  SurveyUpdatePayload,
} from '@/lib/sync/types'
import { dispatchSyncChange, dispatchUploadProgress } from '@/lib/sync/types'
import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'
import { SURVEY_UPLOAD_KEYS_ORDER, type FileMeta, type Survey, type SurveyUploadKeys } from '@/lib/store/surveys'
import type { Installation } from '@/lib/store/installations'
import { compressBlobForUpload } from '@/lib/sync/compress-for-upload'
import { countPendingPhotoBlobs } from '@/lib/sync/offline-outbox'

const FILE_UPLOAD_TIMEOUT_MS = 45_000
const FINALIZE_TIMEOUT_MS = 30_000
const MAX_ATTEMPTS = 5

let draining = false
let drainPhotoProgress = { done: 0, total: 0 }

function reportPhotoUploaded(): void {
  drainPhotoProgress.done += 1
  dispatchUploadProgress(drainPhotoProgress.done, drainPhotoProgress.total)
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function uploadTimeoutForBytes(bytes: number): number {
  const mb = bytes / (1024 * 1024)
  return Math.max(FILE_UPLOAD_TIMEOUT_MS, Math.round(mb * 15_000))
}

async function blobForUpload(blobRec: PendingBlob): Promise<File> {
  const file =
    blobRec.blob instanceof File
      ? blobRec.blob
      : new File([blobRec.blob], blobRec.fileName, { type: blobRec.mimeType || 'image/jpeg' })
  return compressBlobForUpload(file, blobRec.fileName)
}

async function uploadSurveyFileOne(
  surveyId: string,
  key: SurveyUploadKeys,
  file: Blob,
  fileName: string,
): Promise<FileMeta> {
  const formData = new FormData()
  formData.set('surveyId', surveyId)
  formData.set('key', key)
  formData.set('file', file, fileName)
  const res = await fetchWithTimeout(
    '/api/surveys/upload-file',
    { method: 'POST', headers: await buildAuthHeaders(true), body: formData },
    uploadTimeoutForBytes(file.size),
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Photo upload failed')
  return json.meta as FileMeta
}

async function uploadInstallationFileOne(
  installationId: string,
  fieldKey: string,
  file: Blob,
  fileName: string,
): Promise<string> {
  const formData = new FormData()
  formData.set('installationId', installationId)
  formData.set('fieldKey', fieldKey)
  formData.set('file', file, fileName)

  const sendOnce = async (headers: Record<string, string>): Promise<Response> => {
    return fetchWithTimeout(
      '/api/installations/upload-file',
      { method: 'POST', headers, body: formData },
      uploadTimeoutForBytes(file.size),
    )
  }

  let res = await sendOnce(await buildAuthHeaders(true))
  if (res.status === 401) {
    const refreshed = await refreshSupabaseSession()
    if (refreshed) {
      res = await sendOnce(await buildAuthHeaders(true))
    }
  }

  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Photo upload failed')
  return json.url as string
}

async function reserveSurveyId(): Promise<string> {
  const res = await fetchWithTimeout('/api/surveys/next-id', { headers: await buildAuthHeaders(true) }, 15_000)
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not reserve survey id')
  return json.id as string
}

async function reserveInstallationId(): Promise<string> {
  const res = await fetchWithTimeout('/api/installations/next-id', { headers: await buildAuthHeaders(true) }, 15_000)
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not reserve installation id')
  return json.id as string
}

async function syncSurveyMutation(mutation: PendingMutation): Promise<Survey> {
  const payload = mutation.payload as SurveyCreatePayload | SurveyUpdatePayload
  const rawId =
    mutation.entityId ??
    (mutation.type === 'survey_update' ? (payload as SurveyUpdatePayload).surveyId : undefined)
  const wasLocalQueued = isLocalQueuedEntityId(rawId)

  let surveyId = rawId
  let isUpdate = mutation.type === 'survey_update' && !!surveyId && !wasLocalQueued

  if (!surveyId || wasLocalQueued) {
    surveyId = await reserveSurveyId()
    isUpdate = false
  }

  if (!mutation.entityId || mutation.entityId !== surveyId) {
    await updateMutation({ id: mutation.id, entityId: surveyId })
  }

  const blobs = await getMutationBlobs(mutation.id)
  const uploads: Partial<Record<SurveyUploadKeys, FileMeta>> = { ...payload.meta }

  for (const key of SURVEY_UPLOAD_KEYS_ORDER) {
    const blobRec = blobs.find((b) => b.fieldKey === key)
    if (!blobRec) continue
    if (blobRec.uploadedUrl && !wasLocalQueued) {
      uploads[key] = { ...(uploads[key] ?? { name: blobRec.fileName, type: blobRec.mimeType, size: 0 }), url: blobRec.uploadedUrl }
      continue
    }
    const file = await blobForUpload(blobRec)
    const meta = await uploadSurveyFileOne(surveyId, key as SurveyUploadKeys, file, file.name)
    uploads[key] = meta
    await markBlobUploaded(blobRec.id, meta.url ?? '')
    reportPhotoUploaded()
  }

  const body = {
    surveyId,
    input: payload.input,
    siteDetails: payload.siteDetails ?? {},
    meta: uploads,
    submittedById: payload.submittedById,
    isUpdate,
  }
  const res = await fetchWithTimeout(
    '/api/surveys/finalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await buildAuthHeaders(true)) },
      body: JSON.stringify(body),
    },
    FINALIZE_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not save survey')
  return json.survey as Survey
}

function isLocalQueuedEntityId(id: string | undefined): boolean {
  return typeof id === 'string' && id.startsWith('LOCAL-')
}

async function syncInstallationMutation(mutation: PendingMutation): Promise<Installation> {
  const payload = mutation.payload as InstallationMutationPayload
  const rawId = mutation.entityId ?? payload.installationId
  const wasLocalQueued = isLocalQueuedEntityId(rawId)

  let installationId = rawId
  let isUpdate = mutation.type === 'installation_update' && !!installationId && !wasLocalQueued

  if (!installationId || wasLocalQueued) {
    installationId = await reserveInstallationId()
    isUpdate = false
  }

  if (!mutation.entityId || mutation.entityId !== installationId) {
    await updateMutation({ id: mutation.id, entityId: installationId })
  }

  const blobs = await getMutationBlobs(mutation.id)
  const uploadedFiles: Record<string, string> = {}
  for (const blobRec of blobs) {
    if (blobRec.uploadedUrl && !wasLocalQueued) {
      uploadedFiles[blobRec.fieldKey] = blobRec.uploadedUrl
      continue
    }
    const file = await blobForUpload(blobRec)
    const url = await uploadInstallationFileOne(installationId, blobRec.fieldKey, file, file.name)
    uploadedFiles[blobRec.fieldKey] = url
    await markBlobUploaded(blobRec.id, url)
    reportPhotoUploaded()
  }

  const body = {
    installationId,
    input: payload.input,
    payload: payload.payload,
    uploadedFiles,
    isUpdate,
  }
  const res = await fetchWithTimeout(
    '/api/installations/finalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await buildAuthHeaders(true)) },
      body: JSON.stringify(body),
    },
    FINALIZE_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not save installation')
  return json.installation as Installation
}

async function processMutation(mutation: PendingMutation): Promise<void> {
  await updateMutation({ id: mutation.id, status: 'syncing', attempts: mutation.attempts + 1 })
  try {
    const localCacheId = `LOCAL-${mutation.id}`
    if (mutation.type === 'survey_create' || mutation.type === 'survey_update') {
      const survey = await syncSurveyMutation(mutation)
      await offlineDB.putOne('surveys', survey)
      await offlineDB.deleteOne('surveys', localCacheId)
      await appendSyncHistory({
        type: mutation.type,
        label: survey.beneficiaryName || survey.serviceNo || getMutationLabel(mutation),
        entityId: survey.id,
        syncedAt: new Date().toISOString(),
      })
    } else {
      const installation = await syncInstallationMutation(mutation)
      await offlineDB.putOne('installations', installation)
      await offlineDB.deleteOne('installations', localCacheId)
      await appendSyncHistory({
        type: mutation.type,
        label: installation.customerName || getMutationLabel(mutation),
        entityId: installation.id,
        syncedAt: new Date().toISOString(),
      })
    }
    await removeMutation(mutation.id)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const failed = mutation.attempts + 1 >= MAX_ATTEMPTS
    await updateMutation({
      id: mutation.id,
      status: failed ? 'failed' : 'pending',
      lastError: message,
      attempts: mutation.attempts + 1,
    })
    throw err
  }
}

export async function drainSyncQueue(options?: {
  includeFailed?: boolean
}): Promise<{ synced: number; failed: number }> {
  if (typeof window === 'undefined') return { synced: 0, failed: 0 }
  if (!navigator.onLine) return { synced: 0, failed: 0 }
  if (draining) return { synced: 0, failed: 0 }

  const includeFailed = options?.includeFailed ?? true

  draining = true
  let synced = 0
  let failed = 0
  try {
    await resetOrphanedSyncingMutations()

    const { total, uploaded } = await countPendingPhotoBlobs()
    drainPhotoProgress = { done: uploaded, total }
    dispatchUploadProgress(uploaded, total)

    const pending = await listPendingMutations()
    const toProcess = pending.filter((m) =>
      includeFailed ? m.status === 'pending' || m.status === 'failed' : m.status === 'pending',
    )
    for (const mutation of toProcess) {
      if (!navigator.onLine) break
      try {
        await processMutation(mutation)
        synced += 1
      } catch {
        failed += 1
        await sleep(1500)
      }
    }
  } finally {
    draining = false
    dispatchSyncChange()
  }
  return { synced, failed }
}

/** Upload survey photos one-by-one when online (no outbox). */
export async function createSurveyResilient(
  input: SurveyCreatePayload,
  uploadFiles?: Partial<Record<SurveyUploadKeys, File>>,
): Promise<Survey> {
  const surveyId = await reserveSurveyId()
  const uploads: Partial<Record<SurveyUploadKeys, FileMeta>> = { ...input.meta }
  for (const key of SURVEY_UPLOAD_KEYS_ORDER) {
    const f = uploadFiles?.[key]
    if (!f || f.size === 0) continue
    const compressed = await compressBlobForUpload(f, f.name)
    uploads[key] = await uploadSurveyFileOne(surveyId, key, compressed, compressed.name)
  }
  const res = await fetchWithTimeout(
    '/api/surveys/finalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await buildAuthHeaders(true)) },
      body: JSON.stringify({
        surveyId,
        input: input.input,
        siteDetails: input.siteDetails ?? {},
        meta: uploads,
        submittedById: input.submittedById,
        isUpdate: false,
      }),
    },
    FINALIZE_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not create survey')
  const survey = json.survey as Survey
  await offlineDB.putOne('surveys', survey)
  return survey
}

export async function updateSurveyResilient(
  surveyId: string,
  input: SurveyCreatePayload,
  uploadFiles?: Partial<Record<SurveyUploadKeys, File>>,
): Promise<Survey> {
  const uploads: Partial<Record<SurveyUploadKeys, FileMeta>> = { ...input.meta }
  for (const key of SURVEY_UPLOAD_KEYS_ORDER) {
    const f = uploadFiles?.[key]
    if (!f || f.size === 0) continue
    const compressed = await compressBlobForUpload(f, f.name)
    uploads[key] = await uploadSurveyFileOne(surveyId, key, compressed, compressed.name)
  }
  const res = await fetchWithTimeout(
    '/api/surveys/finalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await buildAuthHeaders(true)) },
      body: JSON.stringify({
        surveyId,
        input: input.input,
        siteDetails: input.siteDetails ?? {},
        meta: uploads,
        submittedById: input.submittedById,
        isUpdate: true,
      }),
    },
    FINALIZE_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not update survey')
  const survey = json.survey as Survey
  await offlineDB.putOne('surveys', survey)
  return survey
}

export async function createInstallationResilient(
  payload: InstallationMutationPayload,
  fileMap: Record<string, File | Blob>,
): Promise<Installation> {
  const installationId = await reserveInstallationId()
  const uploadedFiles: Record<string, string> = {}
  for (const [fieldKey, file] of Object.entries(fileMap)) {
    if (!file || file.size === 0) continue
    const name = file instanceof File ? file.name : 'upload.jpg'
    const compressed = await compressBlobForUpload(file, name)
    uploadedFiles[fieldKey] = await uploadInstallationFileOne(
      installationId,
      fieldKey,
      compressed,
      compressed.name,
    )
  }
  const res = await fetchWithTimeout(
    '/api/installations/finalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await buildAuthHeaders(true)) },
      body: JSON.stringify({
        installationId,
        input: payload.input,
        payload: payload.payload,
        uploadedFiles,
        isUpdate: false,
      }),
    },
    FINALIZE_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not save installation')
  const installation = json.installation as Installation
  await offlineDB.putOne('installations', installation)
  return installation
}

export async function updateInstallationResilient(
  installationId: string,
  payload: InstallationMutationPayload,
  fileMap: Record<string, File | Blob>,
): Promise<Installation> {
  const uploadedFiles: Record<string, string> = {}
  for (const [fieldKey, file] of Object.entries(fileMap)) {
    if (!file || file.size === 0) continue
    const name = file instanceof File ? file.name : 'upload.jpg'
    const compressed = await compressBlobForUpload(file, name)
    uploadedFiles[fieldKey] = await uploadInstallationFileOne(
      installationId,
      fieldKey,
      compressed,
      compressed.name,
    )
  }
  const res = await fetchWithTimeout(
    '/api/installations/finalize',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await buildAuthHeaders(true)) },
      body: JSON.stringify({
        installationId,
        input: payload.input,
        payload: payload.payload,
        uploadedFiles,
        isUpdate: true,
      }),
    },
    FINALIZE_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : 'Could not update installation')
  const installation = json.installation as Installation
  await offlineDB.putOne('installations', installation)
  return installation
}

export function buildOptimisticSurvey(
  payload: SurveyCreatePayload,
  mutationId: string,
): Survey {
  const now = new Date().toISOString()
  return {
    id: `LOCAL-${mutationId}`,
    projectId: payload.input.projectId ?? ACTIVE_PROJECT_ID,
    beneficiaryName: payload.input.beneficiaryName,
    serviceNo: payload.input.serviceNo,
    aadharNo: payload.input.aadharNo,
    mobile: payload.input.mobile,
    panNo: payload.input.panNo ?? '',
    contractedLoad: payload.input.contractedLoad,
    status: 'pending',
    uploadDate: now,
    submittedById: payload.submittedById,
    submittedAt: now,
    discomName: payload.input.discomName,
    plantType: payload.input.plantType ?? 'On Grid',
    buildingHeight: payload.input.buildingHeight ?? 0,
    totalRoofs: payload.input.totalRoofs,
    roofType: payload.input.roofType,
    siteDetails: payload.siteDetails,
    siteLocation: payload.input.siteLocation,
    bankDetails: payload.input.bankDetails,
    remarks: payload.input.remarks,
    uploads: payload.meta,
    activity: [{ at: now, actorId: payload.submittedById, action: 'submitted', message: 'Saved on device (pending sync)' }],
    createdAt: now,
  }
}
