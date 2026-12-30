import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAssertModuleCreateOrEdit = vi.fn()
const mockAssertModuleAction = vi.fn()
const mockUploadSurveyFileServer = vi.fn()
const mockCreateSurveyWithServiceRole = vi.fn()
const mockUpdateSurveyWithServiceRole = vi.fn()
const mockDeleteSurveysWithServiceRole = vi.fn()
const mockUploadInstallationFile = vi.fn()
const mockFinalizeInstallation = vi.fn()

vi.mock('@/lib/server/authz', () => ({
  assertModuleCreateOrEdit: mockAssertModuleCreateOrEdit,
  assertModuleAction: mockAssertModuleAction,
}))

vi.mock('@/lib/supabase/survey-file-upload', () => ({
  uploadSurveyFileServer: mockUploadSurveyFileServer,
}))

vi.mock('@/lib/supabase/surveys-server', () => ({
  createSurveyWithServiceRole: mockCreateSurveyWithServiceRole,
  updateSurveyWithServiceRole: mockUpdateSurveyWithServiceRole,
  deleteSurveysWithServiceRole: mockDeleteSurveysWithServiceRole,
}))

vi.mock('@/lib/supabase/installation-upload-server', () => ({
  uploadInstallationFileByFieldKey: mockUploadInstallationFile,
}))

vi.mock('@/lib/supabase/installations-finalize-server', () => ({
  finalizeInstallationFromUploadedFiles: mockFinalizeInstallation,
}))

describe('Survey sync API routes', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mockAssertModuleCreateOrEdit.mockResolvedValue({ userId: 'USR-001', role: 'surveyor' })
  })

  it('POST /api/surveys/upload-file returns meta with url', async () => {
    mockUploadSurveyFileServer.mockResolvedValue('https://cdn.example/surveys/aadhaar.jpg')
    const { POST } = await import('./upload-file/route')
    const formData = new FormData()
    formData.set('surveyId', 'SUR-001')
    formData.set('key', 'aadhaarCard')
    formData.set('file', new File([new Uint8Array([1])], 'aadhaar.jpg', { type: 'image/jpeg' }))
    const res = await POST(new Request('http://localhost/api/surveys/upload-file', { method: 'POST', body: formData }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.meta.url).toBe('https://cdn.example/surveys/aadhaar.jpg')
    expect(json.key).toBe('aadhaarCard')
  })

  it('POST /api/surveys/upload-file returns 400 when file missing', async () => {
    const { POST } = await import('./upload-file/route')
    const formData = new FormData()
    formData.set('surveyId', 'SUR-001')
    formData.set('key', 'aadhaarCard')
    const res = await POST(new Request('http://localhost/api/surveys/upload-file', { method: 'POST', body: formData }))
    expect(res.status).toBe(400)
  })

  it('POST /api/surveys/finalize creates survey', async () => {
    const created = { id: 'SUR-001', beneficiaryName: 'Test', status: 'pending' }
    mockCreateSurveyWithServiceRole.mockResolvedValue(created)
    const { POST } = await import('./finalize/route')
    const body = {
      surveyId: 'SUR-001',
      input: { beneficiaryName: 'Test', serviceNo: 'S-1', aadharNo: '123456789012' },
      meta: { aadhaarCard: { name: 'a.jpg', type: 'image/jpeg', size: 1, url: 'https://x/a.jpg' } },
      isUpdate: false,
    }
    const res = await POST(
      new Request('http://localhost/api/surveys/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.survey).toEqual(created)
  })

  it('POST /api/surveys/upload-file uses create-or-edit auth (edit-only actor)', async () => {
    mockAssertModuleCreateOrEdit.mockResolvedValue({ userId: 'USR-002', role: 'supervisor' })
    mockUploadSurveyFileServer.mockResolvedValue('https://cdn.example/site.jpg')
    const { POST } = await import('./upload-file/route')
    const formData = new FormData()
    formData.set('surveyId', 'SUR-002')
    formData.set('key', 'beneficiaryPhoto')
    formData.set('file', new File([new Uint8Array([2])], 'site.jpg', { type: 'image/jpeg' }))
    const res = await POST(new Request('http://localhost/api/surveys/upload-file', { method: 'POST', body: formData }))
    expect(res.status).toBe(200)
    expect(mockAssertModuleCreateOrEdit).toHaveBeenCalledWith(expect.any(Request), 'surveys')
  })

  it('POST /api/surveys/finalize updates survey when isUpdate', async () => {
    const updated = { id: 'SUR-001', status: 'approved' }
    mockUpdateSurveyWithServiceRole.mockResolvedValue(updated)
    const { POST } = await import('./finalize/route')
    const res = await POST(
      new Request('http://localhost/api/surveys/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          surveyId: 'SUR-001',
          input: { beneficiaryName: 'Test', serviceNo: 'S-1', aadharNo: '123456789012' },
          meta: {},
          isUpdate: true,
        }),
      }),
    )
    expect(res.status).toBe(200)
    expect(mockUpdateSurveyWithServiceRole).toHaveBeenCalled()
    expect(mockAssertModuleCreateOrEdit).toHaveBeenCalledWith(expect.any(Request), 'surveys')
  })

  it('POST /api/surveys/delete removes surveys for admin actor', async () => {
    mockAssertModuleAction.mockResolvedValue({ userId: 'USR-001', role: 'admin' })
    mockDeleteSurveysWithServiceRole.mockResolvedValue(2)
    const { POST } = await import('./delete/route')
    const res = await POST(
      new Request('http://localhost/api/surveys/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['SUR-001', 'SUR-002'] }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.deleted).toBe(2)
    expect(mockAssertModuleAction).toHaveBeenCalledWith(expect.any(Request), 'surveys', 'delete')
    expect(mockDeleteSurveysWithServiceRole).toHaveBeenCalledWith(['SUR-001', 'SUR-002'])
  })

  it('POST /api/surveys/delete returns 403 when permission denied', async () => {
    mockAssertModuleAction.mockRejectedValue(new Error('Forbidden: permission denied'))
    const { POST } = await import('./delete/route')
    const res = await POST(
      new Request('http://localhost/api/surveys/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ['SUR-001'] }),
      }),
    )
    expect(res.status).toBe(403)
  })

  it('POST /api/surveys/delete returns 400 when ids missing', async () => {
    mockAssertModuleAction.mockResolvedValue({ userId: 'USR-001', role: 'admin' })
    const { POST } = await import('./delete/route')
    const res = await POST(
      new Request('http://localhost/api/surveys/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [] }),
      }),
    )
    expect(res.status).toBe(400)
  })
})

describe('Installation sync API routes', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    mockAssertModuleCreateOrEdit.mockResolvedValue({ userId: 'USR-001', role: 'engineer' })
  })

  it('POST /api/installations/upload-file returns url', async () => {
    mockUploadInstallationFile.mockResolvedValue('https://cdn.example/inst/photo.jpg')
    const { POST } = await import('../installations/upload-file/route')
    const formData = new FormData()
    formData.set('installationId', 'INST-001')
    formData.set('fieldKey', 'file_photo1')
    formData.set('file', new File([new Uint8Array([1])], 'p.jpg', { type: 'image/jpeg' }))
    const res = await POST(
      new Request('http://localhost/api/installations/upload-file', { method: 'POST', body: formData }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.url).toContain('https://')
  })

  it('POST /api/installations/upload-file uses create-or-edit auth', async () => {
    mockAssertModuleCreateOrEdit.mockResolvedValue({ userId: 'USR-003', role: 'manager' })
    mockUploadInstallationFile.mockResolvedValue('https://cdn.example/inst/p2.jpg')
    const { POST } = await import('../installations/upload-file/route')
    const formData = new FormData()
    formData.set('installationId', 'INST-002')
    formData.set('fieldKey', 'file_photo2')
    formData.set('file', new File([new Uint8Array([2])], 'p2.jpg', { type: 'image/jpeg' }))
    const res = await POST(
      new Request('http://localhost/api/installations/upload-file', { method: 'POST', body: formData }),
    )
    expect(res.status).toBe(200)
    expect(mockAssertModuleCreateOrEdit).toHaveBeenCalledWith(expect.any(Request), 'installations')
  })

  it('POST /api/installations/finalize creates installation', async () => {
    const inst = { id: 'INST-001', customerName: 'Customer', status: 'pending' }
    mockFinalizeInstallation.mockResolvedValue(inst)
    const { POST } = await import('../installations/finalize/route')
    const res = await POST(
      new Request('http://localhost/api/installations/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          installationId: 'INST-001',
          input: { customerName: 'Customer', address: 'Addr' },
          payload: { materials: [], photos: [] },
          uploadedFiles: {},
          isUpdate: false,
        }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.installation.id).toBe('INST-001')
    expect(mockAssertModuleCreateOrEdit).toHaveBeenCalledWith(expect.any(Request), 'installations')
  })

  it('POST /api/installations/finalize updates when isUpdate', async () => {
    const inst = { id: 'INST-001', customerName: 'Customer', status: 'pending' }
    mockFinalizeInstallation.mockResolvedValue(inst)
    const { POST } = await import('../installations/finalize/route')
    const res = await POST(
      new Request('http://localhost/api/installations/finalize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          installationId: 'INST-001',
          input: { customerName: 'Customer', address: 'Addr' },
          payload: { materials: [], photos: [] },
          uploadedFiles: { file_photo1: 'https://cdn.example/p.jpg' },
          isUpdate: true,
        }),
      }),
    )
    expect(res.status).toBe(200)
    expect(mockFinalizeInstallation).toHaveBeenCalledWith(
      expect.objectContaining({ isUpdate: true }),
    )
  })
})
