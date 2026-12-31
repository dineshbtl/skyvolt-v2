'use server'

import type { Permission, Role } from '@/lib/rbac'
import { ALL_PERMISSIONS, ROLES_LIST, syncLegacyFromModulePermissions } from '@/lib/rbac'
import { invalidateRolePermissionMapCache } from '@/lib/server/role-permissions-map'
import { assertSupabaseConfigured } from '@/lib/supabase/config'
import { upsertAllRolePermissionsInSupabase } from '@/lib/supabase/role-permissions'

function sanitizeMap(map: Record<Role, Permission[]>): Record<Role, Permission[]> {
  const out = {} as Record<Role, Permission[]>
  for (const role of ROLES_LIST) {
    const raw = map[role] ?? []
    const filtered = raw.filter((p) => ALL_PERMISSIONS.includes(p))
    out[role] = syncLegacyFromModulePermissions(filtered)
  }
  return out
}

export async function saveRolePermissionsMapAction(map: Record<Role, Permission[]>): Promise<void> {
  assertSupabaseConfigured()
  await upsertAllRolePermissionsInSupabase(sanitizeMap(map))
  invalidateRolePermissionMapCache()
}
