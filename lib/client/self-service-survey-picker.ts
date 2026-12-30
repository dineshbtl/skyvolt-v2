import { ACTIVE_PROJECT_ID } from "@/lib/data/active-project"
import type { Installation } from "@/lib/store/installations"
import type { Survey } from "@/lib/store/surveys"

export type SelfServiceSurveyListItem = {
  id: string
  beneficiaryName: string
  serviceNo: string
  aadharNo?: string
  mobile?: string
  status?: Survey["status"]
  district?: string
}

function surveyMatchesSearch(survey: Survey, term: string): boolean {
  const t = term.toLowerCase()
  return (
    (survey.beneficiaryName ?? "").toLowerCase().includes(t) ||
    (survey.serviceNo ?? "").toLowerCase().includes(t) ||
    (survey.id ?? "").toLowerCase().includes(t) ||
    (survey.aadharNo ?? "").toLowerCase().includes(t) ||
    (survey.mobile ?? "").toLowerCase().includes(t)
  )
}

function latestInstallationStatusBySurvey(installations: Installation[]): Map<string, string> {
  const bySurvey = new Map<string, { status: string; at: number }>()
  for (const inst of installations) {
    const sid = inst.surveyId?.trim()
    if (!sid) continue
    const at = Date.parse(inst.createdAt ?? "") || 0
    const prev = bySurvey.get(sid)
    if (!prev || at >= prev.at) {
      bySurvey.set(sid, { status: inst.status ?? "", at })
    }
  }
  return new Map([...bySurvey.entries()].map(([id, v]) => [id, v.status]))
}

export function filterSelfServiceSurveysLocally(
  surveys: Survey[],
  installations: Installation[],
  options: { search?: string; limit: number; offset: number },
): { items: SelfServiceSurveyListItem[]; total: number } {
  const latestStatus = latestInstallationStatusBySurvey(installations)
  let eligible = surveys.filter((s) => {
    if (s.projectId && s.projectId !== ACTIVE_PROJECT_ID) return false
    const st = latestStatus.get(s.id)
    if (st === "completed") return false
    return true
  })

  const search = options.search?.trim()
  if (search) {
    eligible = eligible.filter((s) => surveyMatchesSearch(s, search))
  }

  eligible.sort((a, b) => {
    const da = Date.parse(a.submittedAt ?? a.uploadDate ?? "") || 0
    const db = Date.parse(b.submittedAt ?? b.uploadDate ?? "") || 0
    return db - da
  })

  const total = eligible.length
  const page = eligible.slice(options.offset, options.offset + options.limit).map((s) => ({
    id: s.id,
    beneficiaryName: s.beneficiaryName,
    serviceNo: s.serviceNo,
    aadharNo: s.aadharNo,
    mobile: s.mobile,
    status: s.status,
    district: s.siteLocation?.district,
  }))

  return { items: page, total }
}
