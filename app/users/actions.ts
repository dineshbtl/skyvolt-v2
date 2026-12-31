"use server"

import { cookies, headers } from "next/headers"
import { createServerClient } from "@supabase/ssr"
import type { CreateUserInput, UpdateUserInput, User } from "@/lib/store/users"
import { CreateUserSchema } from "@/lib/store/users"
import type { Role } from "@/lib/rbac"
import { normalizeAppRole, ROLES_LIST } from "@/lib/rbac"
import { actorHasAnyPermission, getRolePermissionMapForAuthz } from "@/lib/server/role-permissions-map"
import { isSupabaseConfigured } from "@/lib/supabase/config"
import { createSupabaseServerClient } from "@/lib/supabase/server"
import { resolveSupabaseApiUrl } from "@/lib/supabase/resolve-api-url"
import { createUserInSupabase, updateUserInSupabaseAdmin, deleteUserInSupabaseAdmin } from "@/lib/supabase/users"

const FULL_USER_ADMIN_ROLES = new Set<Role>(["admin", "manager"])

async function resolveActionActor(accessToken?: string): Promise<{ userId: string; role: Role }> {
  const admin = createSupabaseServerClient({ useServiceRole: true })
  let authUserId: string | null = null

  if (accessToken?.trim()) {
    const supabaseAuth = createSupabaseServerClient()
    const {
      data: { user },
      error,
    } = await supabaseAuth.auth.getUser(accessToken.trim())
    if (!error && user?.id) {
      authUserId = user.id
    }
  }

  if (!authUserId) {
    const cookieStore = await cookies()
    const headerStore = await headers()
    const requestHost = headerStore.get("host")?.split(":")[0]?.trim()
    const supabaseUrl = resolveSupabaseApiUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, requestHost)
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (supabaseUrl && supabaseAnonKey) {
      const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
        cookies: {
          getAll() {
            return cookieStore.getAll()
          },
          setAll() {
            // Server Actions reading auth only
          },
        },
      })
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser()
      if (!error && user?.id) {
        authUserId = user.id
      }
    }
  }

  if (!authUserId) {
    throw new Error("Unauthorized: please sign in again.")
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: profile, error: profErr } = await (admin as any)
    .from("profiles")
    .select("id, role")
    .eq("auth_user_id", authUserId)
    .maybeSingle()

  if (profErr || !profile?.id || !profile?.role) {
    throw new Error("Unauthorized: could not verify your account role.")
  }

  const normalizedRole = normalizeAppRole(String(profile.role))
  if (!normalizedRole) {
    throw new Error("Unauthorized: invalid role.")
  }

  return { userId: String(profile.id), role: normalizedRole }
}

/**
 * Server Action: create a user. Runs on the server so SUPABASE_SERVICE_ROLE_KEY
 * is available. Enforces caller role rules:
 * - admin / manager: any role
 * - supervisor (Section Supervisor): village_supervisor (Coordinator) only
 * - village_supervisor (Coordinator): installer only
 */
export async function createUserAction(input: CreateUserInput, accessToken?: string): Promise<User> {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local.")
  }
  const actor = await resolveActionActor(accessToken)
  const permMap = await getRolePermissionMapForAuthz()
  if (!actorHasAnyPermission(actor, ["users.create", "manage_users"], permMap)) {
    throw new Error("Forbidden: you do not have permission to create users.")
  }
  const parsed = CreateUserSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error(parsed.error.errors.map((e) => e.message).join("; "))
  }

  if (!FULL_USER_ADMIN_ROLES.has(actor.role)) {
    if (actor.role === "supervisor") {
      if (parsed.data.role !== "village_supervisor") {
        throw new Error("Forbidden: Section Supervisors can only create Coordinators (Block / Village Supervisors).")
      }
    } else if (actor.role === "village_supervisor") {
      if (parsed.data.role !== "installer") {
        throw new Error("Forbidden: Coordinators can only create Installers.")
      }
    } else {
      throw new Error("Forbidden: you do not have permission to create users.")
    }
  }

  try {
    return await createUserInSupabase(parsed.data)
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown create-user error"
    throw new Error(`Create user failed: ${message}`)
  }
}

/**
 * Server Action: update a user (including status active/inactive). Uses admin client; restricted to admin/manager.
 */
export async function updateUserAction(userId: string, input: UpdateUserInput): Promise<User> {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured.")
  }
  const actor = await resolveActionActor()
  const permMap = await getRolePermissionMapForAuthz()
  if (!actorHasAnyPermission(actor, ["users.edit", "manage_users"], permMap)) {
    throw new Error("Forbidden: you do not have permission to edit users.")
  }
  if (!FULL_USER_ADMIN_ROLES.has(actor.role)) {
    throw new Error("Forbidden: only Admins or Managers can edit users.")
  }
  return updateUserInSupabaseAdmin(userId, input)
}

/**
 * Server Action: change a user's role from the users table. Restricted to admin/manager.
 */
export async function updateUserRoleAction(userId: string, role: Role): Promise<User> {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured.")
  }
  const actor = await resolveActionActor()
  const permMap = await getRolePermissionMapForAuthz()
  if (!actorHasAnyPermission(actor, ["users.edit", "manage_users"], permMap)) {
    throw new Error("Forbidden: you do not have permission to change user roles.")
  }
  if (!FULL_USER_ADMIN_ROLES.has(actor.role)) {
    throw new Error("Forbidden: only Admins or Managers can change user roles.")
  }
  if (!ROLES_LIST.includes(role)) {
    throw new Error("Invalid role.")
  }
  return updateUserInSupabaseAdmin(userId, { role })
}

/**
 * Server Action: delete a user. Restricted to admin/manager.
 */
export async function deleteUserAction(userId: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured.")
  }
  const actor = await resolveActionActor()
  const permMap = await getRolePermissionMapForAuthz()
  if (!actorHasAnyPermission(actor, ["users.delete", "manage_users"], permMap)) {
    throw new Error("Forbidden: you do not have permission to delete users.")
  }
  if (!FULL_USER_ADMIN_ROLES.has(actor.role)) {
    throw new Error("Forbidden: only Admins or Managers can delete users.")
  }
  return deleteUserInSupabaseAdmin(userId)
}
