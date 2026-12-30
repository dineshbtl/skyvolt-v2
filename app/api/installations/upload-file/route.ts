import { NextResponse } from 'next/server'
import { assertModuleCreateOrEdit } from '@/lib/server/authz'
import { uploadInstallationFileByFieldKey } from '@/lib/supabase/installation-upload-server'

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Failed to upload file'
}

function getErrorStatus(error: unknown): number {
  const message = getErrorMessage(error).toLowerCase()
  if (message.includes('unauthorized')) return 401
  if (message.includes('forbidden')) return 403
  if (message.includes('missing') || message.includes('invalid') || message.includes('unknown')) return 400
  return 500
}

export async function POST(request: Request) {
  try {
    await assertModuleCreateOrEdit(request, 'installations')
    const formData = await request.formData()
    const installationId = formData.get('installationId')
    const fieldKey = formData.get('fieldKey')
    const file = formData.get('file')
    if (typeof installationId !== 'string' || !installationId) throw new Error('Missing installationId')
    if (typeof fieldKey !== 'string' || !fieldKey.startsWith('file_')) throw new Error('Invalid fieldKey')
    if (!(file instanceof Blob) || file.size === 0) throw new Error('Missing file')
    const fileName = file instanceof File ? file.name : 'upload.jpg'
    const url = await uploadInstallationFileByFieldKey(installationId, fieldKey, file, fileName)
    return NextResponse.json({ url, fieldKey })
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: getErrorStatus(error) })
  }
}
