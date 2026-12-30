import { NextResponse } from 'next/server'
import { assertModuleCreateOrEdit } from '@/lib/server/authz'
import { getNextInstallationId } from '@/lib/supabase/installations-server'

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Failed to reserve installation id'
}

function getErrorStatus(error: unknown): number {
  const message = getErrorMessage(error).toLowerCase()
  if (message.includes('unauthorized')) return 401
  if (message.includes('forbidden')) return 403
  return 500
}

export async function GET(request: Request) {
  try {
    await assertModuleCreateOrEdit(request, 'installations')
    const id = await getNextInstallationId()
    return NextResponse.json({ id })
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: getErrorStatus(error) })
  }
}
