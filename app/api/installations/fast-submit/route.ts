import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { ACTIVE_PROJECT_ID } from '@/lib/data/active-project'
import { getNextInstallationId } from '@/lib/supabase/installations-server'

// Bypass Supabase v2 complex generic type inference
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function q(client: any): { from: (table: string) => any } {
  return client as unknown as { from: (table: string) => any }
}

const BUCKET = 'solar_bucket'

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
}

export async function POST(req: Request) {
  try {
    const formData = await req.formData()
    const rawInput = formData.get('input')
    if (typeof rawInput !== 'string') {
      return NextResponse.json({ error: 'Missing input payload' }, { status: 400 })
    }

    const input = JSON.parse(rawInput) as {
      surveyId?: string
      serviceNo: string
      consumerName?: string
      mobile?: string
      panel1?: string
      panel2?: string
      panel3?: string
      panel4?: string
      structureSerial?: string
      inverterSerial?: string
      earthingDetails?: string
      latitude?: number
      longitude?: number
      timestamp?: string
    }

    const supabase = createSupabaseServerClient({ useServiceRole: true })

    // 1. Resolve Survey if surveyId is not provided
    let surveyId = input.surveyId
    let customerName = input.consumerName || 'Consumer'
    let address = 'Field Location'

    if (input.serviceNo) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: survey } = await q(supabase)
        .from('surveys')
        .select('id, beneficiary_name, site_location')
        .eq('service_no', input.serviceNo.trim())
        .maybeSingle() as { data: { id: string; beneficiary_name?: string; site_location?: { village?: string; district?: string } } | null }

      if (survey) {
        surveyId = survey.id
        customerName = survey.beneficiary_name || customerName
        if (survey.site_location) {
          address = `${survey.site_location.village || ''}, ${survey.site_location.district || ''}`
        }
      }
    }

    // 2. Generate Next Installation ID (INST-XXX)
    const instId = await getNextInstallationId()

    // 3. Upload Photo if provided
    const photoFile = formData.get('photos')
    let photoUrl = ''
    if (photoFile instanceof Blob && photoFile.size > 0) {
      const fileName = photoFile instanceof File ? photoFile.name : `photo_${instId}.jpg`
      const safeName = sanitizeFileName(fileName)
      const path = `${instId}/installation_photo_${safeName}`
      const { error: uploadErr } = await supabase.storage.from(BUCKET).upload(path, photoFile, {
        cacheControl: '3600',
        upsert: true,
        contentType: photoFile.type || 'image/jpeg'
      })
      if (!uploadErr) {
        const { data: pubData } = supabase.storage.from(BUCKET).getPublicUrl(path)
        photoUrl = pubData.publicUrl
      }
    }

    // 4. Format Materials & Photos JSON
    const panels = [input.panel1, input.panel2, input.panel3, input.panel4].filter(Boolean)
    const materials = [
      { id: 'mat_panels', name: 'Solar Panels', serials: panels, quantity: panels.length },
      { id: 'mat_inverter', name: 'Inverter', serial: input.inverterSerial || '' },
      { id: 'mat_structure', name: 'Mounting Structure', serial: input.structureSerial || '' },
      { id: 'mat_earthing', name: 'Earthing', details: input.earthingDetails || '' }
    ]

    const photos = photoUrl ? [
      {
        id: `p_${Date.now()}`,
        category: 'overall',
        url: photoUrl,
        latitude: input.latitude,
        longitude: input.longitude,
        timestamp: input.timestamp || new Date().toISOString()
      }
    ] : []

    // 5. Insert Installation Record
    const newRow = {
      id: instId,
      project_id: ACTIVE_PROJECT_ID,
      survey_id: surveyId || null,
      customer_name: customerName,
      address,
      status: 'completed',
      materials,
      photos,
      submitted_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
      activity: [{ at: new Date().toISOString(), action: 'created', message: `Installation ${instId} raised via Fast Installer App` }]
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: insertErr } = await q(supabase).from('installations').insert(newRow as any)
    if (insertErr) throw insertErr

    // 6. Update Survey Status to 'installed' / 'installation_completed'
    if (surveyId) {
      await q(supabase)
        .from('surveys')
        .update({
          status: 'installed',
          latest_installation_id: instId,
          latest_installation_status: 'completed'
        })
        .eq('id', surveyId)
    }

    return NextResponse.json({
      success: true,
      installationId: instId,
      surveyId,
      message: `Installation ${instId} successfully raised!`
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to raise installation'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
