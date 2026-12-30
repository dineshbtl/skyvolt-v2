import type { Installation } from "@/lib/store/installations"
import { latestInstallerAssignedFromSurveyActivity } from "@/lib/server/survey-installer-activity"
import {
  extractPostInstallWorkflow,
  getActiveStageReason,
  getEffectivePostInstallStage,
  type PostInstallStage,
} from "@/lib/installation-post-workflow"

export type InstallationListRow = {
  id: string
  project_id: string | null
  survey_id: string | null
  customer_name: string
  address: string
  engineer_name: string | null
  engineer_id: string | null
  status: Installation["status"]
  started_at: string | null
  completed_at: string | null
  created_at: string
  quality_check?: unknown
}

export type InstallationListMappedItem = {
  id: string
  projectId?: string
  surveyId?: string
  customerName: string
  address: string
  engineerName?: string
  engineerId?: string
  status: Installation["status"]
  startedAt?: string
  completedAt?: string
  createdAt: string
  postInstallStage?: PostInstallStage
  dcrNumber?: string
  pendingReason?: string
  assignedInstallerId?: string
  assignedInstallerName?: string
  installerAssignedByName?: string
  installerAssignedAt?: string
  surveyServiceNo?: string
  surveyMobile?: string
  surveyCircle?: string
}

type SurveyRow = {
  id: string
  installer_id?: string | null
  activity: unknown
  service_no?: string | null
  mobile?: string | null
  site_location?: { circle?: string } | null
}

type ProfileRow = { id: string; name: string }

/** Map installation rows + survey/profile lookups to API list items. */
export function mapInstallationRowsToListItems(
  rawRows: InstallationListRow[],
  survRows: SurveyRow[],
  profiles: ProfileRow[],
): InstallationListMappedItem[] {
  const nameById = new Map<string, string>()
  for (const p of profiles) {
    nameById.set(p.id, p.name?.trim() || p.id)
  }

  const assignmentBySurvey = new Map<string, { byName?: string; at?: string }>()
  const assignedInstallerBySurvey = new Map<string, { id?: string; name?: string }>()
  const surveyInfoById = new Map<string, { serviceNo?: string; mobile?: string; circle?: string }>()

  for (const s of survRows) {
    const latest = latestInstallerAssignedFromSurveyActivity(s.activity)
    if (latest) {
      assignmentBySurvey.set(s.id, {
        at: latest.at,
        byName: latest.actorId ? nameById.get(latest.actorId) ?? latest.actorId : undefined,
      })
    }

    const installerId =
      (s.installer_id?.trim() || undefined) ?? latest?.installerId
    if (installerId) {
      assignedInstallerBySurvey.set(s.id, {
        id: installerId,
        name: nameById.get(installerId) ?? installerId,
      })
    }

    surveyInfoById.set(s.id, {
      serviceNo: s.service_no ?? undefined,
      mobile: s.mobile ?? undefined,
      circle: s.site_location?.circle ?? undefined,
    })
  }

  return rawRows.map((row) => {
    const sid = row.survey_id ?? undefined
    const assign = sid ? assignmentBySurvey.get(sid) : undefined
    const assigned = sid ? assignedInstallerBySurvey.get(sid) : undefined
    const surveyInfo = sid ? surveyInfoById.get(sid) : undefined
    const wf = extractPostInstallWorkflow(row.quality_check)
    const postInstallStage = getEffectivePostInstallStage(row.status, row.quality_check)
    const activeReason = getActiveStageReason(wf, postInstallStage)
    return {
      id: row.id,
      projectId: row.project_id ?? undefined,
      surveyId: sid,
      customerName: row.customer_name,
      address: row.address,
      engineerName: row.engineer_name ?? undefined,
      engineerId: row.engineer_id ?? undefined,
      status: row.status,
      startedAt: row.started_at ?? undefined,
      completedAt: row.completed_at ?? undefined,
      createdAt: row.created_at,
      postInstallStage,
      dcrNumber: wf?.dcrNumber,
      pendingReason: activeReason?.reason,
      assignedInstallerId: assigned?.id,
      assignedInstallerName: assigned?.name,
      installerAssignedByName: assign?.byName,
      installerAssignedAt: assign?.at,
      surveyServiceNo: surveyInfo?.serviceNo,
      surveyMobile: surveyInfo?.mobile,
      surveyCircle: surveyInfo?.circle,
    }
  })
}

/** Collect profile ids needed to resolve installer names and assignment actors. */
export function profileIdsForInstallationListSurveys(survRows: SurveyRow[]): string[] {
  const ids = new Set<string>()
  for (const s of survRows) {
    if (s.installer_id?.trim()) ids.add(s.installer_id.trim())
    const latest = latestInstallerAssignedFromSurveyActivity(s.activity)
    if (latest?.actorId) ids.add(latest.actorId)
    if (latest?.installerId) ids.add(latest.installerId)
  }
  return [...ids]
}
