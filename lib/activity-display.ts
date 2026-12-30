import type { SurveyFieldChange } from "@/lib/survey-edit-activity"

export function parseActivityChanges(meta: Record<string, unknown> | undefined): SurveyFieldChange[] {
  if (!meta || !Array.isArray(meta.changes)) return []
  const out: SurveyFieldChange[] = []
  for (const raw of meta.changes) {
    if (!raw || typeof raw !== "object") continue
    const o = raw as Record<string, unknown>
    const label = typeof o.label === "string" ? o.label : ""
    if (!label) continue
    out.push({
      field: typeof o.field === "string" ? o.field : label,
      label,
      from: typeof o.from === "string" ? o.from : undefined,
      to: typeof o.to === "string" ? o.to : undefined,
    })
  }
  return out
}
