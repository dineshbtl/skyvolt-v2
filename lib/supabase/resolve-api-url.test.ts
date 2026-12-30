import { describe, expect, it } from 'vitest'
import { resolveSupabaseApiUrl } from '@/lib/supabase/resolve-api-url'

describe('resolveSupabaseApiUrl', () => {
  it('rewrites localhost to page hostname for LAN/production access', () => {
    expect(
      resolveSupabaseApiUrl('http://localhost:8000', 'solarapp.brihaspathi.com'),
    ).toBe('http://solarapp.brihaspathi.com:8000')
  })

  it('leaves non-localhost URLs unchanged', () => {
    expect(
      resolveSupabaseApiUrl('https://api.example.com', 'solarapp.brihaspathi.com'),
    ).toBe('https://api.example.com')
  })

  it('keeps localhost when page is localhost', () => {
    expect(resolveSupabaseApiUrl('http://localhost:8000', 'localhost')).toBe(
      'http://localhost:8000',
    )
  })

  it('keeps configured loopback URL when Next.js binds 0.0.0.0 or ::1', () => {
    expect(resolveSupabaseApiUrl('http://127.0.0.1:8005', '0.0.0.0')).toBe(
      'http://127.0.0.1:8005',
    )
    expect(resolveSupabaseApiUrl('http://127.0.0.1:8005', '::1')).toBe(
      'http://127.0.0.1:8005',
    )
    expect(resolveSupabaseApiUrl('http://127.0.0.1:8005', '[::1]')).toBe(
      'http://127.0.0.1:8005',
    )
  })
})
