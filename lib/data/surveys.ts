/**
 * Survey data from Supabase with offline outbox + per-photo resilient upload.
 */
import { assertSupabaseConfigured } from '@/lib/supabase/config'
import * as supabase from '@/lib/supabase/surveys'
import { buildAuthHeaders } from '@/lib/data/auth-headers'
import { fetchWithTimeout } from '@/lib/data/fetch-with-timeout'
import { offlineDB } from '@/lib/data/offline-db'
import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'
import {
  enqueueSurveyMutation,
  shouldQueueInsteadOfThrow,
} from '@/lib/sync/offline-outbox'
import {
  buildOptimisticSurvey,
  createSurveyResilient,
  updateSurveyResilient,
} from '@/lib/sync/sync-engine'
import type { SurveyCreatePayload, SurveyUpdatePayload } from '@/lib/sync/types'

const SURVEY_LIGHT_TIMEOUT_MS = 15_000
import {
  SURVEY_UPLOAD_KEYS_ORDER,
  type Survey,
  type CreateSurveyInput,
  type SurveyUploadKeys,
  type FileMeta,
  type SurveyActivityEvent,
} from '@/lib/store/surveys'

export type { Survey, CreateSurveyInput, SurveyUploadKeys, FileMeta, SurveyActivityEvent }

export function isOfflineQueuedSurvey(survey: Survey): boolean {
  return survey.id.startsWith('LOCAL-')
}

export async function listSurveys(): Promise<Survey[]> {
  assertSupabaseConfigured()
  try {
    const list = await supabase.listSurveysFromSupabase()
    if (typeof window !== 'undefined') {
      await offlineDB.putMany('surveys', list)
    }
    return list
  } catch (err) {
    const local = await offlineDB.getAll<Survey>('surveys')
    if (local.length > 0) return local
    throw err
  }
}

export type ListSurveysPaginatedParams = import('@/lib/supabase/surveys').ListSurveysPaginatedParams

export async function hasCachedSurveys(): Promise<boolean> {
  if (typeof window === 'undefined') return false
  try {
    const all = await offlineDB.getAll<Survey>('surveys')
    return all.length > 0
  } catch {
    return false
  }
}

export async function listSurveysPaginated(
  params: ListSurveysPaginatedParams
): Promise<{ items: Survey[]; total: number }> {
  assertSupabaseConfigured()
  if (typeof window !== 'undefined' && !navigator.onLine) {
    const local = await listSurveysLocallyPaginated(params)
    if (local) return local
    return { items: [], total: 0 }
  }
  try {
    const result = await supabase.listSurveysFromSupabasePaginated(params)
    if (typeof window !== 'undefined') {
      await offlineDB.putMany('surveys', result.items)
    }
    return result
  } catch (err) {
    const local = await listSurveysLocallyPaginated(params)
    if (local) return local
    throw err
  }
}

export async function listSurveysLocallyPaginated(
  params: ListSurveysPaginatedParams
): Promise<{ items: Survey[]; total: number } | null> {
  if (typeof window === 'undefined') return null
  try {
    const allLocal = await offlineDB.getAll<Survey>('surveys')
    if (allLocal.length > 0) {
      return filterSurveysLocally(allLocal, params)
    }
  } catch {}
  return null
}

function filterSurveysLocally(
  items: Survey[],
  params: ListSurveysPaginatedParams
): { items: Survey[]; total: number } {
  const {
    limit = 20,
    offset = 0,
    search,
    section,
    subDivision,
    status,
    feasibility,
    installerFilter,
    listSource,
    installationStatus,
  } = params

  let result = items
  const pid = ACTIVE_PROJECT_ID
  result = result.filter((s) => s.projectId === pid)

  if (installerFilter === '__unassigned__') {
    result = result.filter((s) => !s.installerId)
  } else if (installerFilter) {
    result = result.filter((s) => s.installerId === installerFilter)
  }

  if (listSource === 'assignment' && installationStatus?.trim()) {
    const isf = installationStatus.trim()
    if (isf === supabase.SURVEYS_INSTALLATION_FILTER_NONE) {
      result = result.filter((s) => !s.installationId)
    } else if (isf === supabase.SURVEYS_INSTALLATION_FILTER_ANY) {
      result = result.filter((s) => Boolean(s.installationId))
    } else if (isf === supabase.SURVEYS_INSTALLATION_FILTER_NOT_COMPLETED) {
      result = result.filter((s) => !s.installationId || s.installationStatus !== 'completed')
    } else if (isf === supabase.SURVEYS_INSTALLATION_FILTER_IN_PROGRESS) {
      result = result.filter((s) => Boolean(s.installationId) && s.installationStatus !== 'completed')
    } else {
      result = result.filter((s) => s.installationStatus === isf)
    }
  }

  if (search && search.trim()) {
    const term = search.trim().toLowerCase()
    result = result.filter(
      (s) =>
        (s.beneficiaryName ?? '').toLowerCase().includes(term) ||
        (s.serviceNo ?? '').toLowerCase().includes(term) ||
        (s.id ?? '').toLowerCase().includes(term) ||
        (s.aadharNo ?? '').toLowerCase().includes(term) ||
        (s.mobile ?? '').toLowerCase().includes(term) ||
        (s.siteLocation?.section ?? '').toLowerCase().includes(term) ||
        (s.siteLocation?.subDivision ?? '').toLowerCase().includes(term)
    )
  }

  if (section?.trim()) {
    result = result.filter((s) => s.siteLocation?.section === section.trim())
  }
  if (subDivision?.trim()) {
    result = result.filter((s) => s.siteLocation?.subDivision === subDivision.trim())
  }
  if (status?.trim()) {
    result = result.filter((s) => s.status === status.trim())
  }
  if (feasibility?.trim()) {
    if (feasibility === 'pending') {
      result = result.filter((s) => !s.siteDetails?.overallFeasibility)
    } else {
      result = result.filter((s) => s.siteDetails?.overallFeasibility === feasibility.trim())
    }
  }

  result.sort((a, b) => {
    const da = a.createdAt ? new Date(a.createdAt).getTime() : 0
    const db = b.createdAt ? new Date(b.createdAt).getTime() : 0
    return db - da
  })

  const total = result.length
  const paginated = result.slice(offset, offset + limit)
  return { items: paginated, total }
}

export async function isSurveyServiceNoTaken(serviceNo: string, excludeSurveyId?: string): Promise<boolean> {
  if (typeof window !== 'undefined' && !navigator.onLine) {
    const local = await offlineDB.getAll<Survey>('surveys')
    const norm = serviceNo.trim().toLowerCase()
    return local.some(
      (s) => s.id !== excludeSurveyId && (s.serviceNo ?? '').trim().toLowerCase() === norm
    )
  }
  assertSupabaseConfigured()
  return supabase.isServiceNoTakenGlobally(serviceNo, excludeSurveyId)
}

export async function isSurveyAadharTaken(aadhar: string, excludeSurveyId?: string): Promise<boolean> {
  if (typeof window !== 'undefined' && !navigator.onLine) {
    const local = await offlineDB.getAll<Survey>('surveys')
    return local.some((s) => s.id !== excludeSurveyId && s.aadharNo === aadhar)
  }
  assertSupabaseConfigured()
  return supabase.isAadharTakenGlobally(aadhar, excludeSurveyId)
}

export async function peekSurveyById(id: string): Promise<Survey | undefined> {
  if (typeof window === 'undefined') return undefined
  try {
    const local = await offlineDB.getOne<Survey>('surveys', id)
    return local ?? undefined
  } catch {
    return undefined
  }
}

export async function getSurveyById(id: string): Promise<Survey | undefined> {
  assertSupabaseConfigured()
  if (typeof window !== 'undefined' && !navigator.onLine) {
    return peekSurveyById(id)
  }
  try {
    const one = await supabase.getSurveyByIdFromSupabase(id)
    if (one && typeof window !== 'undefined') {
      await offlineDB.putOne('surveys', one)
    }
    return one
  } catch (err) {
    const local = await offlineDB.getOne<Survey>('surveys', id)
    if (local) return local
    throw err
  }
}

export async function createSurvey(
  input: CreateSurveyInput,
  uploads: Partial<Record<SurveyUploadKeys, FileMeta>>,
  siteDetails: Survey['siteDetails'] | undefined,
  submittedById?: string,
  uploadFiles?: Partial<Record<SurveyUploadKeys, File>>
): Promise<Survey> {
  assertSupabaseConfigured()
  const payload: SurveyCreatePayload = {
    input,
    siteDetails,
    meta: uploads ?? {},
    submittedById,
  }

  if (typeof window !== 'undefined' && !navigator.onLine) {
    const mutation = await enqueueSurveyMutation('survey_create', payload, uploadFiles ?? {})
    const optimistic = buildOptimisticSurvey(payload, mutation.id)
    await offlineDB.putOne('surveys', optimistic)
    return optimistic
  }

  try {
    return await createSurveyResilient(payload, uploadFiles)
  } catch (err) {
    if (shouldQueueInsteadOfThrow(err)) {
      const mutation = await enqueueSurveyMutation('survey_create', payload, uploadFiles ?? {})
      const optimistic = buildOptimisticSurvey(payload, mutation.id)
      await offlineDB.putOne('surveys', optimistic)
      return optimistic
    }
    throw err
  }
}

export async function updateSurvey(
  id: string,
  input: CreateSurveyInput,
  uploads: Partial<Record<SurveyUploadKeys, FileMeta>>,
  siteDetails: Survey['siteDetails'] | undefined,
  submittedById?: string,
  uploadFiles?: Partial<Record<SurveyUploadKeys, File>>
): Promise<Survey> {
  assertSupabaseConfigured()
  const payload: SurveyUpdatePayload = {
    surveyId: id,
    input,
    siteDetails,
    meta: uploads ?? {},
    submittedById,
  }

  if (typeof window !== 'undefined' && !navigator.onLine) {
    await enqueueSurveyMutation('survey_update', payload, uploadFiles ?? {})
    const existing = (await offlineDB.getOne<Survey>('surveys', id)) ?? buildOptimisticSurvey(payload, id)
    const merged = { ...existing, ...buildOptimisticSurvey(payload, id), id }
    await offlineDB.putOne('surveys', merged)
    return merged
  }

  try {
    return await updateSurveyResilient(id, payload, uploadFiles)
  } catch (err) {
    if (shouldQueueInsteadOfThrow(err)) {
      await enqueueSurveyMutation('survey_update', payload, uploadFiles ?? {})
      const existing = (await offlineDB.getOne<Survey>('surveys', id)) ?? buildOptimisticSurvey(payload, id)
      const merged = { ...existing, ...buildOptimisticSurvey(payload, id), id }
      await offlineDB.putOne('surveys', merged)
      return merged
    }
    throw err
  }
}

export async function updateSurveyStatus(id: string, status: Survey['status']): Promise<Survey> {
  assertSupabaseConfigured()
  const res = await fetchWithTimeout(
    '/api/surveys/status',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(await buildAuthHeaders(true)),
      },
      body: JSON.stringify({ surveyId: id, status }),
    },
    SURVEY_LIGHT_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(typeof json?.error === 'string' ? json.error : 'Could not update survey status')
  }
  return json.survey as Survey
}

export async function assignSurveyInstaller(id: string, installerId?: string): Promise<Survey> {
  assertSupabaseConfigured()
  const res = await fetchWithTimeout(
    '/api/surveys/installer',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(await buildAuthHeaders(true)),
      },
      body: JSON.stringify({ surveyId: id, installerId: installerId ?? null }),
    },
    SURVEY_LIGHT_TIMEOUT_MS,
  )
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(typeof json?.error === 'string' ? json.error : 'Could not assign installer')
  }
  return json.survey as Survey
}

export async function appendSurveyActivity(
  id: string,
  event: Omit<SurveyActivityEvent, 'at'> & { at?: string }
): Promise<Survey> {
  assertSupabaseConfigured()
  return supabase.appendSurveyActivityInSupabase(id, event)
}

export async function deleteSurvey(id: string): Promise<void> {
  await deleteSurveys([id])
}

export type DeleteSurveysResult = {
  deleted: number
  skippedLocal: number
  removedOfflineOnly: number
}

/** Delete surveys via authenticated API and purge IndexedDB cache. */
export async function deleteSurveys(ids: string[]): Promise<DeleteSurveysResult> {
  assertSupabaseConfigured()
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
  if (unique.length === 0) {
    return { deleted: 0, skippedLocal: 0, removedOfflineOnly: 0 }
  }

  const localIds = unique.filter((id) => id.startsWith('LOCAL-'))
  const serverIds = unique.filter((id) => !id.startsWith('LOCAL-'))

  let deleted = 0
  if (serverIds.length > 0) {
    const headers = await buildAuthHeaders(true)
    const res = await fetchWithTimeout(
      '/api/surveys/delete',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: serverIds }),
      },
      SURVEY_LIGHT_TIMEOUT_MS,
    )
    const json = (await res.json().catch(() => ({}))) as { error?: string; deleted?: number }
    if (!res.ok) {
      throw new Error(typeof json.error === 'string' ? json.error : 'Could not delete surveys')
    }
    deleted = typeof json.deleted === 'number' ? json.deleted : serverIds.length
    for (const id of serverIds) {
      try {
        await offlineDB.deleteOne('surveys', id)
      } catch {
        // ignore cache errors
      }
    }
  }

  let removedOfflineOnly = 0
  for (const id of localIds) {
    try {
      await offlineDB.deleteOne('surveys', id)
      removedOfflineOnly += 1
    } catch {
      // ignore
    }
  }

  return {
    deleted,
    skippedLocal: localIds.length,
    removedOfflineOnly,
  }
}
