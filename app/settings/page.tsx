"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Loader2, Settings, Bell, Shield, Database, Globe, Clock, Info, Sun, ChevronRight } from "lucide-react"
import { getCurrentProfileFromSupabase } from "@/lib/supabase/users"
import type { User } from "@/lib/store/users"
import {
  getNotificationPermissionState,
  requestSyncNotificationPermission,
  type NotificationPermissionState,
} from "@/lib/notifications/sync-notifications"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  fetchProjectSettings,
  updateProjectCoordinatorMode,
  updateProjectInstallationWorkflowMode,
} from "@/lib/data/project-settings"
import {
  COORDINATOR_ASSIGNMENT_MODE_LABELS,
  INSTALLATION_WORKFLOW_MODE_LABELS,
  type CoordinatorAssignmentMode,
  type InstallationWorkflowMode,
} from "@/lib/installation-workflow"
import { toast } from "@/hooks/use-toast"

// Application settings configuration
const appSettings = {
  version: "1.0.0",
  environment: process.env.NODE_ENV || "development",
  features: {
    analytics: true,
  },
  limits: {
    maxProjects: 100,
    maxSurveys: 1000,
    maxInstallations: 500,
    maxStorage: "5GB",
  },
}

function notificationBadgeLabel(state: NotificationPermissionState): string {
  if (state === "unsupported") return "Not supported"
  if (state === "granted") return "Enabled"
  if (state === "denied") return "Blocked"
  return "Off"
}

export default function SettingsPage() {
  const [profile, setProfile] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermissionState>("default")
  const [workflowMode, setWorkflowMode] = useState<InstallationWorkflowMode>("pre_assigned")
  const [coordinatorMode, setCoordinatorMode] = useState<CoordinatorAssignmentMode>("single")
  const [workflowLoading, setWorkflowLoading] = useState(false)
  const [workflowSaving, setWorkflowSaving] = useState(false)
  const [coordinatorSaving, setCoordinatorSaving] = useState(false)

  useEffect(() => {
    setNotificationPermission(getNotificationPermissionState())
  }, [])

  const enableNotifications = useCallback(async () => {
    const next = await requestSyncNotificationPermission()
    setNotificationPermission(next)
  }, [])

  useEffect(() => {
    async function loadProfile() {
      try {
        const data = await getCurrentProfileFromSupabase()
        setProfile(data)
      } catch (err) {
        console.error("Error loading profile:", err)
      } finally {
        setLoading(false)
      }
    }
    loadProfile()
  }, [])

  const canManageWorkflow = profile?.role === "admin" || profile?.role === "manager"

  useEffect(() => {
    if (!canManageWorkflow) return
    let cancelled = false
    async function loadWorkflow() {
      setWorkflowLoading(true)
      try {
        const data = await fetchProjectSettings()
        if (!cancelled) {
          setWorkflowMode(data.installationWorkflowMode)
          setCoordinatorMode(data.coordinatorAssignmentMode ?? "single")
        }
      } catch (err) {
        console.error("Error loading workflow settings:", err)
      } finally {
        if (!cancelled) setWorkflowLoading(false)
      }
    }
    void loadWorkflow()
    return () => {
      cancelled = true
    }
  }, [canManageWorkflow])

  const handleWorkflowChange = useCallback(async (value: InstallationWorkflowMode) => {
    setWorkflowSaving(true)
    try {
      const data = await updateProjectInstallationWorkflowMode(value)
      setWorkflowMode(data.installationWorkflowMode)
      toast({
        title: "Installer workflow updated",
        description: `Mode is now ${INSTALLATION_WORKFLOW_MODE_LABELS[data.installationWorkflowMode]}.`,
      })
    } catch (err) {
      toast({
        title: "Could not save workflow setting",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setWorkflowSaving(false)
    }
  }, [])

  const handleCoordinatorModeChange = useCallback(async (value: CoordinatorAssignmentMode) => {
    setCoordinatorSaving(true)
    try {
      const data = await updateProjectCoordinatorMode(value)
      setCoordinatorMode(data.coordinatorAssignmentMode)
      toast({
        title: "Coordinator mode updated",
        description: `Sections now use: ${COORDINATOR_ASSIGNMENT_MODE_LABELS[data.coordinatorAssignmentMode]}.`,
      })
    } catch (err) {
      toast({
        title: "Could not save coordinator mode",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setCoordinatorSaving(false)
    }
  }, [])

  return (
    <div className="min-h-screen">
      <main className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
        <div className="mb-6 sm:mb-8">
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-gradient-green">Settings</h1>
          <p className="mt-2 text-sm sm:text-base text-muted-foreground">
            View application configuration and preferences
          </p>
        </div>

        <div className="space-y-6">
          {/* Administration — Strapi-style entry to Roles */}
          <Card className="border-border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Shield className="h-5 w-5 text-primary" />
                Administration
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                <Link
                  href="/settings/roles"
                  className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/20 p-4 transition-colors hover:bg-muted/40"
                >
                  <div>
                    <p className="font-medium text-foreground">Users & permissions · Roles</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Configure permissions for Admin, Manager, Engineer, Surveyor, and Government — like Strapi&apos;s role editor.
                    </p>
                  </div>
                  <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                </Link>
                {(profile?.role === "admin" || profile?.role === "manager") ? (
                  <Link
                    href="/settings/activity-log"
                    className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/20 p-4 transition-colors hover:bg-muted/40"
                  >
                    <div>
                      <p className="font-medium text-foreground">Activity log</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        View user actions, installations, and survey assignments by date.
                      </p>
                    </div>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
                  </Link>
                ) : null}
              </div>
            </CardContent>
          </Card>

          {canManageWorkflow ? (
            <Card className="border-border bg-card shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
                  <Settings className="h-5 w-5 text-primary" />
                  Installer workflow (Pre-assigned / Self-service)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3 rounded-lg bg-muted/30 p-4">
                  <div>
                    <Label htmlFor="installer-workflow-mode">Assignment mode</Label>
                    <p className="mt-1 text-sm text-muted-foreground">
                      <strong>Self-service</strong> lets installers pick supervisor-ready households without manager
                      assignment. <strong>Pre-assigned</strong> requires Assignments first.
                    </p>
                  </div>
                  <Select
                    value={workflowMode}
                    onValueChange={(value) => void handleWorkflowChange(value as InstallationWorkflowMode)}
                    disabled={workflowLoading || workflowSaving}
                  >
                    <SelectTrigger id="installer-workflow-mode" className="max-w-md bg-background">
                      <SelectValue placeholder="Select workflow" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pre_assigned">{INSTALLATION_WORKFLOW_MODE_LABELS.pre_assigned}</SelectItem>
                      <SelectItem value="self_service">{INSTALLATION_WORKFLOW_MODE_LABELS.self_service}</SelectItem>
                    </SelectContent>
                  </Select>
                  {workflowSaving ? (
                    <p className="text-xs text-muted-foreground inline-flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Saving…
                    </p>
                  ) : null}
                </div>

                <div className="mt-4 space-y-3 rounded-lg bg-muted/30 p-4">
                  <div>
                    <Label htmlFor="coordinator-assignment-mode">Coordinator mode per section</Label>
                    <p className="mt-1 text-sm text-muted-foreground">
                      <strong>Single coordinator</strong> gives each section one coordinator with 1-click assignment &amp;
                      reassignment (new Excel imports inherit that coordinator automatically).{" "}
                      <strong>Multiple coordinators</strong> enables village blocks and per-location splitting.
                      Existing site assignments stay untouched until a supervisor reassigns.
                    </p>
                  </div>
                  <Select
                    value={coordinatorMode}
                    onValueChange={(value) => void handleCoordinatorModeChange(value as CoordinatorAssignmentMode)}
                    disabled={workflowLoading || coordinatorSaving}
                  >
                    <SelectTrigger id="coordinator-assignment-mode" className="max-w-md bg-background">
                      <SelectValue placeholder="Select coordinator mode" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="single">{COORDINATOR_ASSIGNMENT_MODE_LABELS.single}</SelectItem>
                      <SelectItem value="multiple">{COORDINATOR_ASSIGNMENT_MODE_LABELS.multiple}</SelectItem>
                    </SelectContent>
                  </Select>
                  {coordinatorSaving ? (
                    <p className="text-xs text-muted-foreground inline-flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Saving…
                    </p>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* User Settings Card */}
          <Card className="border-border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Shield className="h-5 w-5 text-primary" />
                Account Settings
              </CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : profile ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="p-4 rounded-lg bg-muted/30">
                    <p className="text-sm font-medium text-muted-foreground">Your Role</p>
                    <p className="text-foreground capitalize mt-1">{profile.role}</p>
                  </div>
                  <div className="p-4 rounded-lg bg-muted/30">
                    <p className="text-sm font-medium text-muted-foreground">Account Status</p>
                    <div className="mt-1">
                      <Badge className={profile.status === "active" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}>
                        {profile.status || "inactive"}
                      </Badge>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground">Not logged in</p>
              )}
            </CardContent>
          </Card>

          {/* Application Info Card */}
          <Card className="border-border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Info className="h-5 w-5 text-primary" />
                Application Information
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex items-start gap-3 p-4 rounded-lg bg-muted/30">
                  <Database className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Version</p>
                    <p className="text-foreground">{appSettings.version}</p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-4 rounded-lg bg-muted/30">
                  <Globe className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Environment</p>
                    <p className="text-foreground capitalize">{appSettings.environment}</p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-4 rounded-lg bg-muted/30">
                  <Clock className="h-5 w-5 text-muted-foreground mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">Server Time</p>
                    <p className="text-foreground">
                      {new Date().toLocaleString("en-US", {
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZoneName: "short",
                      })}
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Feature Settings Card */}
          <Card className="border-border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Settings className="h-5 w-5 text-primary" />
                Feature Settings
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                <div className="flex items-center justify-between p-4 rounded-lg bg-muted/30">
                  <div className="flex items-center gap-3">
                    <Sun className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <p className="text-foreground font-medium">Appearance</p>
                      <p className="text-sm text-muted-foreground">
                        Light mode only. System and browser dark preferences are ignored.
                      </p>
                    </div>
                  </div>
                  <Badge variant="outline" className="bg-green-100 text-green-800">
                    Light
                  </Badge>
                </div>

                <div className="flex flex-col gap-3 p-4 rounded-lg bg-muted/30 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <Bell className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <p className="text-foreground font-medium">Sync notifications</p>
                      <p className="text-sm text-muted-foreground">
                        Browser alert when offline surveys or installations finish uploading
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge
                      variant="outline"
                      className={
                        notificationPermission === "granted"
                          ? "bg-green-100 text-green-800"
                          : notificationPermission === "denied"
                            ? "bg-red-100 text-red-800"
                            : ""
                      }
                    >
                      {notificationBadgeLabel(notificationPermission)}
                    </Badge>
                    {notificationPermission !== "granted" && notificationPermission !== "unsupported" && (
                      <Button type="button" size="sm" variant="outline" onClick={() => void enableNotifications()}>
                        Enable
                      </Button>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between p-4 rounded-lg bg-muted/30">
                  <div className="flex items-center gap-3">
                    <Shield className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <p className="text-foreground font-medium">Analytics</p>
                      <p className="text-sm text-muted-foreground">Help improve the application</p>
                    </div>
                  </div>
                  <Badge variant="outline" className="bg-green-100 text-green-800">
                    {appSettings.features.analytics ? "Enabled" : "Disabled"}
                  </Badge>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* System Limits Card */}
          <Card className="border-border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Database className="h-5 w-5 text-primary" />
                System Limits
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="p-4 rounded-lg bg-muted/30 text-center">
                  <p className="text-3xl font-bold text-primary">{appSettings.limits.maxProjects}</p>
                  <p className="text-sm text-muted-foreground mt-1">Max Projects</p>
                </div>
                <div className="p-4 rounded-lg bg-muted/30 text-center">
                  <p className="text-3xl font-bold text-primary">{appSettings.limits.maxSurveys}</p>
                  <p className="text-sm text-muted-foreground mt-1">Max Surveys</p>
                </div>
                <div className="p-4 rounded-lg bg-muted/30 text-center">
                  <p className="text-3xl font-bold text-primary">{appSettings.limits.maxInstallations}</p>
                  <p className="text-sm text-muted-foreground mt-1">Max Installations</p>
                </div>
                <div className="p-4 rounded-lg bg-muted/30 text-center">
                  <p className="text-3xl font-bold text-primary">{appSettings.limits.maxStorage}</p>
                  <p className="text-sm text-muted-foreground mt-1">Storage Limit</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Read-only Notice */}
          <Card className="border-border bg-muted/30 shadow-sm">
            <CardContent className="pt-6">
              <div className="flex items-start gap-3">
                <Info className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="font-medium text-foreground">Reference settings</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Overview items below are for reference. To change what each role can do, open{" "}
                    <Link href="/settings/roles" className="font-medium text-green-700 underline underline-offset-2">
                      Settings → Roles
                    </Link>
                    .
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  )
}
