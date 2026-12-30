export type SelfServiceSurveyRow = {
  id: string
  beneficiary_name: string
  service_no: string
  aadhar_no?: string
  mobile?: string
  status: string
  site_location?: { district?: string }
  site_details?: unknown
  installation_status?: string | null
}

/** Self-service: any household except one whose latest installation is already completed. */
export function surveyEligibleForSelfServiceInstall(row: SelfServiceSurveyRow): boolean {
  return row.installation_status !== "completed"
}

export function mapSelfServiceSurveyRow(s: SelfServiceSurveyRow) {
  return {
    id: s.id,
    beneficiaryName: s.beneficiary_name,
    serviceNo: s.service_no,
    aadharNo: s.aadhar_no,
    mobile: s.mobile,
    status: s.status,
    district: s.site_location?.district,
  }
}
