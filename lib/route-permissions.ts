/**
 * Route-based permissions for navigation and access control
 */
import type { Role } from './rbac'
import { hasAnyPermissionFromMap, hasPermissionFromMap, type ModuleKey, type Permission } from './rbac'

/** Every role can reach every module for now — trim `allowedRoles` per route later to hide modules. */
export const ALL_APP_ROLES: Role[] = [
  'admin',
  'manager',
  'store_manager',
  'supervisor',
  'engineer',
  'installer',
  'surveyor',
  'government',
  'state_store_officer',
  'district_store_incharge',
  'village_supervisor',
]

/** Use with hasAnyPermissionFromMap for buttons/links matching create-route rules */
export const INSTALLATIONS_CREATE_PERMISSIONS: Permission[] = ['installations.create', 'create_installations']

export interface RouteConfig {
  href: string
  /** Optional regex for dynamic routes (checked before prefix matching in canAccessRoute) */
  pattern?: RegExp
  label: string
  icon: string
  moduleKey?: ModuleKey
  /** Roles that can access this route. If undefined, accessible to all */
  allowedRoles?: Role[]
  /** Permission required to access this route (ignored if `anyOf` is set) */
  permission?: Permission
  /** Any of these permissions grants access (OR); used for legacy + module duplicates on create flows */
  anyOf?: Permission[]
  /** When false, excluded from sidebar nav but still used by route guard */
  includeInSidebar?: boolean
}

export const ROUTE_CONFIG: RouteConfig[] = [
  {
    href: '/locations/import',
    label: 'Import Locations',
    icon: 'MapPin',
    moduleKey: 'surveys',
    anyOf: ['surveys.create', 'create_surveys'],
    includeInSidebar: false,
  },
  {
    href: '/locations',
    label: 'Locations',
    icon: 'MapPin',
    moduleKey: 'surveys',
    permission: 'surveys.view',
    includeInSidebar: false,
  },
  {
    href: '/assignments/sections',
    label: 'Section Assignments',
    icon: 'UserCog',
    moduleKey: 'projects',
    anyOf: ['manage_projects'],
    includeInSidebar: false,
  },
  {
    href: '/assignments/coordinators',
    label: 'Section Coordinators',
    icon: 'UserCog',
    permission: 'assign_staff',
    allowedRoles: ['admin', 'manager', 'supervisor'],
    includeInSidebar: false,
  },
  {
    href: '/assignments/blocks',
    label: 'Village Blocks',
    icon: 'UserCog',
    permission: 'assign_staff',
    allowedRoles: ['admin', 'manager', 'supervisor'],
    includeInSidebar: false,
  },
  {
    href: '/assignments/locations',
    label: 'Location Assignments',
    icon: 'UserCog',
    permission: 'assign_staff',
    includeInSidebar: false,
  },
  {
    href: '/material-flow',
    label: 'Serial Tracking',
    icon: 'Truck',
    moduleKey: 'warehouse',
    permission: 'warehouse.view',
    includeInSidebar: false,
  },
  {
    href: '/assignments',
    label: 'Assignments',
    icon: 'UserCog',
    permission: 'assign_staff',
  },
  // Dynamic edit flows must appear before parent paths — first match wins in canAccessRoute.
  {
    href: '/installations/[id]/edit',
    pattern: /^\/installations\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Installation',
    icon: 'Zap',
    moduleKey: 'installations',
    anyOf: ['installations.edit', 'update_installations'],
    includeInSidebar: false,
  },
  {
    href: '/surveys/[id]/edit',
    pattern: /^\/surveys\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Survey',
    icon: 'FileText',
    moduleKey: 'surveys',
    permission: 'surveys.edit',
    includeInSidebar: false,
  },
  {
    href: '/users/[id]/edit',
    pattern: /^\/users\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit User',
    icon: 'Users',
    moduleKey: 'users',
    anyOf: ['users.edit', 'manage_users'],
    includeInSidebar: false,
  },
  {
    href: '/projects/[id]/edit',
    pattern: /^\/projects\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Project',
    icon: 'FolderOpen',
    moduleKey: 'projects',
    anyOf: ['projects.edit', 'manage_projects'],
    includeInSidebar: false,
  },
  {
    href: '/inspections/[id]/edit',
    pattern: /^\/inspections\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Inspection',
    icon: 'CheckCircle',
    moduleKey: 'inspections',
    anyOf: ['inspections.edit', 'perform_inspections'],
    includeInSidebar: false,
  },
  // Create flows must appear before parent paths — first match wins in canAccessRoute.
  {
    href: '/installations/new',
    label: 'New Installation',
    icon: 'Zap',
    moduleKey: 'installations',
    anyOf: INSTALLATIONS_CREATE_PERMISSIONS,
    includeInSidebar: false,
  },
  {
    href: '/projects/new',
    label: 'New Project',
    icon: 'FolderOpen',
    moduleKey: 'projects',
    anyOf: ['projects.create', 'manage_projects'],
    includeInSidebar: false,
  },
  {
    href: '/surveys/new',
    label: 'New Survey',
    icon: 'FileText',
    moduleKey: 'surveys',
    anyOf: ['surveys.create', 'create_surveys'],
    includeInSidebar: false,
  },
  {
    href: '/users/new',
    label: 'New User',
    icon: 'Users',
    moduleKey: 'users',
    anyOf: ['users.create', 'manage_users'],
    includeInSidebar: false,
  },
  {
    href: '/warehouse/villages/new',
    label: 'New Village',
    icon: 'Package',
    moduleKey: 'warehouse',
    anyOf: ['warehouse.create'],
    includeInSidebar: false,
  },
  {
    href: '/warehouse/inward/[id]/edit',
    pattern: /^\/warehouse\/inward\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Inward',
    icon: 'Package',
    moduleKey: 'warehouse',
    permission: 'warehouse.edit',
    includeInSidebar: false,
  },
  {
    href: '/warehouse/inward/new',
    label: 'New Inward',
    icon: 'Package',
    moduleKey: 'warehouse',
    anyOf: ['warehouse.create'],
    includeInSidebar: false,
  },
  {
    href: '/warehouse/dispatch/excel',
    label: 'Excel Material Mapping',
    icon: 'Package',
    moduleKey: 'warehouse',
    permission: 'warehouse.create',
    includeInSidebar: false,
  },
  {
    href: '/warehouse/dispatch/[id]/edit',
    pattern: /^\/warehouse\/dispatch\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Dispatch',
    icon: 'Package',
    moduleKey: 'warehouse',
    permission: 'warehouse.edit',
    includeInSidebar: false,
  },
  {
    href: '/warehouse/dispatch/new',
    label: 'New Dispatch',
    icon: 'Package',
    moduleKey: 'warehouse',
    anyOf: ['warehouse.create', 'warehouse.edit'],
    includeInSidebar: false,
  },
  {
    href: '/warehouse/returns/[id]/edit',
    pattern: /^\/warehouse\/returns\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Return',
    icon: 'Package',
    moduleKey: 'warehouse',
    permission: 'warehouse.edit',
    includeInSidebar: false,
  },
  {
    href: '/warehouse/returns/new',
    label: 'New Return',
    icon: 'Package',
    moduleKey: 'warehouse',
    anyOf: ['warehouse.create'],
    includeInSidebar: false,
  },
  {
    href: '/warehouse/supplier-returns/new',
    label: 'New Supplier Return',
    icon: 'Package',
    moduleKey: 'warehouse',
    anyOf: ['warehouse.create'],
    includeInSidebar: false,
  },
  {
    href: '/warehouse/reallocation/allocations/[id]/edit',
    pattern: /^\/warehouse\/reallocation\/allocations\/[^/]+\/edit(?:\/|$)/,
    label: 'Edit Allocation',
    icon: 'Package',
    moduleKey: 'warehouse',
    permission: 'warehouse.edit',
    includeInSidebar: false,
  },
  {
    href: '/warehouse/allotments/new',
    label: 'New Allotment',
    icon: 'Package',
    moduleKey: 'warehouse',
    anyOf: ['warehouse.create'],
    includeInSidebar: false,
  },
  { href: '/surveys', label: 'Surveys', icon: 'FileText', moduleKey: 'surveys', permission: 'surveys.view' },
  { href: '/installations', label: 'Installations', icon: 'Zap', moduleKey: 'installations', permission: 'installations.view' },
  { href: '/warehouse', label: 'Warehouse', icon: 'Package', moduleKey: 'warehouse', permission: 'warehouse.view' },
  { href: '/inspections', label: 'Inspections', icon: 'CheckCircle', moduleKey: 'inspections', permission: 'inspections.view' },
  { href: '/projects', label: 'Projects', icon: 'FolderOpen', moduleKey: 'projects', permission: 'projects.view' },
  { href: '/users', label: 'Users', icon: 'Users', moduleKey: 'users', permission: 'users.view' },
]

export const GENERAL_ROUTES: RouteConfig[] = [
  { href: '/dashboard', label: 'Dashboard', icon: 'LayoutDashboard', moduleKey: 'dashboard', permission: 'dashboard.view' },
  { href: '/profile', label: 'Profile', icon: 'User', moduleKey: 'profile', permission: 'profile.view' },
  { href: '/settings', label: 'Settings', icon: 'Settings', moduleKey: 'settings', permission: 'settings.view' },
  { href: '/sync', label: 'Sync status', icon: 'RefreshCw' },
  { href: '/help', label: 'Help', icon: 'HelpCircle', moduleKey: 'help', permission: 'help.view' },
  { href: '/logout', label: 'Logout', icon: 'LogOut' },
]

/**
 * Check if a role can access a specific route
 */
export function canAccessRoute(
  role: Role,
  href: string,
  permissionMap: Record<Role, Permission[]> | null = null,
): boolean {
  
  // Check route config (pattern-matched dynamic routes first, then prefix match)
  const matchesRoute = (r: RouteConfig) =>
    r.pattern ? r.pattern.test(href) : href.startsWith(r.href) || href === r.href
  const route = ROUTE_CONFIG.find(matchesRoute)
  const generalRoute = GENERAL_ROUTES.find(matchesRoute)
  const targetRoute = route ?? generalRoute
  if (!targetRoute) return false // Deny unknown app routes by default

  if (targetRoute.anyOf && targetRoute.anyOf.length > 0) {
    if (!hasAnyPermissionFromMap(role, targetRoute.anyOf, permissionMap)) {
      return false
    }
  } else if (targetRoute.permission && !hasPermissionFromMap(role, targetRoute.permission, permissionMap)) {
    return false
  }

  if (!targetRoute.allowedRoles) return true

  return targetRoute.allowedRoles.includes(role)
}

/**
 * Filter routes based on user role
 */
export function getAccessibleRoutes(
  role: Role,
  permissionMap: Record<Role, Permission[]> | null = null,
): RouteConfig[] {
  return ROUTE_CONFIG.filter(route => {
    if (route.includeInSidebar === false) return false
    if (route.anyOf && route.anyOf.length > 0) {
      if (!hasAnyPermissionFromMap(role, route.anyOf, permissionMap)) return false
    } else if (route.permission && !hasPermissionFromMap(role, route.permission, permissionMap)) return false
    if (!route.allowedRoles) return true
    return route.allowedRoles.includes(role)
  })
}
