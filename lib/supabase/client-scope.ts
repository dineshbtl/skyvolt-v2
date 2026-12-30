/**
 * Pure V1 browser-side survey scope resolver matching `lib/server/location-scope.ts`.
 * Ensures Dashboard, Surveys list, and counts strictly scope:
 * - supervisor (Section Supervisor) → assigned sections in `profiles.assigned_locations`
 * - village_supervisor → `surveys.site_details->>villageSupervisorId`
 * - installer → `surveys.installer_id`
 * - admin / manager / store_manager → all surveys
 */
export type BrowserSurveyScope =
  | { mode: 'all' }
  | { mode: 'sections'; sectionNames: string[] }
  | { mode: 'village_supervisor'; userId: string }
  | { mode: 'installer'; userId: string }

const CURRENT_USER_STORAGE_KEY = 'solarepc.currentUser'

export async function getBrowserSurveyScope(): Promise<BrowserSurveyScope> {
  if (typeof window === 'undefined') return { mode: 'all' }

  // Prefer live profile fetch so section reassignments reflect immediately on refresh
  try {
    const { getSupabaseBrowserClient } = await import('@/lib/supabase/client')
    const supabase = getSupabaseBrowserClient()
    const { data: { session } } = await supabase.auth.getSession()
    const authUserId = session?.user?.id
    if (authUserId) {
      const { data: profile } = await (supabase as unknown as { from: (t: string) => any })
        .from('profiles')
        .select('id, role, assigned_locations')
        .eq('auth_user_id', authUserId)
        .maybeSingle()

      if (profile?.id && profile?.role) {
        if (profile.role === 'supervisor') {
          const secs = Array.isArray(profile.assigned_locations)
            ? [...new Set(profile.assigned_locations.map((s: unknown) => String(s).trim()).filter(Boolean))]
            : []
          return { mode: 'sections', sectionNames: secs }
        }
        if (profile.role === 'village_supervisor') {
          return { mode: 'village_supervisor', userId: String(profile.id) }
        }
        if (profile.role === 'installer') {
          return { mode: 'installer', userId: String(profile.id) }
        }
        return { mode: 'all' }
      }
    }
  } catch {
    // Fall back to cached user below
  }

  try {
    const raw = window.localStorage.getItem(CURRENT_USER_STORAGE_KEY)
    if (!raw) return { mode: 'all' }
    const user = JSON.parse(raw) as { id?: string; role?: string; assignedLocations?: string[] }
    if (user.role === 'supervisor') {
      const secs = Array.isArray(user.assignedLocations)
        ? [...new Set(user.assignedLocations.map((s) => String(s).trim()).filter(Boolean))]
        : []
      return { mode: 'sections', sectionNames: secs }
    }
    if (user.role === 'village_supervisor' && user.id) {
      return { mode: 'village_supervisor', userId: user.id }
    }
    if (user.role === 'installer' && user.id) {
      return { mode: 'installer', userId: user.id }
    }
  } catch {
    // ignore
  }

  return { mode: 'all' }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyBrowserSurveyScope<T>(query: T, scope: BrowserSurveyScope): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = query as any
  if (scope.mode === 'sections') {
    if (scope.sectionNames.length === 0) {
      return q.eq('id', '__none__')
    }
    return q.in('site_location->>section', scope.sectionNames)
  }
  if (scope.mode === 'village_supervisor') {
    return q.eq('site_details->>villageSupervisorId', scope.userId)
  }
  if (scope.mode === 'installer') {
    return q.eq('installer_id', scope.userId)
  }
  return query
}
