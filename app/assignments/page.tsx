"use client"

import { useCallback, useState } from "react"
import Link from "next/link"
import { ArrowRight, Users, MapPin, Network } from "lucide-react"

import {
  AssignmentKpiTiles,
  AssignmentKpiTilesHeader,
  type AssignmentKpiFilter,
} from "@/components/assignments/assignment-kpi-tiles"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { refreshSupabaseSession } from "@/lib/data/auth-headers"
import { useSurveyAssignmentKpi } from "@/lib/data/hooks"
import {
  SURVEYS_INSTALLATION_FILTER_NOT_COMPLETED,
  SURVEYS_INSTALLER_FILTER_UNASSIGNED,
} from "@/lib/supabase/surveys"
import { useRole } from "@/contexts/role-context"
import { hasAnyPermissionFromMap, hasPermissionFromMap } from "@/lib/rbac"
import { useCoordinatorAssignmentMode } from "@/lib/data/project-settings"

const SINGLE_COORDINATOR_CARD = {
  title: "Section → coordinator",
  description:
    "Assign one Coordinator (Block / Village Supervisor) per section. Every location in that section — and future Excel imports — belongs to that coordinator.",
  icon: Users,
  primary: { label: "Assign coordinators", href: "/assignments/coordinators" },
  secondary: { label: "Create coordinator", href: "/users/new?next=/assignments/coordinators" },
} as const

const MANAGER_CARDS = [
  {
    title: "Section → section supervisor",
    description:
      "Manager assigns imported Excel sections to Section Supervisors. Each supervisor sees only their assigned section(s).",
    icon: Network,
    primary: { label: "Assign sections", href: "/assignments/sections" },
    secondary: { label: "Import locations", href: "/locations/import" },
  },
  {
    title: "Village blocks",
    description:
      "Group villages into named blocks (e.g. North Block). Dispatch material to the block — if a Block / Village Supervisor leaves, reassign the block in one click.",
    icon: MapPin,
    primary: { label: "Manage blocks", href: "/assignments/blocks" },
    secondary: { label: "Assign locations", href: "/assignments/locations" },
  },
] as const

const MANAGER_SINGLE_CARDS = [MANAGER_CARDS[0], SINGLE_COORDINATOR_CARD] as const

const SUPERVISOR_CARDS = [
  {
    title: "Village blocks",
    description:
      "Group villages into named blocks and assign each block to a Block / Village Supervisor. If one leaves, reassign in one click.",
    icon: MapPin,
    primary: { label: "Manage blocks", href: "/assignments/blocks" },
    secondary: { label: "Assign locations", href: "/assignments/locations" },
  },
  {
    title: "Coordinators",
    description:
      "Create new Block / Village Supervisor (Coordinator) accounts, then assign village blocks and locations to them.",
    icon: Users,
    primary: { label: "Create coordinator", href: "/users/new?next=/assignments/blocks" },
    secondary: { label: "View coordinators", href: "/users" },
  },
] as const

const SUPERVISOR_SINGLE_CARDS = [
  SINGLE_COORDINATOR_CARD,
  {
    title: "Coordinators",
    description:
      "Create new Block / Village Supervisor (Coordinator) accounts, then assign one coordinator to your section.",
    icon: Users,
    primary: { label: "Create coordinator", href: "/users/new?next=/assignments/coordinators" },
    secondary: { label: "View coordinators", href: "/users" },
  },
] as const

const COORDINATOR_CARDS = [
  {
    title: "Assign locations → installers",
    description:
      "Assign surveys/locations in your block to installers under you.",
    icon: MapPin,
    primary: { label: "Assign installers", href: "/assignments/locations" },
    secondary: { label: "Create installer", href: "/users/new" },
  },
] as const

function assignmentKpiHref(filter: AssignmentKpiFilter): string {
  const base = "/assignments/survey-installers"
  const params = new URLSearchParams()
  if (filter === "unassigned") {
    params.set("installer_filter", SURVEYS_INSTALLER_FILTER_UNASSIGNED)
  }
  if (filter === "pending") {
    params.set("installation_status", SURVEYS_INSTALLATION_FILTER_NOT_COMPLETED)
  }
  if (filter === "completed") {
    params.set("installation_status", "completed")
  }
  const q = params.toString()
  return q ? `${base}?${q}` : base
}

export default function AssignmentsHubPage() {
  const { role, roleReady, currentUser, hasSession, permissionMap } = useRole()
  const { isSingle: isSingleCoordinatorMode } = useCoordinatorAssignmentMode()
  const effectiveRole = currentUser?.role ?? role
  const showAssignmentKpi = roleReady && (effectiveRole === "admin" || effectiveRole === "manager")
  const canCreateUsers = hasAnyPermissionFromMap(effectiveRole, ["users.create", "manage_users"], permissionMap)
  const canViewUsers = hasPermissionFromMap(effectiveRole, "users.view", permissionMap)
  const canManageSections = hasPermissionFromMap(effectiveRole, "manage_projects", permissionMap)
  const canImportLocations = hasAnyPermissionFromMap(effectiveRole, ["surveys.create", "create_surveys"], permissionMap)
  const rawCards =
    effectiveRole === "village_supervisor"
      ? COORDINATOR_CARDS
      : effectiveRole === "supervisor"
        ? isSingleCoordinatorMode
          ? SUPERVISOR_SINGLE_CARDS
          : SUPERVISOR_CARDS
        : isSingleCoordinatorMode
          ? MANAGER_SINGLE_CARDS
          : MANAGER_CARDS
  const visibleCards = rawCards.filter((card) => {
    if (card.primary.href.startsWith("/users/new") && !canCreateUsers) return false
    if (card.primary.href === "/assignments/sections" && !canManageSections) return false
    return true
  })
  const { kpi, loading: kpiLoading, error: kpiError, refetch: refetchKpi } = useSurveyAssignmentKpi({
    enabled: showAssignmentKpi,
    sessionReady: hasSession === true,
  })
  const [kpiRetrying, setKpiRetrying] = useState(false)
  const retryKpi = useCallback(async () => {
    setKpiRetrying(true)
    await refreshSupabaseSession()
    await refetchKpi()
    setKpiRetrying(false)
  }, [refetchKpi])

  return (
    <div className="p-6 sm:p-8">
      <div className="mb-8 max-w-3xl">
        <h1 className="text-3xl font-bold text-foreground">Assignments</h1>
        <p className="mt-2 text-muted-foreground">
          Staff assignment is split by workflow. Use the sections below to jump to the right place. Installers,
          inspectors, and project roles are managed in different screens so permissions stay clear.
        </p>
      </div>

      {showAssignmentKpi ? (
        <div className="mb-8 max-w-6xl">
          <AssignmentKpiTilesHeader compact />
          <AssignmentKpiTiles
            kpi={kpi}
            loading={kpiLoading}
            errorMessage={kpiError?.message}
            onRetry={() => void retryKpi()}
            retrying={kpiRetrying}
            variant="compact"
            tileHref={assignmentKpiHref}
          />
        </div>
      ) : null}

      <div className="grid gap-6 md:grid-cols-2 max-w-4xl">
        {visibleCards.map((section) => {
          const Icon = section.icon
          return (
            <Card key={section.title} className="border-border bg-card shadow-sm rounded-xl flex flex-col">
              <CardHeader className="pb-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted">
                    <Icon className="h-5 w-5 text-foreground" />
                  </div>
                  <div className="min-w-0">
                    <CardTitle className="text-lg leading-snug">{section.title}</CardTitle>
                    <CardDescription className="mt-2 text-sm leading-relaxed">{section.description}</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="mt-auto flex flex-col gap-2 pt-0">
                <Button asChild className="w-full justify-between bg-gradient-primary-button text-white hover:opacity-90 rounded-xl">
                  <Link href={section.primary.href}>
                    {section.primary.label}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                {section.secondary &&
                !(section.secondary.href.startsWith("/users/new") && !canCreateUsers) &&
                !(section.secondary.href === "/users" && !canViewUsers) &&
                !(section.secondary.href === "/locations/import" && !canImportLocations) ? (
                  <Button variant="outline" asChild className="w-full rounded-xl border-border">
                    <Link href={section.secondary.href}>{section.secondary.label}</Link>
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          )
        })}
      </div>

      {canViewUsers ? (
        <Card className="mt-8 max-w-3xl border-border bg-muted/30 shadow-sm rounded-xl">
          <CardHeader className="pb-2">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-muted-foreground" />
              <CardTitle className="text-base">User accounts</CardTitle>
            </div>
            <CardDescription>
              Installers and other roles are created under Users. If a dropdown is empty, add people there first.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="secondary" asChild className="rounded-xl">
              <Link href="/users">
                Open Users
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
