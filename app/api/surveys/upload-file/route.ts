import { NextResponse } from 'next/server'
import { assertModuleCreateOrEdit } from '@/lib/server/authz'
import { uploadSurveyFileServer } from '@/lib/supabase/survey-file-upload'
import { SURVEY_UPLOAD_KEYS_ORDER, type SurveyUploadKeys } from '@/lib/store/surveys'

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Failed to upload file'
}

function getErrorStatus(error: unknown): number {
  const message = getErrorMessage(error).toLowerCase()
  if (message.includes('unauthorized')) return 401
  if (message.includes('forbidden')) return 403
  if (message.includes('missing') || message.includes('invalid')) return 400
  return 500
}

export async function POST(request: Request) {
  try {
    await assertModuleCreateOrEdit(request, 'surveys')
    const formData = await request.formData()
    const surveyId = formData.get('surveyId')
    const key = formData.get('key')
    const file = formData.get('file')
    if (typeof surveyId !== 'string' || !surveyId) throw new Error('Missing surveyId')
    if (typeof key !== 'string' || !(SURVEY_UPLOAD_KEYS_ORDER as readonly string[]).includes(key)) {
      throw new Error('Invalid upload key')
    }
    if (!(file instanceof Blob) || file.size === 0) throw new Error('Missing file')
    const fileName = file instanceof File ? file.name : `upload_${key}.jpg`
    const url = await uploadSurveyFileServer(surveyId, key as SurveyUploadKeys, file, fileName)
    const meta = {
      name: fileName,
      type: file.type || 'image/jpeg',
      size: file.size,
      url,
    }
    return NextResponse.json({ meta, key })
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: getErrorStatus(error) })
  }
}
