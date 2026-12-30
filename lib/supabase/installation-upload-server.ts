import { createSupabaseServerClient } from '@/lib/supabase/server'

const BUCKET = 'solar_bucket'

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
}

export async function uploadInstallationFileByFieldKey(
  installationId: string,
  fieldKey: string,
  file: Blob | File,
  fileName: string,
): Promise<string> {
  const supabase = createSupabaseServerClient({ useServiceRole: true })
  const safe = sanitizeFileName(fileName)
  const contentType = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg'

  let path: string
  if (fieldKey === 'file_signature') {
    path = `${installationId}/signature_overall_${safe}`
  } else if (fieldKey.startsWith('file_mat_') && fieldKey.endsWith('_photo')) {
    const matId = fieldKey.slice('file_mat_'.length, -'_photo'.length)
    path = `${installationId}/mm_${matId}_photo_overall_${safe}`
  } else if (fieldKey.startsWith('file_mat_') && fieldKey.includes('_panel_')) {
    const rest = fieldKey.slice('file_mat_'.length)
    const [matId, , idx] = rest.split('_')
    path = `${installationId}/mm_${matId}_p${idx}_overall_${safe}`
  } else if (fieldKey.startsWith('file_')) {
    const photoId = fieldKey.slice('file_'.length)
    path = `${installationId}/${photoId}_overall_${safe}`
  } else {
    throw new Error(`Unknown installation upload field: ${fieldKey}`)
  }

  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    cacheControl: '3600',
    upsert: true,
    contentType,
  })
  if (error) throw error
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path)
  return data.publicUrl
}
