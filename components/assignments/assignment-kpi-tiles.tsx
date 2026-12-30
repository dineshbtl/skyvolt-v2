"use client"

import type { LucideIcon } from "lucide-react"
import Link from "next/link"
import { CheckCircle, ClipboardList, Clock, TrendingUp, UserX } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { SurveyAssignmentKpi } from "@/lib/server/survey-assignment-kpi"
import { cn } from "@/lib/utils"

export type AssignmentKpiFilter =
  | ""
  | "unassigned"
  | "pending"
  | "completed"

type TileDef = {
  id: AssignmentKpiFilter
  label: string
  value: number
  caption: string
  icon: LucideIcon
}

type AssignmentKpiTilesProps = {
  kpi: SurveyAssignmentKpi
  loading?: boolean
  errorMessage?: string | null
  onRetry?: () => void
  retrying?: boolean
  activeFilter?: AssignmentKpiFilter
  onFilterClick?: (filter: AssignmentKpiFilter) => void
  /** When set, tiles navigate instead of calling onFilterClick */
  tileHref?: (filter: AssignmentKpiFilter) => string
  /** compact = hub summary row */
  variant?: "default" | "compact"
}

export function AssignmentKpiTiles({
  kpi,
  loading = false,
  errorMessage,
  onRetry,
  retrying = false,
  activeFilter = "",
  onFilterClick,
  tileHref,
  variant = "default",
}: AssignmentKpiTilesProps) {
  const tiles: TileDef[] = [
    {
      id: "",
      label: "Total households",
      value: kpi.totalHouseholds,
      caption: "Surveys in project",
      icon: TrendingUp,
    },
    {
      id: "unassigned",
      label: "Unassigned",
      value: kpi.unassigned,
      caption: "No installer yet",
      icon: UserX,
    },
    {
      id: "pending",
      label: "Pending work",
      value: kpi.pendingWork,
      caption: "Assigned, not completed",
      icon: Clock,
    },
    {
      id: "completed",
      label: "Completed",
      value: kpi.installationCompleted,
      caption: "Installation completed",
      icon: CheckCircle,
    },
  ]

  const compact = variant === "compact"

  return (
    <div
      className={cn(
        "overflow-x-auto pb-2 sm:overflow-visible sm:pb-0",
        compact ? "mb-6" : "mb-6 sm:mb-8",
      )}
    >
      {errorMessage ? (
        <div className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <p>Could not load assignment overview: {errorMessage}</p>
          {onRetry ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2 border-destructive/40 text-destructive hover:bg-destructive/10"
              disabled={retrying}
              onClick={onRetry}
            >
              {retrying ? "Retrying…" : "Retry"}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div
        className={cn(
          "flex min-w-max gap-4 sm:min-w-0",
          compact ? "sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:gap-4" : "sm:gap-6 sm:grid sm:grid-cols-2 lg:grid-cols-4",
        )}
      >
        {tiles.map((tile) => {
          const Icon = tile.icon
          const active = activeFilter === tile.id
          const href = tileHref?.(tile.id)
          const clickable = Boolean(onFilterClick) || Boolean(href)
          const className = cn(
            "block rounded-xl bg-gradient-dark-green text-left shadow-lg transition",
            compact ? "w-[200px] shrink-0 p-4 sm:w-auto sm:shrink" : "w-[260px] shrink-0 p-5 sm:w-auto sm:shrink",
            clickable && "hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
            clickable && loading && "pointer-events-none opacity-80",
            active && "ring-2 ring-amber-300 ring-offset-2 ring-offset-background",
          )
          const inner = (
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className={cn("font-medium text-white/85", compact ? "text-xs" : "text-sm")}>
                    {tile.label}
                  </p>
                  <p
                    className={cn(
                      "mt-2 font-bold tabular-nums text-white",
                      compact ? "text-2xl" : "text-3xl sm:text-4xl",
                    )}
                  >
                    {loading ? "…" : tile.value}
                  </p>
                  <p className={cn("mt-1 text-green-100", compact ? "text-[10px]" : "text-xs")}>
                    {tile.caption}
                  </p>
                </div>
                <div className="rounded-lg bg-white/15 p-2.5 shrink-0">
                  <Icon className={cn("text-white", compact ? "h-5 w-5" : "h-6 w-6")} aria-hidden />
                </div>
              </div>
          )
          if (href) {
            return (
              <Link key={tile.label} href={href} className={className}>
                {inner}
              </Link>
            )
          }
          if (onFilterClick) {
            return (
              <button
                key={tile.label}
                type="button"
                onClick={() => onFilterClick(tile.id)}
                disabled={loading}
                className={className}
              >
                {inner}
              </button>
            )
          }
          return (
            <div key={tile.label} className={className}>
              {inner}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function AssignmentKpiTilesHeader({ compact }: { compact?: boolean }) {
  if (compact) {
    return (
      <div className="mb-3 flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">Assignment overview</h2>
      </div>
    )
  }
  return null
}
