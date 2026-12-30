import type { Database } from '@/lib/supabase/database.types'
import {
  createInstallationWizardDbColumns,
  type CreateInstallationInput,
  type Installation,
  type InstallationPhotoMeta,
  type Material,
} from '@/lib/store/installations'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'
import { supabaseErrorMessage } from '@/lib/supabase/installation-id'
import { syncInstallationActivityLogServer } from '@/lib/supabase/installations-server'
import {
  extractPostInstallWorkflow,
  mergePostInstallWorkflowIntoQualityCheck,
} from '@/lib/installation-post-workflow'
import type { InstallationActivityEvent } from '@/lib/store/installations'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

type InstallationRow = Database['public']['Tables']['installations']['Row']

function rowToInstallation(row: InstallationRow): Installation {
  return {
    id: row.id,
    projectId: row.project_id ?? undefined,
    surveyId: row.survey_id ?? undefined,
    customerName: row.customer_name,
    address: row.address,
    engineerName: row.engineer_name ?? undefined,
    engineerId: row.engineer_id ?? undefined,
    status: row.status,
    startedAt: row.started_at ?? undefined,
    completedAt: row.completed_at ?? undefined,
    materials: (row.materials ?? []) as Material[],
    photos: (row.photos ?? []) as InstallationPhotoMeta[],
    createdAt: row.created_at,
    visitType: (row.visit_type ?? undefined) as Installation['visitType'],
    arrivalTime: row.arrival_time ?? undefined,
    departureTime: row.departure_time ?? undefined,
    siteAccessible: row.site_accessible ?? undefined,
    siteGps: (row.site_gps as Installation['siteGps']) ?? undefined,
    installationChecklist:
      (row.installation_checklist as Installation['installationChecklist']) ?? undefined,
    commissioningData: (row.commissioning_data as Installation['commissioningData']) ?? undefined,
    qualityCheck: (row.quality_check as Installation['qualityCheck']) ?? undefined,
    faultReport: (row.fault_report as Installation['faultReport']) ?? undefined,
    signatureUrl: row.signature_url ?? undefined,
    declarationConfirmed: row.declaration_confirmed ?? undefined,
    submittedAt: row.submitted_at ?? undefined,
    activity: (row.activity ?? []) as Installation['activity'],
  }
}

function mergeUploadedFilesIntoPayload(
  payload: { materials: Material[]; photos: InstallationPhotoMeta[] },
  uploadedFiles: Record<string, string>,
): { materials: Material[]; photos: InstallationPhotoMeta[] } {
  const photos = payload.photos.map((p) => {
    const url = uploadedFiles[`file_${p.id}`]
    if (!url) return p
    return {
      ...p,
      url,
      file: p.file ?? { name: `photo_${p.id}.jpg`, type: 'image/jpeg', size: 0 },
    }
  })

  const materials = payload.materials.map((m) => {
    let mat = { ...m }
    const singleUrl = uploadedFiles[`file_mat_${m.id}_photo`]
    if (singleUrl) {
      mat = {
        ...mat,
        photo: {
          ...(mat.photo ?? { name: 'photo.jpg', type: 'image/jpeg', size: 0 }),
          url: singleUrl,
        },
      }
    }
    if (m.name === 'Solar PV Module') {
      const panelPhotos = [0, 1, 2, 3].map((idx) => {
        const url = uploadedFiles[`file_mat_${m.id}_panel_${idx}`]
        const pp = mat.panelPhotos?.[idx]
        if (url) {
          return {
            ...(pp ?? { name: 'photo.jpg', type: 'image/jpeg', size: 0 }),
            url,
          }
        }
        return pp ?? null
      })
      mat = { ...mat, panelPhotos: panelPhotos.filter((x): x is NonNullable<typeof x> => x != null) }
    }
    return mat
  })

  return { materials, photos }
}

export async function finalizeInstallationFromUploadedFiles(params: {
  installationId: string
  input: CreateInstallationInput
  payload: { materials: Material[]; photos: InstallationPhotoMeta[] }
  uploadedFiles: Record<string, string>
  isUpdate: boolean
  actorId?: string
}): Promise<Installation> {
  const { installationId, input, payload, uploadedFiles, isUpdate, actorId } = params
  const merged = mergeUploadedFilesIntoPayload(payload, uploadedFiles)
  const signatureUrl = uploadedFiles.file_signature

  if (!isUpdate) {
    const supabase = createSupabaseServerClient({ useServiceRole: true })
    const row = {
      id: installationId,
      project_id: input.projectId ?? ACTIVE_PROJECT_ID,
      survey_id: input.surveyId ?? null,
      customer_name: input.customerName,
      address: input.address,
      engineer_name: input.engineerName ?? null,
      engineer_id: input.engineerId ?? null,
      status: 'in_progress' as const,
      started_at: new Date().toISOString(),
      materials: merged.materials,
      photos: merged.photos,
      signature_url: signatureUrl ?? null,
      ...createInstallationWizardDbColumns(input),
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await q(supabase).from('installations').insert(row as any).select().single()
    if (error) throw new Error(supabaseErrorMessage(error))
    const created = rowToInstallation(data as InstallationRow)
    const createEvent: InstallationActivityEvent = {
      at: new Date().toISOString(),
      actorId: actorId ?? undefined,
      action: 'created',
      message: 'Installation created',
    }
    await syncInstallationActivityLogServer(supabase, created, createEvent)
    return created
  }

  const supabase = createSupabaseServerClient({ useServiceRole: true })
  const { data: currentRow, error: fetchErr } = await q(supabase)
    .from('installations')
    .select('id, activity, status, engineer_id, survey_id, photos, materials, quality_check')
    .eq('id', installationId)
    .maybeSingle()
  if (fetchErr) throw new Error(supabaseErrorMessage(fetchErr))
  if (!currentRow) throw new Error('Installation not found')

  const row = currentRow as {
    activity?: InstallationActivityEvent[]
    photos?: InstallationPhotoMeta[]
    materials?: Material[]
    quality_check?: unknown
  }
  const currentActivity = (row.activity ?? []) as InstallationActivityEvent[]

  const editEvent: InstallationActivityEvent = {
    at: new Date().toISOString(),
    actorId: actorId ?? undefined,
    action: 'edited',
    message: 'Installation updated',
  }
  const activity = [...currentActivity, editEvent]

  // Keep existing photos when client sends an empty list (e.g. Fast App edit without re-upload).
  const photosForUpdate = merged.photos.length > 0 ? merged.photos : (row.photos ?? [])
  const materialsForUpdate =
    merged.materials.length > 0 ? merged.materials : (row.materials ?? [])

  const wizardCols = createInstallationWizardDbColumns(input)
  const existingPostWf = extractPostInstallWorkflow(row.quality_check)
  if (existingPostWf) {
    wizardCols.quality_check = mergePostInstallWorkflowIntoQualityCheck(
      wizardCols.quality_check ?? row.quality_check,
      existingPostWf,
    )
  }

  const updates = {
    project_id: input.projectId ?? null,
    survey_id: input.surveyId ?? null,
    customer_name: input.customerName,
    address: input.address,
    engineer_name: input.engineerName ?? null,
    engineer_id: input.engineerId ?? null,
    materials: materialsForUpdate,
    photos: photosForUpdate,
    activity,
    ...wizardCols,
    ...(signatureUrl ? { signature_url: signatureUrl } : {}),
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await q(supabase).from('installations').update(updates as any).eq('id', installationId).select().single()
  if (error) throw new Error(supabaseErrorMessage(error))
  const updated = rowToInstallation(data as InstallationRow)
  await syncInstallationActivityLogServer(supabase, updated, editEvent)
  return updated
}
