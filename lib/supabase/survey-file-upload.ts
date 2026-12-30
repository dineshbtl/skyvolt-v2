import type { SurveyUploadKeys } from '@/lib/store/surveys'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const SURVEY_UPLOADS_BUCKET = 'solar_bucket'

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
}

export async function uploadSurveyFileServer(
  surveyId: string,
  key: SurveyUploadKeys,
  file: Blob | File,
  fileName: string,
): Promise<string> {
  const supabase = createSupabaseServerClient({ useServiceRole: true })
  const path = `${surveyId}/${key}_${sanitizeFileName(fileName)}`
  const contentType = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg'
  const { error } = await supabase.storage.from(SURVEY_UPLOADS_BUCKET).upload(path, file, {
    cacheControl: '3600',
    upsert: true,
    contentType,
  })
  if (error) throw error
  const { data } = supabase.storage.from(SURVEY_UPLOADS_BUCKET).getPublicUrl(path)
  return data.publicUrl
}
