"use client"

import { useState } from "react"
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Globe,
  KeyRound,
  Loader2,
  MessageSquareWarning,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/hooks/use-toast"
import { buildAuthHeaders } from "@/lib/data/auth-headers"
import { fetchWithTimeout } from "@/lib/data/fetch-with-timeout"
import { offlineDB } from "@/lib/data/offline-db"
import {
  dispatchAlertsRefresh,
  extractPostInstallWorkflow,
  getActiveStageReason,
  getEffectivePostInstallStage,
  getPostInstallStageMeta,
  isReasonableStage,
  type PostInstallStage,
  type PostInstallWorkflowAction,
  type StageReasonStage,
} from "@/lib/installation-post-workflow"
import { formatSafeDateTime } from "@/lib/format-safe-date"
import type { Installation } from "@/lib/store/installations"

const ALLOWED_ROLES = new Set(["admin", "manager", "supervisor", "village_supervisor"])

export const STAGE_REASON_PRESETS: Record<StageReasonStage, string[]> = {
  dcr_pending: [
    "Waiting for customer document",
    "Name / service no mismatch",
    "Site verification pending",
    "Portal / technical issue",
  ],
  portal_pending: [
    "Portal server down",
    "Waiting for supervisor approval",
    "Document upload pending",
    "Network / connectivity issue",
  ],
  otp_pending: [
    "Customer not answering call",
    "Registered mobile unreachable",
    "OTP expired — will retry",
    "Customer requested later time",
  ],
}

export function PendingReasonDialog({
  open,
  onOpenChange,
  stage,
  installationId,
  customerName,
  initialReason,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  stage: StageReasonStage
  installationId: string
  customerName: string
  initialReason?: string
  onSaved: (updated?: Installation) => void
}) {
  const [reasonText, setReasonText] = useState(initialReason ?? "")
  const [saving, setSaving] = useState(false)
  const stageMeta = getPostInstallStageMeta(stage)
  const presets = STAGE_REASON_PRESETS[stage] ?? []

  // Sync initial reason whenever dialog opens
  const [lastKey, setLastKey] = useState("")
  const currentKey = `${open}:${installationId}:${stage}:${initialReason ?? ""}`
  if (open && currentKey !== lastKey) {
    setLastKey(currentKey)
    setReasonText(initialReason ?? "")
  } else if (!open && lastKey) {
    setLastKey("")
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = reasonText.trim()
    if (!trimmed) {
      toast({
        title: "Enter pending reason",
        description: "Please explain why this stage is still pending.",
        variant: "destructive",
      })
      return
    }
    setSaving(true)
    try {
      const headers = await Promise.race([
        buildAuthHeaders(true),
        new Promise<Record<string, string>>((_, reject) =>
          setTimeout(() => reject(new Error("Session check timed out. Please refresh and try again.")), 10_000),
        ),
      ])
      const res = await fetchWithTimeout(
        "/api/installations/post-workflow",
        {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            installationId,
            action: "add_reason",
            stage,
            reason: trimmed,
          }),
        },
        20_000,
      )
      const json = (await res.json().catch(() => ({}))) as {
        installation?: Installation
        error?: string
      }
      if (!res.ok) {
        throw new Error(json.error || "Could not save pending reason")
      }
      if (json.installation) {
        try {
          await offlineDB.putOne("installations", json.installation)
        } catch {
          // ignore cache errors
        }
      }
      dispatchAlertsRefresh()
      toast({
        title: "Pending reason saved",
        description: `Recorded reason for ${stageMeta.shortLabel} on ${customerName}.`,
      })
      onOpenChange(false)
      onSaved(json.installation)
    } catch (err) {
      toast({
        title: "Could not save reason",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquareWarning className="h-5 w-5 text-amber-600" />
            {stageMeta.shortLabel} — Add Excuse / Reason
          </DialogTitle>
          <DialogDescription>
            Record why <strong>{stageMeta.shortLabel}</strong> is pending for{" "}
            <strong>{customerName}</strong> ({installationId}). You can clear it later when completing this stage.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          {presets.length > 0 ? (
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Quick select</Label>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setReasonText(preset)}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                      reasonText.trim() === preset
                        ? "border-amber-400 bg-amber-100 text-amber-900 font-medium"
                        : "border-border bg-muted/40 text-foreground/85 hover:bg-muted"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="pending-reason-input">Reason / Excuse</Label>
            <Textarea
              id="pending-reason-input"
              placeholder="Write why this stage is delayed or pending..."
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              rows={3}
              maxLength={500}
              autoFocus
              required
            />
            <p className="text-right text-[11px] text-muted-foreground">{reasonText.length}/500</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || !reasonText.trim()}
              className="bg-amber-600 text-white hover:bg-amber-700"
            >
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save Reason
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export async function runPostWorkflowAction({
  installationId,
  action,
  dcrNumber,
}: {
  installationId: string
  action: Exclude<PostInstallWorkflowAction, "add_reason">
  dcrNumber?: string
}): Promise<Installation | undefined> {
  const headers = await Promise.race([
    buildAuthHeaders(true),
    new Promise<Record<string, string>>((_, reject) =>
      setTimeout(() => reject(new Error("Session check timed out. Please refresh the page and try again.")), 10_000),
    ),
  ])
  const res = await fetchWithTimeout(
    "/api/installations/post-workflow",
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        installationId,
        action,
        ...(dcrNumber ? { dcrNumber } : {}),
      }),
    },
    20_000,
  )
  const json = (await res.json().catch(() => ({}))) as {
    installation?: Installation
    error?: string
  }
  if (!res.ok) {
    throw new Error(json.error || "Failed to update workflow stage")
  }
  if (json.installation) {
    try {
      await offlineDB.putOne("installations", json.installation)
    } catch {
      // ignore cache errors
    }
  }
  dispatchAlertsRefresh()
  const successMessages: Record<Exclude<PostInstallWorkflowAction, "add_reason">, { title: string; description: string }> = {
    mark_completed: {
      title: "Installation marked completed",
      description: "Ready to create DCR.",
    },
    dcr_completed: {
      title: "DCR completed",
      description: `DCR number ${dcrNumber ?? ""} saved. Pending in portal update.`,
    },
    portal_updated: {
      title: "Portal updated",
      description: "OTP is now pending for this house.",
    },
    otp_completed: {
      title: "OTP completed",
      description: "All done for this house.",
    },
  }
  toast(successMessages[action])
  return json.installation
}

export function DcrNumberDialog({
  open,
  onOpenChange,
  installationId,
  customerName,
  initialDcrNumber,
  busy,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  installationId: string
  customerName: string
  initialDcrNumber?: string
  busy: boolean
  onSubmit: (dcrNumber: string) => Promise<void> | void
}) {
  const [dcrInput, setDcrInput] = useState(initialDcrNumber ?? "")
  const [lastKey, setLastKey] = useState("")
  const currentKey = `${open}:${installationId}:${initialDcrNumber ?? ""}`
  if (open && currentKey !== lastKey) {
    setLastKey(currentKey)
    setDcrInput(initialDcrNumber ?? "")
  } else if (!open && lastKey) {
    setLastKey("")
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = dcrInput.trim()
    if (!trimmed) {
      toast({ title: "Enter DCR number", description: "DCR number is required.", variant: "destructive" })
      return
    }
    await onSubmit(trimmed)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Enter DCR Number</DialogTitle>
          <DialogDescription>
            Record the DCR number for <strong>{customerName}</strong> ({installationId}). After saving, this house moves to <strong>Pending in Portal Update</strong>.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="dcr-number-input">DCR Number</Label>
            <Input
              id="dcr-number-input"
              placeholder="e.g. DCR-2026-00123"
              value={dcrInput}
              onChange={(e) => setDcrInput(e.target.value)}
              autoFocus
              required
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !dcrInput.trim()} className="bg-blue-600 text-white hover:bg-blue-700">
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Save DCR Number
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const STEPS: Array<{
  key: PostInstallStage
  label: string
  icon: typeof Clock
}> = [
  { key: "awaiting_completion", label: "In Progress (Raised)", icon: Clock },
  { key: "dcr_pending", label: "Completed", icon: CheckCircle2 },
  { key: "portal_pending", label: "DCR Completed", icon: ClipboardCheck },
  { key: "otp_pending", label: "Portal Updated", icon: Globe },
  { key: "all_done", label: "OTP Completed", icon: KeyRound },
]

const STAGE_ORDER: Record<PostInstallStage, number> = {
  awaiting_completion: 0,
  dcr_pending: 1,
  portal_pending: 2,
  otp_pending: 3,
  all_done: 4,
}

export function InstallationPostWorkflowCard({
  installation,
  userRole,
  onUpdated,
}: {
  installation: Installation
  userRole?: string | null
  onUpdated: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [dcrDialogOpen, setDcrDialogOpen] = useState(false)
  const [reasonDialogOpen, setReasonDialogOpen] = useState(false)
  const [showReasonHistory, setShowReasonHistory] = useState(false)

  const stage = getEffectivePostInstallStage(installation.status, installation.qualityCheck)
  const stageMeta = getPostInstallStageMeta(stage)
  const wf = extractPostInstallWorkflow(installation.qualityCheck)
  const activeReason = getActiveStageReason(wf, stage)
  const reasonHistory = Array.isArray(wf?.reasonHistory) ? wf.reasonHistory : []
  const canAct = Boolean(userRole && ALLOWED_ROLES.has(userRole))
  const canAddReason = canAct && isReasonableStage(stage)
  const currentStepIdx = STAGE_ORDER[stage]

  const runAction = async (action: Exclude<PostInstallWorkflowAction, "add_reason">, dcrNumber?: string) => {
    setBusy(true)
    try {
      await runPostWorkflowAction({
        installationId: installation.id,
        action,
        dcrNumber,
      })
      onUpdated()
    } catch (err) {
      toast({
        title: "Could not update stage",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Card className="border-solar bg-solar-card shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-lg text-foreground">Coordinator Workflow Tracking</CardTitle>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Verify installation → DCR → Portal update → OTP completion
              </p>
            </div>
            <span
              className={`inline-flex w-fit items-center rounded-full border px-3 py-1 text-xs font-semibold ${stageMeta.badgeClass}`}
            >
              {stageMeta.label}
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* 5-step progress tracker */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {STEPS.map((step, idx) => {
              const Icon = step.icon
              const isDone =
                stage === "all_done" ? true : idx < currentStepIdx
              const isCurrent = stage !== "all_done" && idx === currentStepIdx
              return (
                <div
                  key={step.key}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
                    isDone
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : isCurrent
                        ? "border-amber-300 bg-amber-50 text-amber-900"
                        : "border-border bg-muted/30 text-muted-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="leading-tight">{step.label}</span>
                </div>
              )
            })}
          </div>

          {/* Current stage status + action button */}
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-background/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 text-sm">
              {stage === "awaiting_completion" ? (
                <>
                  <p className="font-semibold text-blue-800">
                    Installation raised by installer — in progress (awaiting confirmation)
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Review the uploaded material details and photos below, then mark completed.
                  </p>
                </>
              ) : stage === "dcr_pending" ? (
                <>
                  <p className="font-semibold text-blue-800">Ready to create DCR</p>
                  <p className="text-xs text-muted-foreground">
                    Installation marked completed
                    {wf?.completedAt ? ` on ${formatSafeDateTime(wf.completedAt)}` : ""}. Click{" "}
                    <strong>DCR Completed</strong> and enter the DCR number once created, or log an{" "}
                    <strong>Excuse / Reason</strong> if pending.
                  </p>
                </>
              ) : stage === "portal_pending" ? (
                <>
                  <p className="font-semibold text-purple-800">Pending in Portal Update</p>
                  <p className="text-xs text-muted-foreground">
                    DCR Number: <strong className="font-mono text-foreground">{wf?.dcrNumber || "—"}</strong>
                    {wf?.dcrCompletedAt ? ` · Recorded ${formatSafeDateTime(wf.dcrCompletedAt)}` : ""}
                  </p>
                </>
              ) : stage === "otp_pending" ? (
                <>
                  <p className="font-semibold text-orange-800">OTP Pending</p>
                  <p className="text-xs text-muted-foreground">
                    DCR Number: <strong className="font-mono text-foreground">{wf?.dcrNumber || "—"}</strong>
                    {wf?.portalUpdatedAt ? ` · Portal updated ${formatSafeDateTime(wf.portalUpdatedAt)}` : ""}
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold text-emerald-800 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />
                    All done for this house
                  </p>
                  <p className="text-xs text-muted-foreground">
                    DCR Number: <strong className="font-mono text-foreground">{wf?.dcrNumber || "—"}</strong>
                    {wf?.otpCompletedAt ? ` · OTP completed ${formatSafeDateTime(wf.otpCompletedAt)}` : ""}
                  </p>
                </>
              )}
            </div>

            {canAct && stage !== "all_done" ? (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {canAddReason ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setReasonDialogOpen(true)}
                    className="w-full border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100 sm:w-auto"
                  >
                    <MessageSquareWarning className="mr-2 h-4 w-4 text-amber-700" />
                    {activeReason ? "Edit Reason" : "Excuse / Reason"}
                  </Button>
                ) : null}

                {stage === "awaiting_completion" ? (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction("mark_completed")}
                    className="w-full bg-gradient-dark-green text-white hover:opacity-90 sm:w-auto [&_svg]:text-white"
                  >
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                    Mark Completed
                  </Button>
                ) : stage === "dcr_pending" ? (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => setDcrDialogOpen(true)}
                    className="w-full bg-blue-600 text-white hover:bg-blue-700 sm:w-auto"
                  >
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ClipboardCheck className="mr-2 h-4 w-4" />}
                    DCR Completed
                  </Button>
                ) : stage === "portal_pending" ? (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction("portal_updated")}
                    className="w-full bg-purple-600 text-white hover:bg-purple-700 sm:w-auto"
                  >
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Globe className="mr-2 h-4 w-4" />}
                    Portal Updated
                  </Button>
                ) : (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction("otp_completed")}
                    className="w-full bg-emerald-600 text-white hover:bg-emerald-700 sm:w-auto"
                  >
                    {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <KeyRound className="mr-2 h-4 w-4" />}
                    OTP Completed
                  </Button>
                )}
              </div>
            ) : null}
          </div>

          {/* Active pending reason banner */}
          {activeReason ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
              <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-semibold">
                  Pending Reason ({stageMeta.shortLabel}): <span className="font-normal">{activeReason.reason}</span>
                </p>
                <p className="text-[11px] text-amber-800/80">
                  Recorded by {activeReason.createdByName || "Coordinator"}
                  {activeReason.createdAt ? ` · ${formatSafeDateTime(activeReason.createdAt)}` : ""}
                </p>
              </div>
            </div>
          ) : null}

          {/* Audit history of all logged pending reasons */}
          {reasonHistory.length > 0 ? (
            <div className="rounded-lg border border-border/80 bg-muted/20">
              <button
                type="button"
                onClick={() => setShowReasonHistory((prev) => !prev)}
                className="flex w-full items-center justify-between px-3.5 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                <span>Pending Reason History ({reasonHistory.length})</span>
                {showReasonHistory ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {showReasonHistory ? (
                <div className="space-y-2 border-t border-border/70 px-3.5 py-2.5">
                  {[...reasonHistory].reverse().map((entry, idx) => (
                    <div key={`${entry.createdAt}-${idx}`} className="flex flex-wrap items-start justify-between gap-2 text-xs">
                      <div>
                        <span className="mr-1.5 inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-px text-[10px] font-medium text-amber-900">
                          {getPostInstallStageMeta(entry.stage).shortLabel}
                        </span>
                        <span className="text-foreground">{entry.reason}</span>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        {entry.createdByName || "Coordinator"} · {formatSafeDateTime(entry.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <DcrNumberDialog
        open={dcrDialogOpen}
        onOpenChange={setDcrDialogOpen}
        installationId={installation.id}
        customerName={installation.customerName}
        initialDcrNumber={wf?.dcrNumber}
        busy={busy}
        onSubmit={async (trimmed) => {
          setDcrDialogOpen(false)
          await runAction("dcr_completed", trimmed)
        }}
      />

      {isReasonableStage(stage) ? (
        <PendingReasonDialog
          open={reasonDialogOpen}
          onOpenChange={setReasonDialogOpen}
          stage={stage}
          installationId={installation.id}
          customerName={installation.customerName}
          initialReason={activeReason?.reason}
          onSaved={() => onUpdated()}
        />
      ) : null}
    </>
  )
}
