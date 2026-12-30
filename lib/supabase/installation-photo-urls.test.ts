import { describe, expect, it } from 'vitest'
import { buildInstallationPhotoStoragePath } from '@/lib/supabase/installation-photo-urls'

describe('buildInstallationPhotoStoragePath', () => {
  it('uses _overall_ segment to match server upload paths', () => {
    const path = buildInstallationPhotoStoragePath('INST-1', 'photo-abc', 'site_overview', 'My Photo.jpg')
    expect(path).toBe('INST-1/photo-abc_overall_My_Photo.jpg')
  })
})
