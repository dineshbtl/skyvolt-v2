import { NextResponse } from 'next/server'
import { assertModuleCreateOrEdit } from '@/lib/server/authz'
import {
  createSurveyWithServiceRole,
  updateSurveyWithServiceRole,
} from '@/lib/supabase/surveys-server'
import type { CreateSurveyInput, FileMeta, Survey, SurveyUploadKeys } from '@/lib/store/surveys'

type FinalizeBody = {
  surveyId: string
  input: CreateSurveyInput
  siteDetails?: Survey['siteDetails']
  meta: Partial<Record<SurveyUploadKeys, FileMeta>>
  submittedById?: string
  isUpdate?: boolean
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Failed to finalize survey'
}

function getErrorStatus(error: unknown): number {
  const message = getErrorMessage(error).toLowerCase()
  if (message.includes('unauthorized')) return 401
  if (message.includes('forbidden')) return 403
  if (message.includes('missing') || message.includes('invalid') || message.includes('already used')) return 400
  return 500
}

export async function POST(request: Request) {
  try {
    const actor = await assertModuleCreateOrEdit(request, 'surveys')
    if (!['admin', 'manager', 'supervisor', 'surveyor', 'engineer'].includes(actor.role)) {
      throw new Error('Forbidden: role cannot save surveys')
    }
    const body = (await request.json()) as FinalizeBody
    if (!body?.surveyId || !body?.input) throw new Error('Missing surveyId or input')

    const survey = body.isUpdate
      ? await updateSurveyWithServiceRole(
          body.surveyId,
          body.input,
          body.meta ?? {},
          body.siteDetails,
          body.submittedById ?? actor.userId,
        )
      : await createSurveyWithServiceRole(
          body.surveyId,
          body.input,
          body.meta ?? {},
          body.siteDetails,
          body.submittedById ?? actor.userId,
        )

    return NextResponse.json({ survey })
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: getErrorStatus(error) })
  }
}
