import type { ActivityEntityType } from "@/lib/supabase/activity-log"
import type { InstallationActivityEvent } from "@/lib/store/installations"
import type { SurveyActivityEvent } from "@/lib/store/surveys"

export function surveyActivityLogMeta(survey: {
  id: string
  serviceNo?: string
  beneficiaryName?: string
  projectId?: string
  installerId?: string
  status?: string
}): Record<string, unknown> {
  return {
    surveyId: survey.id,
    serviceNo: survey.serviceNo,
    beneficiaryName: survey.beneficiaryName,
    projectId: survey.projectId,
    installerId: survey.installerId,
    status: survey.status,
  }
}

export function installationActivityLogMeta(inst: {
  id: string
  surveyId?: string
  engineerId?: string
  customerName?: string
  status?: string
  projectId?: string
}): Record<string, unknown> {
  return {
    surveyId: inst.surveyId,
    installationId: inst.id,
    engineerId: inst.engineerId,
    customerName: inst.customerName,
    status: inst.status,
    projectId: inst.projectId,
  }
}

export function eventToActivityLogRow(
  entityType: "survey" | "installation",
  entityId: string,
  event: SurveyActivityEvent | InstallationActivityEvent,
  meta?: Record<string, unknown>,
): {
  entityType: ActivityEntityType
  entityId: string
  action: string
  message: string
  actorId?: string
  createdAt: string
  meta?: Record<string, unknown>
} {
  return {
    entityType,
    entityId,
    action: event.action,
    message: event.message,
    actorId: event.actorId,
    createdAt: event.at,
    meta: { ...meta, ...(event.meta ?? {}) },
  }
}
