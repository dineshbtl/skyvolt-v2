"use client"

import type { SurveyFieldChange } from "@/lib/survey-edit-activity"
import { parseActivityChanges } from "@/lib/activity-display"

type ActivityChangeLinesProps = {
  changes?: SurveyFieldChange[]
  meta?: Record<string, unknown>
  className?: string
}

export function ActivityChangeLines({ changes, meta, className }: ActivityChangeLinesProps) {
  const lines = changes?.length ? changes : parseActivityChanges(meta)
  if (lines.length === 0) return null

  return (
    <ul className={className ?? "mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground"}>
      {lines.map((line) => (
        <li key={`${line.field}-${line.label}`}>
          <span className="font-medium text-foreground/90">{line.label}</span>
          {line.from != null && line.to != null ? (
            <>
              {": "}
              <span className="text-foreground/80">{line.from}</span>
              {" → "}
              <span className="text-foreground/80">{line.to}</span>
            </>
          ) : line.to != null ? (
            <>
              {": "}
              <span className="text-foreground/80">{line.to}</span>
            </>
          ) : line.from != null ? (
            <>
              {": "}
              <span className="text-foreground/80">{line.from}</span>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
