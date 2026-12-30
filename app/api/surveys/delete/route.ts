import { NextResponse } from 'next/server'
import { assertModuleAction } from '@/lib/server/authz'
import { deleteSurveysWithServiceRole } from '@/lib/supabase/surveys-server'

type DeleteBody = {
  ids?: string[]
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Failed to delete surveys'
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
    await assertModuleAction(request, 'surveys', 'delete')

    const body = (await request.json()) as DeleteBody
    const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'string' && id.trim()) : []
    if (ids.length === 0) {
      throw new Error('Missing survey ids')
    }

    const serverIds = ids.filter((id) => !id.startsWith('LOCAL-'))
    if (serverIds.length === 0) {
      throw new Error('Cannot delete offline-only surveys from the server. Remove them from Sync or wait until they upload.')
    }

    const deleted = await deleteSurveysWithServiceRole(serverIds)
    return NextResponse.json({ deleted, ids: serverIds })
  } catch (error) {
    const message = getErrorMessage(error)
    return NextResponse.json({ error: message }, { status: getErrorStatus(error) })
  }
}
